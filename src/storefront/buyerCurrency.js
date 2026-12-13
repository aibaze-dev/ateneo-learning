import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { formatStripeAmount, stripeAmount, withCurrencyCode } from '../../shared/currencies.js';
import { storeLocale } from '../../shared/languages.js';
import { storefrontMoney } from '@/lib/storefront-money.js';
import { paysInOwnCurrency, storeAmount } from './confirmCheckout.js';

// A store prices in its own currency and Stripe shows a buyer elsewhere theirs (Adaptive
// Pricing). Once a payment form says which one, the pages around it write their prices in it too.
// The buyer's currency is `{ currency, rate }`: `rate` is how many of its minor units Stripe
// charges for one minor unit of the store's, read from the totals of the same session.

const known = value => Boolean(value) && /^[A-Z]{3}$/.test(value.currency) && Number.isFinite(value.rate) && value.rate > 0;

// The currency a Stripe session shows the buyer, or null while it shows the store's.
export function sessionCurrency(checkout, storeCurrency) {
  if (!checkout || !paysInOwnCurrency(checkout, storeCurrency)) return null;
  const base = storeAmount(checkout, storeCurrency), shown = checkout.total?.total?.minorUnitsAmount;
  const local = { currency: String(checkout.currency).toUpperCase(), rate: shown / base };
  return base > 0 && shown > 0 && known(local) ? local : null;
}

// The same, from an order the buyer already paid in their own currency (`presentment`).
export function paidCurrency(order) {
  if (!order?.presentment || !order.currency) return null;
  const local = { currency: String(order.presentment.currency).toUpperCase(), rate: order.presentment.amount / stripeAmount(order.total, order.currency) };
  return known(local) ? local : null;
}

// Writes an amount of the store in the buyer's currency; in the store's own without one.
// `money.minus(a, b)` writes the difference of two amounts as the buyer would work it out from
// the two on screen: each is rounded in their currency before subtracting.
// `money.named(amount)` is for the price a page asks for (a total, the price of an offer): in the
// buyer's currency it carries its code, since «$» alone would read as the dollars of the landing.
export function buyerMoney(local, storeCurrency, language) {
  const own = amount => storefrontMoney(amount, storeCurrency);
  if (!known(local)) return Object.assign(own, { minus: (high, low) => own(high - low), named: own });
  const locale = storeLocale(language);
  const convert = amount => Math.round(stripeAmount(amount, storeCurrency) * local.rate);
  const write = units => formatStripeAmount(units, local.currency, { locale });
  return Object.assign(amount => write(convert(amount)), {
    minus: (high, low) => write(convert(high) - convert(low)),
    named: amount => withCurrencyCode(write(convert(amount)), local.currency),
  });
}

export const buyerCurrencyKey = subdomain => `buyer_currency_${subdomain}`;

// What the last payment form of a store said, kept for the pages that come after it in the same
// tab. `undefined`: no form has said anything yet; `null`: the buyer pays in the store's currency.
export function createBuyerCurrencyStore({ getStorage }) {
  const memory = new Map();
  const listeners = new Set();
  const load = subdomain => {
    try {
      const raw = getStorage()?.getItem(buyerCurrencyKey(subdomain));
      if (raw == null) return undefined;
      const saved = JSON.parse(raw);
      if (saved === null) return null;
      return known(saved) ? { currency: saved.currency, rate: saved.rate } : undefined;
    } catch { return undefined; }
  };
  return {
    read(subdomain) {
      if (!memory.has(subdomain)) memory.set(subdomain, load(subdomain));
      return memory.get(subdomain);
    },
    write(subdomain, value) {
      const next = known(value) ? { currency: value.currency, rate: value.rate } : null;
      const previous = this.read(subdomain);
      if (previous !== undefined && previous?.currency === next?.currency && previous?.rate === next?.rate) return;
      memory.set(subdomain, next);
      try { getStorage()?.setItem(buyerCurrencyKey(subdomain), JSON.stringify(next)); } catch { /* blocked/quota: memory holds it for this visit */ }
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const store = createBuyerCurrencyStore({ getStorage: () => (typeof window === 'undefined' ? null : window.sessionStorage) });
const nothing = () => undefined;

// The prices of a page of the purchase, in the currency the buyer pays in.
// - `money(amount)` writes any amount of the store.
// - `totalLabel(amount)` writes what the payment form on screen charges: Stripe's own total
//   once the form of `sessionId` reported it, the converted amount until then. Like
//   `money.named`, it carries the code of the buyer's currency.
// - `onPrices` is what that form calls (CheckoutPayment, SessionPayment).
// `fallback` is the currency of an order already paid, for a page opened where no form ran.
// Previews of the panel pass `enabled: false` and always read the store's currency.
export function useBuyerPrices({ subdomain, currency, language, sessionId, enabled = true, fallback = null }) {
  const stored = useSyncExternalStore(store.subscribe, enabled ? () => store.read(subdomain) : nothing, nothing);
  const chosen = !enabled ? null : stored !== undefined ? stored : fallback;
  const local = useMemo(() => (known(chosen) ? { currency: chosen.currency, rate: chosen.rate } : null), [chosen?.currency, chosen?.rate]); // eslint-disable-line react-hooks/exhaustive-deps
  const [charged, setCharged] = useState(null);
  const money = useMemo(() => buyerMoney(local, currency, language), [local, currency, language]);
  const onPrices = useCallback(prices => {
    if (!enabled) return;
    store.write(subdomain, prices.local);
    setCharged(current => (current?.sessionId === prices.sessionId && current?.total === prices.total && current?.currency === prices.local?.currency
      ? current : prices.local ? { sessionId: prices.sessionId, total: prices.total, currency: prices.local.currency } : null));
  }, [subdomain, enabled]);
  const exact = local && charged && charged.sessionId === sessionId && charged.currency === local.currency ? charged : null;
  const totalLabel = amount => (exact ? withCurrencyCode(formatStripeAmount(exact.total, exact.currency, { locale: storeLocale(language) }), exact.currency) : money.named(amount));
  return { money, totalLabel, onPrices, local };
}
