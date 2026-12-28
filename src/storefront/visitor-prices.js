import { createContext, createElement, useContext, useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { BASE_CURRENCY, withCurrencyCode, buyerAmount } from '../../shared/currencies.js';
import { countryCurrency } from '../../shared/country-currency.js';
import { localAmount, localCurrency, localOrder } from '../../shared/local-prices.js';
import { useVisitorCountry } from './visitor-country.js';
import { useEarlyRates } from './early-landing.js';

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

// The day's rates, asked once for the whole store (Storefront.jsx) and read by every page of it.
// Outside that provider there are none: the panel's previews, and a page rendered on its own,
// read the store's own currency.
// At a store's address index.html asked for them before the app loaded: that answer prices the
// page until the live query, which opens with the app's connection, takes over.
const NO_RATES = null;
const Rates = createContext(NO_RATES);
export function VisitorRatesProvider({ children }) {
  const live = useQuery(api.fx.rates, {});
  const early = useEarlyRates();
  return createElement(Rates.Provider, { value: live === undefined ? early : live }, children);
}

// The prices of a page of the store for this visitor.
// `currency` fixes the currency instead of asking for the country: an offer made after a purchase
// is in the currency of that purchase.
// `settled` turns true once the currency is known: a page that charges waits for it.
// `enabled: false`, a view that has not arrived and a render outside a browser read the store's
// own currency.
export function useVisitorPrices(view, { enabled = true, currency: fixed } = {}) {
  const fx = useContext(Rates);
  const active = enabled && fx !== NO_RATES && typeof window !== 'undefined' && Boolean(view?.store);
  const country = useVisitorCountry(active && !fixed);
  const settled = !active || (fx !== undefined && (Boolean(fixed) || country !== undefined));
  const local = active && settled ? localCurrency(fixed ?? countryCurrency(country), fx) : null;
  const prices = useMemo(() => visitorPrices(local), [local?.currency, local?.rate]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...prices, settled };
}

// The quiz hands its prices to the offer cards, wherever a step or the result places one.
const VisitorMoney = createContext(null);
export const VisitorMoneyProvider = VisitorMoney.Provider;
export function useVisitorMoney() {
  const money = useContext(VisitorMoney);
  return useMemo(() => money ?? visitorPrices(null).money, [money]);
}
