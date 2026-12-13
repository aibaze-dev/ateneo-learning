import { useEffect, useSyncExternalStore } from 'react';
import { browserStorage, safeStorage, storageKeys } from './storage.js';

// The country the visitor is in, asked once per tab to country.is (their IP to its ISO code).
// It is asked from the browser, not from the server: the service limits requests per IP, and
// from the server every visitor would count as the same one. It only chooses the currency a
// landing estimates its prices in, so anything unexpected (a blocker, a timeout, an odd answer)
// is «unknown»: the landing then shows the store's own prices.
const SOURCE = 'https://api.country.is/';
const KEY = storageKeys.visitorCountry;
// How long the answer is waited for: the custom landing holds its page that long at most.
export const COUNTRY_WAIT_MS = 3000;
const valid = code => typeof code === 'string' && /^[A-Z]{2}$/.test(code);

// `read()`: undefined while nobody has answered, null when the country is unknown, else its code.
export function createCountryLookup({ getStorage, request, timeoutMs = COUNTRY_WAIT_MS }) {
  const storage = safeStorage(getStorage);
  const listeners = new Set();
  let value, pending = null;
  const saved = () => { const code = storage.get(KEY); return valid(code) ? code : undefined; };
  const settle = country => {
    value = country;
    // Blocked or full storage: `value` holds it for this visit.
    if (country) storage.set(KEY, country);
    for (const listener of listeners) listener();
    return country;
  };
  const ask = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await request(SOURCE, { signal: controller.signal });
      const body = response.ok ? await response.json() : null;
      return settle(valid(body?.country) ? body.country : null);
    } catch { return settle(null); }
    finally { clearTimeout(timer); }
  };
  return {
    read() {
      if (value === undefined) value = saved();
      return value;
    },
    start() {
      if (this.read() !== undefined) return Promise.resolve(value);
      return pending ||= ask();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const lookup = createCountryLookup({ getStorage: browserStorage.session, request: (url, init) => fetch(url, init) });
const nothing = () => undefined;

// Asks ahead of the page that needs it, so the answer is there when the landing arrives.
export const startCountryLookup = () => { if (typeof window !== 'undefined') lookup.start(); };

export function useVisitorCountry(enabled = true) {
  const country = useSyncExternalStore(lookup.subscribe, enabled ? () => lookup.read() : nothing, nothing);
  useEffect(() => { if (enabled) lookup.start(); }, [enabled]);
  return country;
}
