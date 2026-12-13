import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { backend, signedIn, mockStripe, mockResend, stripeEvent, sendWebhook, openStore, publishLanding, WEBHOOK_SECRET } from './helpers';
import { confirmCheckout, paysInOwnCurrency } from '../src/storefront/confirmCheckout.js';
import { formatStripeAmount, paidTotal, withCurrencyCode } from '../shared/currencies.js';
import { OrderSummary } from '../src/templates/PostPurchaseContent.jsx';
import { sessionAmounts } from '../convex/lib/stripe';
import { saleLabel, saleMessage } from '../convex/discord';
import { MarketFields, marketArgs } from '../src/panel/MarketFields.jsx';

// A store prices in the base currency and Stripe lets a buyer elsewhere pay in their own
// (Adaptive Pricing). The order stays in the store's currency; what the buyer paid is kept next
// to it, for them to read on their receipt and for the seller to answer about.
const ADMIN = 'owner@example.com';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('RESEND_API_KEY', 're_test_only');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function store() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const opened = await openStore(admin, { name: 'Curso', language: 'es', subdomain: 'curso', main: { key: 'main', name: 'Guía', price: 1900 }, bonuses: [{ key: 'bonus', name: 'Recetario' }] });
  await publishLanding(admin, opened.storeId, 'curso');
  return { t, admin, ...opened };
}
const start = t => t.action(api.checkout.start, { subdomain: 'curso', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', elements: true });
const paid = (sessionId, session) => stripeEvent('checkout.session.completed', {
  id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, customer_details: { email: 'ana@example.com', name: 'Ana' }, ...session,
});
const transactions = t => t.run(ctx => ctx.db.query('transactions').collect());

describe('a buyer who pays in their own currency', () => {
  it('leaves the order paid in the store\'s currency, with what they paid next to it', async () => {
    const { t, admin } = await store();
    mockStripe();
    const { sessionId } = await start(t);
    // The session stays in dollars; the pesos the buyer saw come apart.
    await sendWebhook(t, paid(sessionId, { amount_total: 1900, currency: 'usd', presentment_details: { presentment_amount: 35000, presentment_currency: 'mxn' } }));
    expect((await transactions(t))[0]).toMatchObject({ status: 'paid', amount: 1900, currency: 'USD', presentment: { amount: 35000, currency: 'MXN' } });
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ status: 'paid', total: 1900, currency: 'USD', presentment: { amount: 35000, currency: 'MXN' }, charged: null });
    // The sale counts in dollars everywhere the seller reads it.
    expect((await admin.query(api.orders.recentSales, {}))[0]).toMatchObject({ amount: 1900, currency: 'USD' });
  });

  it('reads the same payment from an endpoint on an API version before 2025-03-31', async () => {
    const { t } = await store();
    mockStripe();
    const { sessionId } = await start(t);
    // There the session carries the buyer's currency, and the store's amounts come apart.
    await sendWebhook(t, paid(sessionId, { amount_total: 35000, currency: 'mxn', currency_conversion: { amount_subtotal: 1900, amount_total: 1900, fx_rate: '18.42', source_currency: 'usd' } }));
    expect((await transactions(t))[0]).toMatchObject({ status: 'paid', amount: 1900, currency: 'USD', presentment: { amount: 35000, currency: 'MXN' } });
  });

  it('keeps nothing apart when the buyer paid in the store\'s currency', async () => {
    const { t } = await store();
    mockStripe();
    const first = await start(t);
    await sendWebhook(t, paid(first.sessionId, { amount_total: 1900, currency: 'usd', presentment_details: { presentment_amount: 1900, presentment_currency: 'usd' } }));
    const second = await start(t);
    await sendWebhook(t, paid(second.sessionId, { amount_total: 1900, currency: 'usd', presentment_details: null }));
    for (const transaction of await transactions(t)) {
      expect(transaction.status).toBe('paid');
      expect(transaction.presentment).toBeUndefined();
    }
  });

  it('still holds for review a charge whose amount in the store\'s currency is not the order\'s', async () => {
    const { t, admin } = await store();
    mockStripe();
    const first = await start(t);
    // Converted from another amount: the pesos say nothing about what the store received.
    await sendWebhook(t, paid(first.sessionId, { amount_total: 100, currency: 'usd', presentment_details: { presentment_amount: 35000, presentment_currency: 'mxn' } }));
    // A session in pesos with nothing that tells the store's amount is never taken as paid.
    const second = await start(t);
    await sendWebhook(t, paid(second.sessionId, { amount_total: 35000, currency: 'mxn' }));
    expect((await transactions(t)).map(transaction => [transaction.status, transaction.reviewReason])).toEqual([['needs_review', 'amount'], ['needs_review', 'amount']]);
    expect((await admin.query(api.orders.list, {})).map(order => order.charged)).toEqual([{ amount: 35000, currency: 'MXN' }, { amount: 100, currency: 'USD' }]);
    for (const { sessionId } of [first, second]) expect(await t.query(api.storefront.getDelivery, { sessionId })).toMatchObject({ status: 'needs_review', deliveries: [] });
  });

  it('reads on the receipt the total they paid, and no price in the store\'s currency', async () => {
    const { t } = await store();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    const local = await start(t);
    await sendWebhook(t, paid(local.sessionId, { amount_total: 1900, currency: 'usd', presentment_details: { presentment_amount: 35000, presentment_currency: 'mxn' } }));
    const dollars = await start(t);
    await sendWebhook(t, paid(dollars.sessionId, { amount_total: 1900, currency: 'usd' }));
    await settle();
    const [pesos, usd] = resend.emails.map(email => email.body);
    for (const part of [pesos.html, pesos.text]) {
      expect(part).toContain('$350.00 MXN');
      expect(part).not.toContain('19.00');
      expect(part).toContain('Guía');
      expect(part).toContain('Recetario');
    }
    expect(pesos.text).toContain('Guía\n');
    // A buyer who paid in dollars reads the receipt as it always was.
    for (const part of [usd.html, usd.text]) expect(part).toContain('$19.00 USD');
    expect(usd.text).toContain('Guía: $19.00');
  });
});

