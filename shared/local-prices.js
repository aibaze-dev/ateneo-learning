import { BASE_CURRENCY, currencyDigits, maxCharge, overStripeLimit, stripeDecimals } from './currencies.js';
import { RATES_MAX_AGE_MS } from './country-currency.js';

// Regular (struck-through) price of a product in this store, shown only when it is above `price`.
export function compareAtPrice(price, reference) {
  return price !== undefined && reference !== undefined && reference > price ? reference : undefined;
}

// A visitor elsewhere is shown, and charged, the store's prices in their own currency: each price
// at the day's rate, rounded down to a whole amount. The page and the server work it out with
// this file from the same rates (convex/fx.ts), so what a landing shows is what the card pays.
// `local` is `{ currency, rate }`: the currency and how many of its units one of the store's buys.

// A dinar buys several dollars: rounded down to a whole one, a price would lose too much of
// itself. The currencies Stripe counts with three decimals are not charged in.
const tooStrong = currency => stripeDecimals(currency) === 3;

// Stripe caps a charge at a number of units that a weak currency reaches soon (a few dozen
// dollars are millions of som). A currency is charged in only while an order of this much of
// the store's own still fits under that cap.
export const LARGEST_ORDER = 500;
const tooWeak = (currency, rate) => LARGEST_ORDER * rate * 10 ** currencyDigits(currency) > maxCharge(currency);

// The currency a visitor is charged in, for the rates of the day: null when it is the store's
// own, when there is no fresh rate for it, when Stripe does not charge in it (the rates only
// carry the currencies it does), or when its amounts would not suit a charge.
export function localCurrency(currency, fx, now = Date.now()) {
  const code = String(currency ?? '').trim().toUpperCase(), base = BASE_CURRENCY;
  if (!/^[A-Z]{3}$/.test(code) || code === base || tooStrong(code) || fx?.base !== base) return null;
  if (!(now - fx.fetchedAt <= RATES_MAX_AGE_MS)) return null;
  const rate = fx.rates?.[code];
  return rate > 0 && !tooWeak(code, rate) ? { currency: code, rate } : null;
}

// An amount of the store (in its minor unit) in the visitor's currency (in its own): whole units,
// rounded down. What costs something never rounds down to nothing: it costs one unit at least.
// Without `local` it is the store's amount, untouched.
export function localAmount(amount, local) {
  if (!local) return amount;
  const units = Math.floor(amount / 10 ** currencyDigits(BASE_CURRENCY) * local.rate + 1e-9);
  return (amount > 0 ? Math.max(1, units) : units) * 10 ** currencyDigits(local.currency);
}

// The items of an order as the visitor is charged them: each price converted on its own, and the
// total their sum, so it is the sum of what the page shows. Null when that total is more than
// Stripe charges in the currency: the order is then charged in the store's.
export function localOrder(items, local) {
  const priced = items.map(item => ({ ...item, price: localAmount(item.price, local) }));
  const total = priced.reduce((sum, item) => sum + item.price, 0);
  return local && overStripeLimit(total, local.currency) ? null : { items: priced, total };
}
