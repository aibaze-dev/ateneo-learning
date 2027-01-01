import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { backend, signedIn, mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, openStore, openCheckout, WEBHOOK_SECRET, ADMIN, paidSession } from './helpers';
import { readRates } from '../convex/fx';
import { COUNTRIES, COUNTRY_CURRENCIES, countryCurrency } from '../shared/country-currency.js';
import { currencyDigits } from '../shared/currencies.js';
import { customPriceValues, fillCustomVariables, resolveCustomHtml, validateCustomHtml } from '../shared/custom-landing.js';
import { customAdjustPrompt, customLandingPrompt } from '../shared/custom-landing-prompt.js';
import { LARGEST_ORDER, localAmount, localCurrency, localOrder } from '../shared/local-prices.js';
import { quizCopy } from '../shared/quiz-copy.js';
import { OfferCard } from '../src/storefront/QuizResult.jsx';
import { COUNTRY_WAIT_MS, createCountryLookup } from '../src/storefront/visitor-country.js';
import { VisitorMoneyProvider, visitorPrices } from '../src/storefront/visitor-prices.js';

// A visitor elsewhere reads and pays the store's prices in their own currency: the currency of
// the country they are in (country.is), each price at the day's rate (Frankfurter), rounded down
// to a whole amount. The page and the server price with the same rule and the same rates.
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const DAY = 24 * 60 * 60 * 1000;
const fx = { base: 'USD', date: '2026-12-13', fetchedAt: Date.now(), rates: { MXN: 19.8847, EUR: 0.92472, JPY: 155.3, GBP: 0.79, COP: 4380.5, XOF: 606.6, CHF: 0.88, KWD: 0.307, ARS: 1065.5, UZS: 12800, VND: 25400, IDR: 16200 } };
const local = code => localCurrency(code, fx);
const row = (quote, rate, date = '2026-12-13') => ({ date, base: 'USD', quote, rate });