describe('the total paid on /gracias', () => {
  const labels = { summaryTitle: 'Resumen', summaryTotal: 'Total pagado', free: 'Gratis' };
  const items = [{ name: 'Guía', role: 'main', price: 1900 }, { name: 'Recetario', role: 'bonus', price: 0 }];
  const summary = order => renderToStaticMarkup(createElement(OrderSummary, { order: { items, total: 1900, currency: 'USD', ...order }, labels, language: 'es' }));

  it('is what the buyer paid in their own currency, named by its code, without the store\'s prices', async () => {
    const { t } = await store();
    mockStripe();
    const { sessionId } = await start(t);
    await sendWebhook(t, paid(sessionId, { amount_total: 1900, currency: 'usd', presentment_details: { presentment_amount: 35000, presentment_currency: 'mxn' } }));
    const delivery = await t.query(api.storefront.getDelivery, { sessionId });
    expect(delivery).toMatchObject({ status: 'paid', total: 1900, currency: 'USD', presentment: { amount: 35000, currency: 'MXN' } });
    const html = summary({ presentment: delivery.presentment });
    expect(html).toContain('<span>Total pagado</span><strong>$350.00 MXN</strong>');
    expect(html).not.toContain('19.00');
    expect(html).toContain('<span>Guía</span></li>');
    expect(html).toContain('<strong class="is-free">Gratis</strong>');
  });

  it('is the order\'s total, with its code too, when the buyer paid in the store\'s currency', async () => {
    const { t } = await store();
    mockStripe();
    const { sessionId } = await start(t);
    await sendWebhook(t, paid(sessionId, { amount_total: 1900, currency: 'usd' }));
    expect((await t.query(api.storefront.getDelivery, { sessionId })).presentment).toBeNull();
    const html = summary({ presentment: null });
    expect(html).toContain('<span>Total pagado</span><strong>$19.00 USD</strong>');
    expect(html).toContain('<span>Guía</span><strong>$19.00</strong>');
  });

  it('names the currency once', () => {
    expect(withCurrencyCode('$350.00', 'mxn')).toBe('$350.00 MXN');
    expect(withCurrencyCode('CHF 19.99', 'CHF')).toBe('CHF 19.99');
    expect(withCurrencyCode('$19.00', '')).toBe('$19.00');
    // A currency outside the list, written as the language of the store writes amounts.
    expect(paidTotal({ total: 1900, currency: 'USD', presentment: { amount: 1999, currency: 'CHF' } }, 'de-DE')).toMatch(/^19,99\sCHF$/);
  });
});

