// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storageKeys } from '../src/storefront/storage.js';

const live = { value: undefined };
vi.mock('convex/react', () => ({ useQuery: () => live.value }));
const { takeEarlyCountry, useEarlyRates } = await import('../src/storefront/early-landing.js');
const { VisitorRatesProvider, useVisitorPrices } = await import('../src/storefront/visitor-prices.js');
const { countryRequest, createCountryLookup } = await import('../src/storefront/visitor-country.js');

// happy-dom replaces URL: the files are read by path.
const file = path => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), path), 'utf8');
const page = file('../index.html');
const script = /<script>([\s\S]*?)<\/script>/.exec(page)[1]
  .replaceAll('%VITE_CONVEX_URL%', 'https://store.convex.cloud')
  .replaceAll('%VITE_SITE_URL%', 'https://ateneo.test');
const COUNTRY_URL = 'https://api.country.is/';
const json = body => ({ ok: true, json: async () => body });

// Runs index.html's script as a visit to `pathname` would, with what each address answers.
function open(pathname, { answers = {}, saved = null, hostname = 'ateneo.test', blocked = false } = {}) {
  const win = {};
  const asked = [];
  const fetch = vi.fn((url, init) => {
    const path = init ? JSON.parse(init.body).path : url;
    asked.push(path);
    const answer = answers[path];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(json(answer));
  });
  const sessionStorage = { getItem: key => { if (blocked) throw new Error('denied'); return key === storageKeys.visitorCountry ? saved : null; } };
  new Function('window', 'location', 'fetch', 'sessionStorage', script)(win, { pathname, hostname }, fetch, sessionStorage);
  return { early: win.__earlyLanding, asked };
}

describe('what index.html asks before the app loads', () => {
  it('asks for the landing, the rates and the country at a store\'s address, and nowhere else', async () => {
    const landing = { html: '<a href="/checkout">Comprar</a>' };
    const rates = { base: 'USD', rates: { ARS: 1400 } };
    const { early, asked } = open('/l/Mi-Tienda', { answers: {
      'storefront:getHome': { status: 'success', value: landing },
      'fx:rates': { status: 'success', value: rates },
      [COUNTRY_URL]: { country: 'AR' },
    } });
    expect(asked).toEqual(['storefront:getHome', 'fx:rates', COUNTRY_URL]);
    expect(early.subdomain).toBe('mi-tienda');
    expect(await early.promise).toEqual(landing);
    expect(await early.rates.promise).toEqual({ value: rates });
    expect(early.rates.answer).toEqual({ value: rates });
    expect(await (await early.country).json()).toEqual({ country: 'AR' });

    expect(open('/', { hostname: 'tienda.ateneo.test' }).early.subdomain).toBe('tienda');
    for (const pathname of ['/', '/panel', '/l/tienda/checkout', '/l/tienda/quiz']) {
      const other = open(pathname);
      expect(other.asked).toEqual([]);
      expect(other.early).toBeUndefined();
    }
  });

  it('tells a store without rates from a request that failed', async () => {
    const none = open('/l/tienda', { answers: { 'fx:rates': { status: 'success', value: null } } });
    expect(await none.early.rates.promise).toEqual({ value: null });
    for (const answer of [new Error('offline'), { status: 'error', errorMessage: 'boom' }]) {
      const failed = open('/l/tienda', { answers: { 'fx:rates': answer, 'storefront:getHome': answer } });
      expect(await failed.early.rates.promise).toBeUndefined();
      expect(failed.early.rates.answer).toBeUndefined();
      expect(await failed.early.promise).toBeUndefined();
    }
  });

  it('does not ask the country a tab already knows, and asks it when storage is blocked', async () => {
    const known = open('/l/tienda', { saved: 'AR' });
    expect(known.asked).not.toContain(COUNTRY_URL);
    expect(known.early.country).toBeNull();
    expect(open('/l/tienda', { blocked: true }).asked).toContain(COUNTRY_URL);
    // A failed request must not surface as an unhandled rejection: the lookup reads it later.
    const failed = open('/l/tienda', { answers: { [COUNTRY_URL]: new Error('blocked') } });
    await expect(failed.early.country).rejects.toThrow('blocked');
  });

  it('asks the same address and storage key as the lookup that reads the answer', () => {
    const lookup = file('../src/storefront/visitor-country.js');
    expect(lookup).toContain(`url: '${COUNTRY_URL}'`);
    expect(script).toContain(`fetch('${COUNTRY_URL}')`);
    expect(script).toContain(`sessionStorage.getItem('${storageKeys.visitorCountry}')`);
  });
});

describe('the answers index.html leaves for the app', () => {
  let root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('div')));
    live.value = undefined;
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    delete window.__earlyLanding;
    vi.unstubAllGlobals();
  });

  it('hands the country request over once', () => {
    expect(takeEarlyCountry()).toBeNull();
    const request = Promise.resolve(json({ country: 'AR' }));
    window.__earlyLanding = { country: request };
    expect(takeEarlyCountry()).toBe(request);
    expect(takeEarlyCountry()).toBeNull();
  });

  it('reads the country from that request without asking again, and stops waiting for it on time', async () => {
    const fetch = vi.fn(async () => json({ country: 'CL' }));
    vi.stubGlobal('fetch', fetch);
    window.__earlyLanding = { country: Promise.resolve(json({ country: 'AR' })) };
    const lookup = createCountryLookup({ getStorage: () => null, request: countryRequest });
    expect(await lookup.start()).toBe('AR');
    expect(fetch).not.toHaveBeenCalled();
    // Only the first source was asked ahead; anything else is a request of its own.
    window.__earlyLanding = { country: Promise.resolve(json({ country: 'AR' })) };
    expect(await (await countryRequest('https://ipwho.is/')).json()).toEqual({ country: 'CL' });

    // An early request that never answers is dropped with the lookup's timeout.
    window.__earlyLanding = { country: new Promise(() => {}) };
    const controller = new AbortController();
    const hung = countryRequest('https://api.country.is/', { signal: controller.signal });
    controller.abort();
    await expect(hung).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('prices with the early rates until the live query answers, which then wins', async () => {
    const seen = [];
    const Rates = () => { seen.push(useEarlyRates()); return null; };
    let resolve;
    window.__earlyLanding = { rates: { answer: undefined, promise: new Promise(done => { resolve = done; }) } };
    await act(async () => root.render(createElement(Rates)));
    expect(seen.at(-1)).toBeUndefined();
    await act(async () => resolve({ value: null }));
    expect(seen.at(-1)).toBeNull();

    // Already answered when the app mounts: read in the first render.
    const fx = { base: 'USD', fetchedAt: Date.now(), rates: { EUR: .5 } };
    window.__earlyLanding = { rates: { answer: { value: fx }, promise: Promise.resolve({ value: fx }) } };
    const prices = [];
    const Price = () => { const { money, settled } = useVisitorPrices({ store: {} }, { currency: 'EUR' }); prices.push(settled && money(1000)); return null; };
    await act(async () => root.render(createElement(VisitorRatesProvider, null, createElement(Price))));
    expect(prices[0]).toMatch(/5/);
    expect(prices[0]).toBe(prices.at(-1));
    live.value = { ...fx, rates: { EUR: .9 } };
    await act(async () => root.render(createElement(VisitorRatesProvider, null, createElement(Price))));
    expect(prices.at(-1)).toMatch(/9/);
  });
});
