import { BASE_CURRENCY, withCurrencyCode, buyerAmount } from '../../shared/currencies.js';
import { countryCurrency } from '../../shared/country-currency.js';
import { localAmount, localCurrency, localOrder } from '../../shared/local-prices.js';

// The prices of a page for this visitor, without React: the pages read them through
// visitor-prices.js, and landing-boot.js, which runs before the app, reads them here.

// A visitor elsewhere reads, and pays, the store's prices in their own currency: every price at
// the day's rate, rounded down to a whole amount (shared/local-prices.js, the same rule the
// server charges by). The currency is the one of the country they are in.

// The prices of a page for a visitor who pays in `local` (`{ currency, rate }`, or null for the
// store's own currency). Amounts go in as the store has them and come out as the visitor pays them.
// - `money(amount)` writes a price; `money.minus(high, low)` the difference of two as written on
//   screen; `money.named(amount)` a total, with the code of its currency.
// - `charge(amount)` is what the checkout charges for it: `{ total, currency }`.
// Where an amount is an order of several prices, it is passed as their list: each is converted
// on its own and the total is their sum, exactly as the server prices the order (localOrder). An
// order too large to charge in the visitor's currency is charged, and written, in the store's.
export function visitorPrices(local) {
  const base = BASE_CURRENCY, currency = local?.currency ?? base;
  const one = amount => localAmount(amount, local);
  const listOf = amount => (Array.isArray(amount) ? amount : [amount]);
  const charge = amount => {
    const prices = listOf(amount);
    const order = local && localOrder(prices.map(price => ({ price })), local);
    return order ? { total: order.total, currency } : { total: prices.reduce((total, price) => total + price, 0), currency: base };
  };
  const written = ({ total, currency: code }) => buyerAmount(total, code);
  const money = Object.assign(amount => (Array.isArray(amount) ? written(charge(amount)) : buyerAmount(one(amount), currency)), {
    // Keep the comparison in the currency actually charged, including a fallback to USD.
    previous: (reference, price) => {
      const paid = charge(price);
      const original = paid.currency === currency ? one(reference) : reference;
      return original > paid.total ? buyerAmount(original, paid.currency) : null;
    },
    minus: (high, low) => {
      const paid = charge(low);
      const from = listOf(high).reduce((total, price) => total + (paid.currency === currency ? one(price) : price), 0);
      return buyerAmount(from - paid.total, paid.currency);
    },
    named: amount => { const order = charge(amount); return withCurrencyCode(written(order), order.currency); },
    // For comparisons and savings: convert each line, then format the sum without converting twice.
    amount: one, format: value => buyerAmount(value, currency), currency,
  });
  return { money, totalLabel: money.named, charge, currency, local: local ?? null };
}

// The currency a visitor pays in, from what is known so far.
// `rates` is what fx.rates answered: undefined while it has not, null when there are none (the
// store's own currency then, and nobody waits to learn where the visitor is).
// `country` is theirs: undefined while nobody has said, null when it is unknown. `fixed` names
// the currency instead of the country.
// `settled` turns true once the currency can be told; `local` is then `{ currency, rate }`, or
// null for the store's own.
export function visitorLocal({ rates, country, fixed, active = true }) {
  const asked = active && rates !== null;
  const settled = !asked || (rates !== undefined && (Boolean(fixed) || country !== undefined));
  return { settled, local: asked && settled ? localCurrency(fixed ?? countryCurrency(country), rates) : null };
}

// The prices a custom landing is written with are decided once, before its frame loads: new
// prices would load it again. `{ money }` to write them with, or null while the page has to keep
// waiting for the visitor's currency. `late`: it waited long enough, and without a currency it
// shows the store's own prices (`money` undefined, as the frame writes them without one).
export const decideMoney = ({ settled, money, late = false }) => (settled ? { money } : late ? { money: undefined } : null);

// That decision from the answers themselves, for what runs before the app (landing-boot.js).
export function landingMoney({ rates, country, late = false }) {
  const { settled, local } = visitorLocal({ rates, country });
  return decideMoney({ settled, late, money: settled ? visitorPrices(local).money : undefined });
}
