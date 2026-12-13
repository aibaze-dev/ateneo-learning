import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buyerCurrencyKey, buyerMoney, createBuyerCurrencyStore, paidCurrency, sessionCurrency } from '../src/storefront/buyerCurrency.js';
import { exitIntentCopy } from '../src/storefront/exitIntent.js';
import PostPurchaseOfferCard from '../src/templates/PostPurchaseOfferCard.jsx';

// Stripe shows a buyer elsewhere their own currency in the payment form. The pages around the
// form write their prices in it too, converted at the rate of that same session.
const session = change => ({
  currency: 'mxn', total: { total: { minorUnitsAmount: 35000 } },
  currencyOptions: [{ currency: 'usd', minorUnitsAmount: 1900 }, { currency: 'mxn', minorUnitsAmount: 35000, currencyConversion: { fxRate: 18.42, sourceCurrency: 'usd' } }],
  ...change,
});

describe('the currency a payment form shows the buyer', () => {
  it('is theirs with the rate of the session, and none while the form shows the store\'s', () => {
    expect(sessionCurrency(session(), 'USD')).toEqual({ currency: 'MXN', rate: 35000 / 1900 });
    expect(sessionCurrency(session({ currency: 'usd', total: { total: { minorUnitsAmount: 1900 } } }), 'USD')).toBeNull();
    expect(sessionCurrency(null, 'USD')).toBeNull();
  });

  it('is not guessed from a session that does not say what the store charges', () => {
    const mxn = { currency: 'mxn', minorUnitsAmount: 35000, currencyConversion: { fxRate: 18.42, sourceCurrency: 'usd' } };
    for (const currencyOptions of [null, [], [mxn], [{ currency: 'usd', minorUnitsAmount: 0 }, mxn],
      [{ currency: 'eur', minorUnitsAmount: 1900 }, { ...mxn, currencyConversion: { fxRate: 20, sourceCurrency: 'eur' } }]]) {
      expect(sessionCurrency(session({ currencyOptions }), 'USD'), JSON.stringify(currencyOptions)).toBeNull();
    }
    expect(sessionCurrency(session({ total: { total: { minorUnitsAmount: 0 } } }), 'USD')).toBeNull();
  });

  it('is the one of an order already paid in it', () => {
    expect(paidCurrency({ total: 1900, currency: 'USD', presentment: { amount: 35000, currency: 'MXN' } })).toEqual({ currency: 'MXN', rate: 35000 / 1900 });
    expect(paidCurrency({ total: 1900, currency: 'USD', presentment: null })).toBeNull();
    expect(paidCurrency({ total: 0, currency: 'USD', presentment: { amount: 35000, currency: 'MXN' } })).toBeNull();
    expect(paidCurrency(undefined)).toBeNull();
  });
});

