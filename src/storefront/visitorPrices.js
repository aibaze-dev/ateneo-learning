import { createContext, createElement, useContext, useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { storefrontMoney } from '@/lib/storefront-money.js';
import { withCurrencyCode } from '../../shared/currencies.js';
import { countryCurrency } from '../../shared/country-currency.js';
import { localAmount, localCurrency, localOrder } from '../../shared/local-prices.js';
import { useVisitorCountry } from './visitorCountry.js';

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
export function visitorPrices(local, storeCurrency) {
  const base = String(storeCurrency ?? '').toUpperCase(), currency = local?.currency ?? base;
  const one = amount => localAmount(amount, local, storeCurrency);
  const listOf = amount => (Array.isArray(amount) ? amount : [amount]);
  const charge = amount => {
    const prices = listOf(amount);
    const order = local && localOrder(prices.map(price => ({ price })), local, storeCurrency);
    return order ? { total: order.total, currency } : { total: prices.reduce((total, price) => total + price, 0), currency: base };
  };
  const written = ({ total, currency: code }) => storefrontMoney(total, code);
  const money = Object.assign(amount => (Array.isArray(amount) ? written(charge(amount)) : storefrontMoney(one(amount), currency)), {
    minus: (high, low) => {
      const paid = charge(low);
      const from = listOf(high).reduce((total, price) => total + (paid.currency === currency ? one(price) : price), 0);
      return storefrontMoney(from - paid.total, paid.currency);
    },
    named: amount => { const order = charge(amount); return withCurrencyCode(written(order), order.currency); },
    currency,
  });
  return { money, totalLabel: money.named, charge, currency, local: local ?? null };
}

// The day's rates, asked once for the whole store (Storefront.jsx) and read by every page of it.
// Outside that provider there are none: the panel's previews, and a page rendered on its own,
// read the store's own currency.
const NO_RATES = null;
const Rates = createContext(NO_RATES);
export function VisitorRatesProvider({ children }) {
  return createElement(Rates.Provider, { value: useQuery(api.fx.rates, {}) }, children);
}

// The prices of a page of the store for this visitor.
// `currency` fixes the currency instead of asking for the country: an offer made after a purchase
// is in the currency of that purchase.
// `settled` turns true once the currency is known: a page that charges waits for it.
// `enabled: false`, a view that has not arrived and a render outside a browser read the store's
// own currency.
export function useVisitorPrices(view, { enabled = true, currency: fixed } = {}) {
  const storeCurrency = view?.store?.currency;
  const fx = useContext(Rates);
  const active = enabled && fx !== NO_RATES && typeof window !== 'undefined' && Boolean(storeCurrency);
  const country = useVisitorCountry(active && !fixed);
  const settled = !active || (fx !== undefined && (Boolean(fixed) || country !== undefined));
  const local = active && settled ? localCurrency(fixed ?? countryCurrency(country), fx, storeCurrency) : null;
  const prices = useMemo(() => visitorPrices(local, storeCurrency), [local?.currency, local?.rate, storeCurrency]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...prices, settled };
}

// The quiz hands its prices to the offer cards, wherever a step or the result places one.
const VisitorMoney = createContext(null);
export const VisitorMoneyProvider = VisitorMoney.Provider;
export function useVisitorMoney(view) {
  const money = useContext(VisitorMoney);
  return useMemo(() => money ?? visitorPrices(null, view?.store?.currency || 'USD').money, [money, view?.store?.currency]);
}
