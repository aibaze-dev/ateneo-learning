import { createContext, createElement, useContext, useMemo } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { visitorLocal, visitorPrices } from './visitor-money.js';
import { useVisitorCountry } from './visitor-country.js';
import { useEarlyRates } from './early-landing.js';

// A page's prices for its visitor, as React reads them. The rule itself (what a price reads
// and what the checkout charges for it) is visitor-money.js.
export { visitorPrices };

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
  const active = enabled && typeof window !== 'undefined' && Boolean(view?.store);
  const country = useVisitorCountry(active && fx !== NO_RATES && !fixed);
  const { settled, local } = visitorLocal({ rates: fx, country, fixed, active });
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