describe('prices written in the buyer\'s currency', () => {
  it('convert every amount of the store at the rate of the session', () => {
    const money = buyerMoney(sessionCurrency(session(), 'USD'), 'USD', 'es');
    // The amount the session charges comes back exactly; the others at the same rate.
    expect(money(1900)).toBe('$350.00');
    expect(money(3800)).toBe('$700.00');
    expect(money(900)).toBe('$165.79');
  });

  it('write a difference as the two amounts on screen give it', () => {
    // 30.00 and 20.00 USD at 20.6225 read $618.67 and $412.45. The 10.00 USD between them would
    // convert to $206.23 on its own, one cent more than what the buyer subtracts.
    const money = buyerMoney({ currency: 'MXN', rate: 20.6225 }, 'USD', 'es');
    expect([money(3000), money(2000), money(1000)]).toEqual(['$618.67', '$412.45', '$206.23']);
    expect(money.minus(3000, 2000)).toBe('$206.22');
    // In the store's currency it is the plain difference.
    expect(buyerMoney(null, 'USD', 'es').minus(3000, 2000)).toBe('$10.00');
    // The price a page asks for carries the code of the buyer's currency, and none in the store's.
    expect(money.named(2000)).toBe('$412.45 MXN');
    expect(buyerMoney(null, 'USD', 'es').named(2000)).toBe('$20.00');
  });

  it('follow the decimals of each currency', () => {
    // 19.00 USD at 150 yen, at 0.3 dinar (three decimals) and at 138 krónur (whole, in hundredths for Stripe).
    expect(buyerMoney({ currency: 'JPY', rate: 1.5 }, 'USD', 'en')(1900)).toMatch(/^[¥￥]2,850$/);
    expect(buyerMoney({ currency: 'KWD', rate: 3 }, 'USD', 'en')(1900)).toMatch(/5\.700/);
    expect(buyerMoney({ currency: 'ISK', rate: 138 }, 'USD', 'en')(1900)).toMatch(/2\.622\s?kr\.?$/);
    // A store in krónur counts whole ones; Stripe, their hundredths.
    expect(buyerMoney({ currency: 'USD', rate: 0.0072 }, 'ISK', 'en')(2500)).toBe('$18.00');
    // A currency outside the list is written as the language of the store writes numbers.
    expect(buyerMoney({ currency: 'CHF', rate: 0.9 }, 'USD', 'de')(1900)).toMatch(/^17,10\sCHF$/);
  });

  it('stay in the store\'s currency without one, or with one that is not a currency', () => {
    for (const local of [null, undefined, {}, { currency: 'mxn', rate: 18 }, { currency: 'MXN', rate: 0 }, { currency: 'MXN', rate: Infinity }, { currency: 'MXN', rate: '18' }]) {
      expect(buyerMoney(local, 'USD', 'es')(1900), JSON.stringify(local)).toBe('$19.00');
    }
  });

  it('reach the exit pop-up of the checkout', () => {
    const view = { content: {}, store: { language: 'en', currency: 'USD' }, offer: { main: { name: 'Guide', price: 1900, compareAtPrice: 3800 }, bonuses: [] } };
    const money = buyerMoney({ currency: 'MXN', rate: 35000 / 1900 }, 'USD', 'en');
    const dollars = JSON.stringify(exitIntentCopy(view, 'checkout', amount => `US ${amount}`));
    const pesos = JSON.stringify(exitIntentCopy(view, 'checkout', money));
    expect(dollars).toContain('US 1900');
    expect(pesos).toContain('$350.00');
    expect(pesos).not.toContain('US ');
    // The saving is the one the checkout shows next to it, to the cent (30.00 − 20.00 USD at 20.6225).
    const odd = { ...view, offer: { main: { name: 'Guide', price: 2000, compareAtPrice: 3000 }, bonuses: [] } };
    expect(JSON.stringify(exitIntentCopy(odd, 'checkout', buyerMoney({ currency: 'MXN', rate: 20.6225 }, 'USD', 'en')))).toContain('$206.22');
  });

  it('reach the card of the post-purchase offer, which is in the store\'s currency without them', () => {
    const offer = { name: 'Course', price: 4700, downsellPrice: 3760, downsellPercent: 20, finalPrice: 3290, finalPercent: 30, content: { language: 'en' } };
    const card = props => renderToStaticMarkup(createElement(PostPurchaseOfferCard, { offer, currency: 'USD', stage: 'offer', canPurchase: true, onAccept() {}, onDecline() {}, ...props }));
    expect(card()).toContain('$47.00');
    const local = card({ money: buyerMoney({ currency: 'BRL', rate: 5 }, 'USD', 'en') });
    // The price it asks for names its currency; in the store's own it reads as it always did.
    expect(local).toMatch(/R\$\s235,00 BRL/);
    expect(local).not.toContain('$47.00');
    expect(card()).not.toContain('USD');
  });
});

describe('what the last payment form said, kept for the next pages', () => {
  const storage = (initial = {}) => {
    const items = new Map(Object.entries(initial));
    return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), items };
  };
  const pesos = { currency: 'MXN', rate: 18.42 };

  it('is unknown until a form speaks, then the buyer\'s currency or the store\'s', () => {
    const tab = storage();
    const store = createBuyerCurrencyStore({ getStorage: () => tab });
    const heard = vi.fn();
    store.subscribe(heard);
    expect(store.read('curso')).toBeUndefined();
    store.write('curso', pesos);
    expect(store.read('curso')).toEqual(pesos);
    // The same object while nothing changes, as React needs it; saying it again tells nobody.
    expect(store.read('curso')).toBe(store.read('curso'));
    store.write('curso', { ...pesos });
    expect(heard).toHaveBeenCalledTimes(1);
    // The buyer switched back to the store's currency: remembered too, and not the same as unknown.
    store.write('curso', null);
    expect(store.read('curso')).toBeNull();
    expect(heard).toHaveBeenCalledTimes(2);
    expect(tab.items.get(buyerCurrencyKey('curso'))).toBe('null');
    // Each store keeps its own.
    expect(store.read('otra')).toBeUndefined();
  });

  it('is read by the next page of the same tab, and only if it is a currency', () => {
    const read = saved => createBuyerCurrencyStore({ getStorage: () => storage(saved === undefined ? {} : { [buyerCurrencyKey('curso')]: saved }) }).read('curso');
    expect(read(JSON.stringify(pesos))).toEqual(pesos);
    expect(read('null')).toBeNull();
    for (const junk of [undefined, '', '{', '"MXN"', '{"currency":"mxn","rate":18}', '{"currency":"MXN","rate":-1}', '{"currency":"MXN"}']) expect(read(junk), String(junk)).toBeUndefined();
    // A saved value carries nothing else to the page.
    expect(read(JSON.stringify({ ...pesos, extra: '<script>' }))).toEqual(pesos);
  });

  it('works for the visit when the browser gives no storage', () => {
    const blocked = createBuyerCurrencyStore({ getStorage: () => { throw new Error('blocked'); } });
    expect(blocked.read('curso')).toBeUndefined();
    blocked.write('curso', pesos);
    expect(blocked.read('curso')).toEqual(pesos);
    const none = createBuyerCurrencyStore({ getStorage: () => null });
    none.write('curso', pesos);
    expect(none.read('curso')).toEqual(pesos);
  });
});