describe('the sale alerts of Discord and Pushover', () => {
  const sale = { offerName: 'Curso', language: 'es', currency: 'USD', total: 1900 };

  it('add what the buyer paid in their own currency to what the store charged', () => {
    const local = { ...sale, presentment: { amount: 35000, currency: 'MXN' } };
    expect(saleMessage(local).content).toMatch(/^🔥 NUEVA VENTA 🔥 - Curso - 🇪🇸 Español - USD\s19\.00 \(pagó MXN\s350\.00\)$/);
    expect(saleLabel(local, ' · ')).toMatch(/^Curso · 🇪🇸 Español · USD\s19\.00 \(pagó MXN\s350\.00\)$/);
    // Paid in the store's currency, the alert reads as it always did.
    expect(saleLabel(sale, ' · ')).toMatch(/^Curso · 🇪🇸 Español · USD\s19\.00$/);
  });

  it('read it from the payment Stripe confirmed', async () => {
    const { t } = await store();
    mockStripe();
    const { sessionId } = await start(t);
    await sendWebhook(t, paid(sessionId, { amount_total: 1900, currency: 'usd', presentment_details: { presentment_amount: 35000, presentment_currency: 'mxn' } }));
    const [{ _id }] = await transactions(t);
    expect(await t.query(internal.discord.sale, { transactionId: _id })).toEqual({ status: 'paid', offerName: 'Curso', language: 'es', currency: 'USD', total: 1900, presentment: { amount: 35000, currency: 'MXN' } });
  });
});

describe('the amounts of a Checkout Session', () => {
  it('are the store\'s own, wherever the API version of the endpoint puts them', () => {
    expect(sessionAmounts({ amount_total: 1900, currency: 'usd' })).toEqual({ amountTotal: 1900, currency: 'usd', presentmentAmount: undefined, presentmentCurrency: undefined });
    expect(sessionAmounts({ amount_total: 1900, currency: 'usd', presentment_details: { presentment_amount: 35000, presentment_currency: 'mxn' } }))
      .toEqual({ amountTotal: 1900, currency: 'usd', presentmentAmount: 35000, presentmentCurrency: 'mxn' });
    expect(sessionAmounts({ amount_total: 35000, currency: 'mxn', currency_conversion: { amount_total: 1900, source_currency: 'usd' } }))
      .toEqual({ amountTotal: 1900, currency: 'usd', presentmentAmount: 35000, presentmentCurrency: 'mxn' });
    // Nothing is guessed from a field that is not what Stripe sends.
    expect(sessionAmounts({ amount_total: '1900', currency: 5, currency_conversion: {} })).toEqual({ amountTotal: undefined, currency: undefined, presentmentAmount: undefined, presentmentCurrency: undefined });
  });
});

describe('what the buyer paid, as it is written', () => {
  it('follows Stripe\'s decimals for every currency, listed here or not', () => {
    expect(formatStripeAmount(35000, 'mxn')).toBe('$350.00');
    expect(formatStripeAmount(35000, 'MXN', { code: true })).toMatch(/^MXN\s350\.00$/);
    expect(formatStripeAmount(1999, 'BRL')).toMatch(/^R\$\s19,99$/);
    // Zero and three decimals, and krónur: whole, although Stripe counts them in hundredths.
    expect(formatStripeAmount(2990, 'JPY')).toMatch(/^[¥￥]2,990$/);
    expect(formatStripeAmount(150000, 'ISK')).toMatch(/1\.500\s?kr\.?$/);
    expect(formatStripeAmount(5250, 'KWD', { code: true })).toMatch(/^KWD\s5\.250$/);
    // Intl gives these none; Stripe counts two. A currency outside the list is written in `locale`.
    expect(formatStripeAmount(250000, 'RSD', { code: true })).toMatch(/^2\.500,00\sRSD$/);
    expect(formatStripeAmount(250000, 'LBP', { code: true })).toMatch(/^LBP\s2,500\.00$/);
    expect(formatStripeAmount(1999, 'CHF', { locale: 'de-DE', code: true })).toMatch(/^19,99\sCHF$/);
    expect(formatStripeAmount(1999, 'not-a-code')).toBe('19.99 NOT-A-CODE');
  });

});