describe('the day\'s exchange rates', () => {
  // Frankfurter's rates and Stripe's list of the currencies the account charges in.
  const services = ({ rates, currencies = ['usd', 'mxn', 'eur'], stripe = 'ok' }) => {
    const real = globalThis.fetch;
    const calls = [];
    vi.stubGlobal('fetch', async (url, init) => {
      const address = String(url);
      if (address.startsWith('https://api.frankfurter.dev/')) { calls.push(address); return typeof rates === 'function' ? rates() : Response.json(rates); }
      if (address === 'https://api.stripe.com/v1/account') { calls.push(address); return stripe === 'down' ? new Response('down', { status: 500 }) : Response.json({ id: 'acct_private', country: 'US', email: 'owner@example.com' }); }
      if (address === 'https://api.stripe.com/v1/country_specs/US') { calls.push(address); return Response.json(stripe === 'odd' ? { id: 'US' } : { id: 'US', supported_payment_currencies: currencies }); }
      return real(url, init);
    });
    return calls;
  };
  const saved = t => t.run(ctx => ctx.db.query('fxRates').collect());

  it('reads every currency Frankfurter sends and leaves out what is not a rate', () => {
    expect(readRates([row('MXN', 19.8847), row('EUR', 0.92472, '2026-12-12'), row('XAU', 0.0004)], 'USD')).toEqual({ date: '2026-12-13', rates: { MXN: 19.8847, EUR: 0.92472, XAU: 0.0004 } });
    // Another base, the base itself, a code that is not one, and rates that are not positive numbers.
    expect(readRates([row('MXN', 19.88), { ...row('BRL', 5.7), base: 'EUR' }, row('USD', 1), row('mxn', 19), row('PESOS', 19), row('JPY', '155'), row('CLP', 0), row('COP', -1), row('PEN', NaN), null, 'x'], 'USD'))
      .toEqual({ date: '2026-12-13', rates: { MXN: 19.88 } });
    for (const nothing of [null, {}, 'error', [], [row('MXN', 0)], [{ base: 'USD', quote: 'MXN', rate: 19 }]]) expect(readRates(nothing, 'USD')).toBeNull();
  });

  it('renews every rate and the currencies Stripe charges in, and keeps the last good ones when either fails', async () => {
    const t = backend();
    const calls = services({ rates: [row('MXN', 19.8847), row('EUR', 0.92472), row('ARS', 1065.5), row('BTC', 0.00001)], currencies: ['usd', 'mxn', 'EUR', 42, 'pesos'] });
    expect(await t.action(internal.fx.refresh, {})).toEqual({ date: '2026-12-13', currencies: 4, chargeable: 3 });
    expect(calls).toEqual(['https://api.frankfurter.dev/v2/rates?base=USD', 'https://api.stripe.com/v1/account', 'https://api.stripe.com/v1/country_specs/US']);
    expect(await saved(t)).toMatchObject([{ base: 'USD', date: '2026-12-13', rates: { MXN: 19.8847, EUR: 0.92472, ARS: 1065.5, BTC: 0.00001 }, chargeable: ['USD', 'MXN', 'EUR'] }]);
    // Nothing of the account is kept but the codes.
    expect(JSON.stringify(await saved(t))).not.toMatch(/acct_private|owner@example/);

    // The next day replaces the row: there is one, never a history. Stripe did not answer (or
    // sent no list): its list of the last day it did stays.
    for (const stripe of ['down', 'odd']) {
      services({ rates: [row('MXN', 20.1, '2026-12-14')], stripe });
      expect(await t.action(internal.fx.refresh, {})).toMatchObject({ date: '2026-12-14', chargeable: null });
      expect(await saved(t)).toMatchObject([{ date: '2026-12-14', rates: { MXN: 20.1 }, chargeable: ['USD', 'MXN', 'EUR'] }]);
      expect((await saved(t))[0].rates.EUR).toBeUndefined();
    }

    for (const failure of [() => new Response('down', { status: 503 }), () => new Response('not json'), () => Response.json({ message: 'no rates' }), () => Response.json([row('MXN', 0)])]) {
      services({ rates: failure });
      await expect(t.action(internal.fx.refresh, {})).rejects.toThrow('Frankfurter');
      expect(await saved(t)).toMatchObject([{ date: '2026-12-14', rates: { MXN: 20.1 } }]);
    }
  });

  it('gives the pages only the currencies Stripe charges in, and nothing once the rates are a week old', async () => {
    const t = backend();
    expect(await t.query(api.fx.rates, {})).toBeNull();
    // Without Stripe's list nobody is charged in another currency.
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    services({ rates: [row('MXN', 19.8847), row('EUR', 0.92472)] });
    expect(await t.action(internal.fx.refresh, {})).toMatchObject({ chargeable: null });
    expect(await t.query(api.fx.rates, {})).toBeNull();

    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    services({ rates: [row('MXN', 19.8847), row('EUR', 0.92472), row('ARS', 1065.5), row('RUB', 101), row('BTC', 0.00001)], currencies: ['usd', 'mxn', 'eur', 'btc'] });
    await t.action(internal.fx.refresh, {});
    // Pesos and rubles have a rate, but Stripe does not charge this account in them; bitcoin is
    // no country's currency.
    expect(await t.query(api.fx.rates, {})).toEqual({ base: 'USD', date: '2026-12-13', fetchedAt: expect.any(Number), rates: { MXN: 19.8847, EUR: 0.92472 } });
    const [{ _id }] = await saved(t);
    await t.run(ctx => ctx.db.patch(_id, { fetchedAt: Date.now() - 6 * DAY }));
    expect(await t.query(api.fx.rates, {})).not.toBeNull();
    await t.run(ctx => ctx.db.patch(_id, { fetchedAt: Date.now() - 8 * DAY }));
    expect(await t.query(api.fx.rates, {})).toBeNull();
    // Rates of another base say nothing about this store's prices.
    await t.run(ctx => ctx.db.patch(_id, { fetchedAt: Date.now(), base: 'EUR' }));
    expect(await t.query(api.fx.rates, {})).toBeNull();
  });
});

describe('the currency of a visitor\'s country', () => {
  it('is known for every country, each with one', () => {
    expect(COUNTRIES.length).toBeGreaterThan(230);
    expect(new Set(COUNTRIES).size).toBe(COUNTRIES.length);
    for (const country of COUNTRIES) {
      expect(country, country).toMatch(/^[A-Z]{2}$/);
      expect(countryCurrency(country), country).toMatch(/^[A-Z]{3}$/);
      expect(COUNTRY_CURRENCIES, country).toContain(countryCurrency(country));
    }
    expect(['MX', 'mx', 'AR', 'ES', 'BG', 'GB', 'SN', 'US', 'JP'].map(countryCurrency)).toEqual(['MXN', 'MXN', 'ARS', 'EUR', 'EUR', 'GBP', 'XOF', 'USD', 'JPY']);
    for (const country of ['ZZ', 'MEX', '', null, undefined, 42, 'toString']) expect(countryCurrency(country), String(country)).toBeUndefined();
  });
});

