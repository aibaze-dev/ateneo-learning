import { useEffect, useSyncExternalStore } from 'react';
import { browserStorage, safeStorage, storageKeys } from './storage.js';
import { takeEarlyCountry } from './early-landing.js';

// The country the visitor is in, asked once per tab to country.is (their IP to its ISO code).
// It is asked from the browser, not from the server: the service limits requests per IP, and
// from the server every visitor would count as the same one. It chooses the currency the visitor
// reads and pays in, and is kept on their order for the panel. When nobody can tell (a blocker,
// a timeout, an odd answer) it is «unknown»: the store's own prices, an order without a country.
const SOURCE = { url: 'https://api.country.is/', country: body => body?.country };
// Asked only when country.is fails, which it does behind some VPNs, or is slow to answer. Never
// first: its free limit (1,000 a day) is shared by all the visitors of the domain.
const FALLBACK = { url: 'https://ipwho.is/?fields=country_code', country: body => body?.country_code };
const FALLBACK_AFTER_MS = 1500;
const KEY = storageKeys.visitorCountry;
// How long an answer is waited for, from either: the custom landing holds its page that long at most.
export const COUNTRY_WAIT_MS = 3000;
// XX is how an IP of no known country is answered.
const valid = code => typeof code === 'string' && /^[A-Z]{2}$/.test(code) && code !== 'XX';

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
    // The country a service answers; rejects when it gives none.
    const from = async source => {
      const response = await request(source.url, { signal: controller.signal });
      const country = response.ok ? source.country(await response.json()) : null;
      if (!valid(country)) throw new Error('Unknown country');
      return country;
    };
    let slow;
    const late = new Promise((resolve, reject) => { slow = setTimeout(reject, FALLBACK_AFTER_MS); });
    try {
      const first = from(SOURCE);
      // A slow country.is is still listened to: whichever answers first is taken.
      return settle(await Promise.race([first, late]).catch(() => Promise.any([first, from(FALLBACK)])));
    } catch { return settle(null); }
    finally {
      clearTimeout(timer);
      clearTimeout(slow);
      controller.abort();
    }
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

// At a store's address index.html has already asked the first source, while the app was still
// downloading: that request is the one read. It keeps this lookup's timeout.
export function countryRequest(url, init) {
  const early = url === SOURCE.url ? takeEarlyCountry() : null;
  if (!early) return fetch(url, init);
  return new Promise((resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    early.then(resolve, reject);
  });
}

const lookup = createCountryLookup({ getStorage: browserStorage.session, request: countryRequest });
const nothing = () => undefined;

// Asks ahead of the page that needs it, so the answer is there when the landing arrives.
export const startCountryLookup = () => { if (typeof window !== 'undefined') lookup.start(); };

// The same lookup for what runs outside React: resolves to the country, or null when unknown.
export const visitorCountry = () => lookup.start();

// The country as the checkout sends it with a new order: nothing while it is not known.
export const countryArgs = () => { const country = lookup.read(); return country ? { country } : {}; };

export function useVisitorCountry(enabled = true) {
  const country = useSyncExternalStore(lookup.subscribe, enabled ? () => lookup.read() : nothing, nothing);
  useEffect(() => { if (enabled) lookup.start(); }, [enabled]);
  return country;
}