describe('confirming a checkout shown in the buyer\'s currency', () => {
  const expected = { total: 1900, currency: 'USD' };
  const session = change => ({
    currency: 'mxn', email: 'ana@example.com', total: { total: { minorUnitsAmount: 35000, amount: 'MX$350.00' } },
    currencyOptions: [{ currency: 'usd', minorUnitsAmount: 1900, amount: '$19.00' }, { currency: 'mxn', minorUnitsAmount: 35000, amount: 'MX$350.00', currencyConversion: { fxRate: 18.42, sourceCurrency: 'usd' } }],
    confirm: vi.fn().mockResolvedValue({ type: 'success' }), ...change,
  });

  it('confirms when the store\'s own amount is the order\'s', async () => {
    const checkout = session();
    expect(paysInOwnCurrency(checkout, 'USD')).toBe(true);
    expect(await confirmCheckout(checkout, null, expected, vi.fn())).toEqual({ type: 'success' });
    // Back in the store's currency, the session total is the amount again.
    const dollars = session({ currency: 'usd', total: { total: { minorUnitsAmount: 1900, amount: '$19.00' } } });
    expect(paysInOwnCurrency(dollars, 'USD')).toBe(false);
    expect((await confirmCheckout(dollars, null, expected, vi.fn())).type).toBe('success');
  });

  it('refuses a session converted from another amount or another currency, and one that does not say', async () => {
    const usd = (minorUnitsAmount, currency = 'usd') => ({ currency, minorUnitsAmount, amount: '' });
    const mxn = (sourceCurrency = 'usd') => ({ currency: 'mxn', minorUnitsAmount: 35000, amount: '', ...(sourceCurrency ? { currencyConversion: { fxRate: 18.42, sourceCurrency } } : {}) });
    for (const currencyOptions of [
      [usd(1899), mxn()],
      [usd(1900, 'eur'), mxn('eur')],
      [usd(1900), mxn(null)],
      [mxn()],
      [],
      null,
    ]) {
      const checkout = session({ currencyOptions });
      const initiate = vi.fn();
      expect((await confirmCheckout(checkout, null, expected, initiate)).type, JSON.stringify(currencyOptions)).toBe('error');
      expect(checkout.confirm).not.toHaveBeenCalled();
      expect(initiate).not.toHaveBeenCalled();
    }
    // In the store's currency, a total that is not the order's is still refused.
    expect((await confirmCheckout(session({ currency: 'usd', total: { total: { minorUnitsAmount: 1800 } } }), null, expected, vi.fn())).type).toBe('error');
  });
});

describe('the form that opens a market', () => {
  it('asks for a language and an address, never for a currency', () => {
    const html = renderToStaticMarkup(createElement(MarketFields, { market: { language: 'pt', subdomain: '' }, onChange: () => {}, taken: ['es'] }));
    expect(html).toContain('Idioma');
    expect(html).toContain('Subdominio');
    expect(html).not.toMatch(/<label[^>]*>Moneda/);
    expect(html).toContain('Sus precios se cargan en USD');
    // One market per language: the ones the offer already sells in cannot be picked again.
    expect(html).toMatch(/<option value="es" disabled="">[^<]*\(ya abierto\)<\/option>/);
    expect(html).toMatch(/<option value="pt" selected="">/);
    expect(marketArgs({ language: 'pt', subdomain: ' Mi Tienda- ' })).toEqual({ language: 'pt', subdomain: 'mi-tienda' });
    expect(marketArgs({ language: 'pt', subdomain: '' })).toEqual({ language: 'pt' });
  });
});