describe('a price in the visitor\'s currency', () => {
  it('is charged in it only with a fresh rate of the day, and never in the store\'s own or a dinar', () => {
    expect(local('MXN')).toEqual({ currency: 'MXN', rate: 19.8847 });
    expect(local(' mxn ')).toEqual({ currency: 'MXN', rate: 19.8847 });
    // The store's own currency, a code that is not one, one without a rate (Stripe does not charge
    // in it, or Frankfurter has none), and a currency of three decimals: whole dinars lose too much.
    for (const code of ['USD', 'usd', '', null, undefined, 'PESOS', 'M', 'BRL', 'KWD']) expect(local(code), String(code)).toBeNull();
    // Stripe caps a charge at 999,999.99 of most currencies. One so weak that an order of 500
    // dollars would not fit under it (6.4 million som) is not charged in; pesos, dong (counted
    // whole) and rupiah (with a cap of their own) are.
    expect(LARGEST_ORDER).toBe(500);
    expect(local('UZS')).toBeNull();
    for (const code of ['ARS', 'VND', 'IDR', 'COP']) expect(local(code), code).toMatchObject({ currency: code });
    expect(localCurrency('MXN', null)).toBeNull();
    expect(localCurrency('MXN', undefined)).toBeNull();
    expect(localCurrency('MXN', { ...fx, base: 'EUR' })).toBeNull();
    expect(localCurrency('MXN', { ...fx, rates: { MXN: 0 } })).toBeNull();
    // The server's answer can sit in a cache: whoever prices checks the age of the rates.
    expect(localCurrency('MXN', fx, fx.fetchedAt + 7 * DAY)).not.toBeNull();
    expect(localCurrency('MXN', fx, fx.fetchedAt + 7 * DAY + 1)).toBeNull();
    expect(localCurrency('MXN', { ...fx, fetchedAt: undefined })).toBeNull();
  });

  it('is the store\'s price at that rate, rounded down to a whole amount', () => {
    // 19 USD × 19.8847 = 377.81; 17 → 338.04; 97 → 1928.82. In centavos, as the order keeps them.
    expect([1900, 1700, 9700].map(amount => localAmount(amount, local('MXN')))).toEqual([37700, 33800, 192800]);
    // Never up, however close.
    expect(localAmount(1900, { currency: 'MXN', rate: 377.99 / 19 })).toBe(37700);
    expect(localAmount(1900, { currency: 'MXN', rate: 378 / 19 })).toBe(37800);
    // Yen and CFA francs have no cents; Stripe counts them whole, and so does the order.
    expect(localAmount(1900, local('JPY'))).toBe(2950);
    expect(localAmount(1900, local('XOF'))).toBe(11525);
    expect([currencyDigits('XOF'), currencyDigits('CHF'), currencyDigits('JPY'), currencyDigits('UGX'), currencyDigits('KWD')]).toEqual([0, 2, 0, 2, 3]);
    // Strong currencies lose the most to the rounding: 17.57 € are 17 €, 16.72 francs are 16.
    expect([localAmount(1900, local('EUR')), localAmount(1900, local('CHF')), localAmount(1900, local('GBP'))]).toEqual([1700, 1600, 1500]);
    // What costs something never rounds down to nothing: 0.99 USD are 0.91 €, charged as 1 €.
    expect([localAmount(99, local('EUR')), localAmount(1, local('GBP')), localAmount(99, local('MXN'))]).toEqual([100, 100, 1900]);
    // Nothing free starts costing, and without a currency the amount is the store's, to the cent.
    expect(localAmount(0, local('MXN'))).toBe(0);
    expect(localAmount(0, local('EUR'))).toBe(0);
    expect(localAmount(1999, null)).toBe(1999);
  });

  it('prices an order item by item: its total is the sum of what the page shows', () => {
    const items = [{ name: 'Guía', role: 'main', price: 1900 }, { name: 'Recetario', role: 'bonus', price: 0 }, { name: 'Plan', role: 'upsell', price: 900 }];
    expect(localOrder(items, local('MXN'))).toEqual({ total: 55500, items: [{ name: 'Guía', role: 'main', price: 37700 }, { name: 'Recetario', role: 'bonus', price: 0 }, { name: 'Plan', role: 'upsell', price: 17800 }] });
    // Not the sum converted: 28 USD at once would be 556 pesos.
    expect(localAmount(2800, local('MXN'))).toBe(55600);
    expect(localOrder(items, null)).toEqual({ total: 2800, items });
    // An order beyond what Stripe charges in that currency is not priced in it: 1,000 dollars
    // are over a million Argentine pesos.
    expect(localOrder([{ name: 'Guía', price: 90_000 }], local('ARS'))).toEqual({ total: 95_895_000, items: [{ name: 'Guía', price: 95_895_000 }] });
    expect(localOrder([{ name: 'Guía', price: 100_000 }], local('ARS'))).toBeNull();
    expect(localOrder([{ name: 'Guía', price: 60_000 }, { name: 'Plan', price: 40_000 }], local('ARS'))).toBeNull();
  });

  it('is written on the page as it is charged: whole, in the way of its currency', () => {
    const pesos = visitorPrices(local('MXN'));
    expect([pesos.money(1900), pesos.money(9700), pesos.money.currency, pesos.currency]).toEqual(['$377', '$1,928', 'MXN', 'MXN']);
    // The saving is the difference of the two amounts on screen, and a total carries its code.
    expect(pesos.money.minus(9700, 1900)).toBe('$1,551');
    expect([pesos.money.named(1900), pesos.totalLabel(1900)]).toEqual(['$377 MXN', '$377 MXN']);
    // An order of several prices: each converted on its own, like the server adds them.
    expect([pesos.money([1900, 900]), pesos.totalLabel([1900, 900]), pesos.money.minus(9700, [1900, 900])]).toEqual(['$555', '$555 MXN', '$1,373']);
    expect(pesos.charge([1900, 900])).toEqual({ total: 55500, currency: 'MXN' });
    expect(pesos.charge(1900)).toEqual({ total: 37700, currency: 'MXN' });
    for (const [code, written] of [['JPY', /^[¥￥]2,950$/], ['EUR', /^17\s€$/], ['GBP', /^£15$/], ['COP', /^\$\s?83[.,]229$/]]) expect(visitorPrices(local(code)).money(1900), code).toMatch(written);

    // An order too large to charge in pesos is charged, and written, in dollars: on the page as
    // on the server.
    const argentine = visitorPrices(local('ARS'));
    expect([argentine.money(1900), argentine.totalLabel([1900, 900]), argentine.charge([1900, 900])]).toEqual(['$\u00a020.244', '$\u00a029.833 ARS', { total: 2_983_300, currency: 'ARS' }]);
    expect([argentine.charge([60_000, 40_000]), argentine.totalLabel([60_000, 40_000]), argentine.money.minus(150_000, [60_000, 40_000])]).toEqual([{ total: 100_000, currency: 'USD' }, '$1,000.00 USD', '$500.00']);

    // The store's own currency: its prices, to the cent.
    const dollars = visitorPrices(null);
    expect([dollars.money(1900), dollars.money.minus(9700, 1900), dollars.totalLabel([1900, 900]), dollars.currency]).toEqual(['$19.00', '$78.00', '$28.00 USD', 'USD']);
    expect(dollars.charge([1900, 900])).toEqual({ total: 2800, currency: 'USD' });
  });
});

describe('the country of the visitor', () => {
  const storage = (initial = {}) => {
    const data = new Map(Object.entries(initial));
    return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, value), data };
  };
  const answer = body => vi.fn(async () => Response.json(body));

  it('is asked once per tab and remembered', async () => {
    const kept = storage(), request = answer({ ip: '203.0.113.9', country: 'MX' });
    const lookup = createCountryLookup({ getStorage: () => kept, request });
    const heard = vi.fn();
    lookup.subscribe(heard);
    expect(lookup.read()).toBeUndefined();
    expect(await Promise.all([lookup.start(), lookup.start()])).toEqual(['MX', 'MX']);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe('https://api.country.is/');
    expect([lookup.read(), heard.mock.calls.length, kept.data.get('visitor_country')]).toEqual(['MX', 1, 'MX']);
    // Another page of the same tab reads it without asking.
    const again = vi.fn();
    const next = createCountryLookup({ getStorage: () => kept, request: again });
    expect([next.read(), await next.start()]).toEqual(['MX', 'MX']);
    expect(again).not.toHaveBeenCalled();
  });

  // country.is and the service asked when it fails, each with its own answer.
  const FALLBACK_URL = 'https://ipwho.is/?fields=country_code';
  const services = (main, fallback) => vi.fn((url, init) => (url === FALLBACK_URL ? fallback : main)(init));
  const gives = body => async () => Response.json(body);
  const asked = request => request.mock.calls.map(([url]) => url);
  const after = (ms, body) => () => new Promise(resolve => setTimeout(() => resolve(Response.json(body)), ms));
  const never = ({ signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

  it('is asked to the second service as soon as country.is fails', async () => {
    vi.useFakeTimers(); // Never advanced: a failure is not waited on.
    for (const main of [
      // No status at all, as behind some VPNs.
      async () => { throw new TypeError('Failed to fetch'); },
      async () => new Response('blocked', { status: 429 }), async () => new Response('<html>'),
      gives({}), gives(null), gives({ country: 'XX' }),
    ]) {
      const kept = storage(), request = services(main, gives({ country_code: 'MX' }));
      const lookup = createCountryLookup({ getStorage: () => kept, request });
      expect(await lookup.start()).toBe('MX');
      expect(asked(request)).toEqual(['https://api.country.is/', FALLBACK_URL]);
      expect(kept.data.get('visitor_country')).toBe('MX');
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is asked to the second service when country.is is slow, and the first answer wins', async () => {
    vi.useFakeTimers();
    const start = request => createCountryLookup({ getStorage: () => null, request }).start();

    const hung = services(never, gives({ country_code: 'MX' }));
    const rescued = start(hung);
    await vi.advanceTimersByTimeAsync(1499);
    expect(asked(hung)).toEqual(['https://api.country.is/']);
    await vi.advanceTimersByTimeAsync(1);
    expect(await rescued).toBe('MX');
    // The request nobody waits for any more is cancelled.
    expect(hung.mock.calls[0][1].signal.aborted).toBe(true);

    const slow = start(services(after(2000, { country: 'CO' }), never));
    await vi.advanceTimersByTimeAsync(2000);
    expect(await slow).toBe('CO');

    // In time, if barely: the second service is left alone.
    const inTime = services(after(1400, { country: 'CL' }), gives({ country_code: 'MX' }));
    const answered = start(inTime);
    await vi.advanceTimersByTimeAsync(3000);
    expect([await answered, asked(inTime)]).toEqual(['CL', ['https://api.country.is/']]);
  });

  it('is unknown, and never an error, whatever goes wrong with both', async () => {
    for (const request of [
      answer({ ip: '203.0.113.9' }), answer({ country: 'Mexico', country_code: 'Mexico' }), answer({ country: 'mx', country_code: 'mx' }), answer({ country: 'XX', country_code: 'XX' }), answer(null), answer([]),
      vi.fn(async () => new Response('blocked', { status: 429 })), vi.fn(async () => new Response('<html>')), vi.fn(async () => { throw new TypeError('Failed to fetch'); }),
    ]) {
      const kept = storage();
      const lookup = createCountryLookup({ getStorage: () => kept, request });
      expect(await lookup.start()).toBeNull();
      expect(lookup.read()).toBeNull();
      // Not kept: the next page of the visit asks again.
      expect(kept.data.size).toBe(0);
    }
    // A storage that throws, or holds something that is no country, is ignored.
    const broken = createCountryLookup({ getStorage: () => { throw new Error('denied'); }, request: answer({ country: 'CO' }) });
    expect(await broken.start()).toBe('CO');
    expect(createCountryLookup({ getStorage: () => storage({ visitor_country: '<script>' }), request: answer({}) }).read()).toBeUndefined();
  });

  it('stops waiting for an answer that does not come', async () => {
    vi.useFakeTimers();
    const request = vi.fn((url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    // Three seconds: as long as a page holds its prices for the answer.
    expect(COUNTRY_WAIT_MS).toBe(3000);
    const lookup = createCountryLookup({ getStorage: () => null, request });
    const pending = lookup.start();
    await vi.advanceTimersByTimeAsync(2999);
    expect(lookup.read()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeNull();
  });
});

describe('the amounts of a custom landing', () => {
  const html = '<a href="/checkout">Comprar por {{price}}</a><s>{{original_price}}</s><span>Ahorrás {{savings}} {{currency}}</span><p>Bono: valor {{amount:17}}</p><p>{{ amount: 9.50 }}</p>';

  it('accepts {{amount:N}} for any other amount, and nothing else new', () => {
    expect(validateCustomHtml(html)).toEqual([]);
    for (const wrong of ['{{amount}}', '{{amount:}}', '{{amount:abc}}', '{{amount:1,5}}', '{{amount:1.234}}', '{{amount:-5}}', '{{amount:US$17}}', '{{amount:17 USD}}', '{{value:17}}']) {
      const [error] = validateCustomHtml(`<a href="/checkout">Comprar</a>${wrong}`);
      expect(error, wrong).toContain('Variable desconocida');
      expect(error, wrong).toContain('{{amount:17}}');
    }
  });

  it('writes every amount in the store\'s currency for a visitor who pays in it', () => {
    const values = customPriceValues({ price: 1900, compareAtPrice: 9700, currency: 'usd' });
    expect(resolveCustomHtml(html, values)).toBe('<a href="/checkout">Comprar por $19.00</a><s>$97.00</s><span>Ahorrás $78.00 USD</span><p>Bono: valor $17.00</p><p>$9.50</p>');
  });

  it('writes them all in the visitor\'s currency, the price as the checkout charges it', () => {
    const { money } = visitorPrices(local('MXN'));
    const values = customPriceValues({ price: 1900, compareAtPrice: 9700, currency: 'USD', money });
    expect(resolveCustomHtml(html, values)).toBe('<a href="/checkout">Comprar por $377</a><s>$1,928</s><span>Ahorrás $1,551 MXN</span><p>Bono: valor $338</p><p>$188</p>');
    // Without a discount the parts that announce one go, as before; the other amounts stay.
    const plain = customPriceValues({ price: 1900, currency: 'USD', money });
    expect(resolveCustomHtml(html, plain)).toBe('<a href="/checkout">Comprar por $377</a><p>Bono: valor $338</p><p>$188</p>');
    // An amount written by hand is text: it is left as typed.
    expect(fillCustomVariables('Valor US$17 y {{amount:17}}', values)).toBe('Valor US$17 y $338');
  });

  it('asks whoever builds the landing for them, and the reference page has none typed by hand', () => {
    const upload = { url: 'https://example.convex.site/api/landings/assets', token: 'tok' };
    for (const prompt of [customLandingPrompt({ productName: 'Guía', upload, storeId: 'store1' }), customAdjustPrompt({ productName: 'Guía', upload, storeId: 'store1' })]) {
      expect(prompt).toContain('{{amount:17}}');
      expect(prompt).toContain('en la moneda de quien visita');
    }
    const reference = readFileSync(new URL('../shared/custom-landing-reference.html', import.meta.url), 'utf8');
    expect(validateCustomHtml(reference)).toEqual([]);
    expect(reference).toContain('{{amount:17}}');
    expect(reference).not.toMatch(/US\$\s?\d/);
  });
});

describe('the price card of the quiz', () => {
  const view = { subdomain: 'curso', store: { currency: 'USD', language: 'es' }, offer: { main: { name: 'Guía', price: 1900, compareAtPrice: 9700 }, bonuses: [{ productId: 'b', name: 'Recetario', referenceValue: 1700 }] } };
  const card = money => renderToStaticMarkup(createElement(VisitorMoneyProvider, { value: money }, createElement(OfferCard, { view, t: text => text, copy: quizCopy(undefined, 'es'), onCheckout() {} })));

  it('reads in the visitor\'s currency what the checkout charges, the discount unchanged', () => {
    const html = card(visitorPrices(local('MXN')).money);
    expect(html).toContain('<span class="quiz-offer-amount">$377</span>');
    expect(html).toContain('$1,928</s>');
    expect(html).toContain('<s>$338</s>');
    expect(html).toContain('−80%');
    expect(html).not.toMatch(/\$19\.00|\$97\.00|≈/);
  });

  it('reads in the store\'s currency for a visitor who pays in it, and in the panel\'s preview, which provides none', () => {
    for (const html of [card(visitorPrices(null).money), renderToStaticMarkup(createElement(OfferCard, { view, t: text => text, copy: quizCopy(undefined, 'es'), onCheckout() {} }))]) {
      expect(html).toContain('<span class="quiz-offer-amount">$19.00</span>');
      expect(html).toContain('$97.00</s>');
      expect(html).toContain('<s>$17.00</s>');
    }
  });
});

describe('an order of a buyer elsewhere', () => {
  const HOOK = 'https://discord.example/webhook';
  const downsell = { enabled: true, percent: 20 };
  // A store in dollars: a guide at 19, a free bonus, an extra at 9, and an app offered after
  // the purchase at 47. The day's rates say Stripe charges in pesos, euros and yen.
  async function store({ rates = { MXN: 19.8847, EUR: 0.92472, JPY: 155.3, ARS: 1065.5 }, chargeable = ['USD', 'MXN', 'EUR', 'JPY'], fetchedAt = Date.now() } = {}) {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const opened = await openStore(admin, { name: 'Curso', language: 'es', subdomain: 'curso', downsell,
      main: { key: 'main', name: 'Guía', price: 1900 }, bonuses: [{ key: 'bonus', name: 'Recetario' }],
      upsells: [{ key: 'extra', name: 'Plan', price: 900 }], post: { key: 'app', name: 'App', price: 4700, downsellPercent: 20 } });
    await openCheckout(admin, opened.storeId, 'curso');
    if (rates) await t.run(ctx => ctx.db.insert('fxRates', { base: 'USD', date: '2026-12-13', rates, chargeable, fetchedAt }));
    return { t, admin, ...opened };
  }
  const start = (t, args = {}) => t.action(api.checkout.start, { subdomain: 'curso', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', elements: true, ...args });
  const paid = (sessionId, amount, currency) => paidSession(sessionId, amount, { currency, customer_details: { email: 'ana@example.com', name: 'Ana' } });
  const table = (t, name) => t.run(ctx => ctx.db.query(name).collect());

  it('is priced, charged and kept in their currency: each price at the day\'s rate, rounded down', async () => {
    const { t, ids } = await store();
    const stripe = mockStripe();
    const session = await start(t, { currency: 'MXN', upsellProductIds: [ids.extra] });
    // What the session charges goes back to the page, which checks it against what it shows.
    expect(session).toMatchObject({ currency: 'MXN', total: 55500 });
    const [order] = await table(t, 'orders');
    expect(order).toMatchObject({ currency: 'MXN', total: 55500, status: 'pending', base: { amount: 2800, currency: 'USD', rate: 19.8847 } });
    expect(order.items.map(item => [item.role, item.price])).toEqual([['main', 37700], ['bonus', 0], ['upsell', 17800]]);
    expect((await table(t, 'transactions'))[0]).toMatchObject({ currency: 'MXN', amount: 55500 });
    // Stripe gets the pesos as they are, and converts nothing itself.
    expect(stripe.requests[0].body).toMatchObject({
      'adaptive_pricing[enabled]': 'false',
      'line_items[0][price_data][currency]': 'mxn', 'line_items[0][price_data][unit_amount]': '37700',
      'line_items[1][price_data][currency]': 'mxn', 'line_items[1][price_data][unit_amount]': '17800',
    });

    await sendWebhook(t, paid(session.sessionId, 55500, 'mxn'));
    expect((await table(t, 'orders'))[0]).toMatchObject({ status: 'paid', currency: 'MXN', total: 55500 });
    expect(await t.query(api.storefront.getDelivery, { sessionId: session.sessionId })).toMatchObject({ status: 'paid', currency: 'MXN', total: 55500 });
  });

  it('holds for review a charge that is not the order\'s amount in the order\'s currency', async () => {
    const { t } = await store();
    mockStripe();
    const first = await start(t, { currency: 'MXN' });
    // The dollars of the store's price are not what this order charges.
    await sendWebhook(t, paid(first.sessionId, 1900, 'usd'));
    const second = await start(t, { currency: 'MXN' });
    await sendWebhook(t, paid(second.sessionId, 37600, 'mxn'));
    expect((await table(t, 'transactions')).map(row => [row.status, row.reviewReason, row.charged])).toEqual([
      ['needs_review', 'amount', { amount: 1900, currency: 'USD' }], ['needs_review', 'amount', { amount: 37600, currency: 'MXN' }],
    ]);
  });

  it('counts yen whole, as Stripe does', async () => {
    const { t } = await store();
    const stripe = mockStripe();
    const session = await start(t, { currency: 'jpy' });
    expect(session).toMatchObject({ currency: 'JPY', total: 2950 });
    expect(stripe.requests[0].body).toMatchObject({ 'line_items[0][price_data][currency]': 'jpy', 'line_items[0][price_data][unit_amount]': '2950' });
    await sendWebhook(t, paid(session.sessionId, 2950, 'jpy'));
    expect((await table(t, 'orders'))[0]).toMatchObject({ status: 'paid', currency: 'JPY', total: 2950 });
  });

  it('counts krónur whole and sends them to Stripe times a hundred', async () => {
    const { t, ids } = await store({ rates: { ISK: 138.4 }, chargeable: ['USD', 'ISK'] });
    const stripe = mockStripe();
    // 19 dollars are 2629.6 krónur and 9 are 1245.6: each one rounded down, with no decimals.
    expect(currencyDigits('ISK')).toBe(0);
    const session = await start(t, { currency: 'ISK', upsellProductIds: [ids.extra] });
    expect(session).toMatchObject({ currency: 'ISK', total: 3874 });
    expect((await table(t, 'orders'))[0]).toMatchObject({ currency: 'ISK', total: 3874, status: 'pending', base: { amount: 2800, currency: 'USD', rate: 138.4 } });
    expect((await table(t, 'orders'))[0].items.map(item => [item.role, item.price])).toEqual([['main', 2629], ['bonus', 0], ['upsell', 1245]]);
    expect((await table(t, 'transactions'))[0]).toMatchObject({ currency: 'ISK', amount: 3874 });
    // Stripe still counts the króna with two decimals that no charge may use.
    expect(stripe.requests[0].body).toMatchObject({
      'line_items[0][price_data][currency]': 'isk', 'line_items[0][price_data][unit_amount]': '262900',
      'line_items[1][price_data][currency]': 'isk', 'line_items[1][price_data][unit_amount]': '124500',
    });
    await sendWebhook(t, paid(session.sessionId, 387400, 'isk'));
    expect((await table(t, 'orders'))[0]).toMatchObject({ status: 'paid', currency: 'ISK', total: 3874 });
    expect((await table(t, 'transactions'))[0]).toMatchObject({ status: 'paid', amount: 3874, currency: 'ISK' });
    expect(await t.query(api.storefront.getDelivery, { sessionId: session.sessionId })).toMatchObject({ status: 'paid', currency: 'ISK', total: 3874 });

    // A charge of the krónur as the order counts them is a hundredth of what it sells for.
    const second = await start(t, { currency: 'ISK' });
    expect(second).toMatchObject({ currency: 'ISK', total: 2629 });
    await sendWebhook(t, paid(second.sessionId, 2629, 'isk'));
    expect((await table(t, 'orders'))[1]).toMatchObject({ status: 'needs_review', currency: 'ISK', total: 2629 });
    expect((await table(t, 'transactions'))[1]).toMatchObject({ status: 'needs_review', reviewReason: 'amount' });
  });

  it('is in the store\'s currency whenever theirs cannot be charged, and no page decides the amounts', async () => {
    const stripe = mockStripe();
    // A currency Stripe does not charge this account in, one without a rate, one that is none,
    // the store's own, and no currency at all.
    const { t } = await store();
    for (const currency of ['ARS', 'COP', 'PESOS', 'usd', undefined]) {
      expect(await start(t, { ...(currency ? { currency } : {}) }), String(currency)).toMatchObject({ currency: 'USD', total: 1900 });
    }
    for (const order of await table(t, 'orders')) {
      expect(order).toMatchObject({ currency: 'USD', total: 1900 });
      expect(order.base).toBeUndefined();
    }
    expect(stripe.requests.at(-1).body).toMatchObject({ 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': '1900' });
    // The page only names a currency: an amount of its own is not an argument of the checkout.
    await expect(start(t, { currency: 'MXN', total: 1 })).rejects.toThrow();
  });

  // Independent test databases can generate the same order ID. Each needs its own Stripe key cache.
  it.each([
    ['stale', { fetchedAt: Date.now() - 8 * DAY }],
    ['missing', { rates: null }],
  ])('charges the base price in USD when exchange rates are %s', async (_, fixture) => {
    const { t } = await store(fixture);
    const stripe = mockStripe();
    expect(await start(t, { currency: 'MXN' })).toMatchObject({ currency: 'USD', total: 1900 });
    expect(stripe.requests[0].body).toMatchObject({
      'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': '1900',
    });
  });

  it('applies a discount to the store\'s price, and then converts it', async () => {
    const { t } = await store();
    mockStripe();
    // 20% off 19 USD is 15.20 USD: 302.24 pesos, 302.
    expect(await start(t, { currency: 'MXN', downsell: true })).toMatchObject({ currency: 'MXN', total: 30200 });
    expect((await table(t, 'orders'))[0]).toMatchObject({ downsell: true, base: { amount: 1520, currency: 'USD' } });
  });

  it('offers the purchase that follows in the currency of the one just paid, whatever the page says', async () => {
    const { t } = await store();
    const stripe = mockStripe();
    const session = await start(t, { currency: 'MXN' });
    await sendWebhook(t, paid(session.sessionId, 37700, 'mxn'));
    expect((await t.query(api.storefront.getDelivery, { sessionId: session.sessionId })).postPurchaseOffer).toMatchObject({ price: 4700, currency: 'USD' });
    // 47 USD are 934.58 pesos: 934. The offer takes no currency from the browser.
    const offer = await t.action(api.checkout.startPostPurchase, { parentSessionId: session.sessionId, attemptId: crypto.randomUUID(), via: 'path', elements: true });
    expect(offer).toMatchObject({ currency: 'MXN', total: 93400 });
    expect(stripe.requests.at(-1).body).toMatchObject({ 'line_items[0][price_data][currency]': 'mxn', 'line_items[0][price_data][unit_amount]': '93400' });
    await expect(t.action(api.checkout.startPostPurchase, { parentSessionId: session.sessionId, attemptId: crypto.randomUUID(), via: 'path', currency: 'USD' })).rejects.toThrow();
    await sendWebhook(t, paid(offer.sessionId, 93400, 'mxn'));
    expect((await table(t, 'orders')).map(order => [order.currency, order.total, order.status])).toEqual([['MXN', 37700, 'paid'], ['MXN', 93400, 'paid']]);

    // A different buyer who paid in dollars is offered it in dollars.
    const dollars = await start(t);
    await sendWebhook(t, paidSession(dollars.sessionId, 1900));
    expect(await t.action(api.checkout.startPostPurchase, { parentSessionId: dollars.sessionId, attemptId: crypto.randomUUID(), via: 'path', elements: true })).toMatchObject({ currency: 'USD', total: 4700 });
  });

  it('tells the buyer and the seller the sale in the currency it was paid in', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t, admin, ids } = await store();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    const discord = mockDiscord(HOOK);
    const session = await start(t, { currency: 'MXN', country: 'MX', operatingSystem: 'ios', browser: 'safari', upsellProductIds: [ids.extra] });
    await sendWebhook(t, paid(session.sessionId, 55500, 'mxn'));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // The receipt reads like the buyer's card statement: whole pesos, the total with its code.
    const [{ body }] = resend.emails;
    for (const part of [body.html, body.text]) {
      for (const text of ['$377', '$178', '$555 MXN']) expect(part).toContain(text);
      expect(part).not.toMatch(/\$19\.00|\$28\.00|USD/);
    }
    // Discord headlines the listed USD price and breaks down the actual charge below.
    expect(discord.messages[0].content).toMatch(/^🔥 NUEVA VENTA 🔥 - Curso 🇪🇸 - en 🇲🇽 a USD\s28\.00$/);
    expect(discord.messages[0].embeds[0].fields).toEqual([
      { name: 'Mercado', value: '🇪🇸 Español', inline: true },
      { name: 'País del comprador', value: '🇲🇽 México', inline: true },
      { name: 'Cobrado', value: expect.stringMatching(/^MXN\s555\.00$/), inline: true },
      { name: 'Origen', value: 'Checkout principal', inline: true },
      { name: 'Dispositivo', value: 'iPhone · Safari', inline: true },
    ]);
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ status: 'paid', currency: 'MXN', total: 55500 });
  });
});
