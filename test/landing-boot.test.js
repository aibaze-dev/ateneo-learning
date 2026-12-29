// @vitest-environment happy-dom
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUSTOM_CHECKOUT_MESSAGE, CUSTOM_SANDBOX, LANDING_ERROR_MESSAGE, customFrameDocument } from '../shared/custom-landing.js';
import { countryCurrency } from '../shared/country-currency.js';
import { localCurrency } from '../shared/local-prices.js';
import { CHECKOUT_FALLBACK_MS, createLandingBoot, frameInput } from '../src/storefront/landing-boot.js';
import { visitorPrices } from '../src/storefront/visitor-money.js';

const pixel = vi.hoisted(() => ({ trackPageView: vi.fn(), trackViewContent: vi.fn() }));
// What the live queries answer: the rates, and for the whole store its landing (`home`).
const visitor = vi.hoisted(() => ({ country: undefined, fx: undefined, home: undefined }));
vi.mock('@/lib/pixel.js', () => pixel);
vi.mock('convex/react', async original => ({
  ...await original(),
  useQuery: (query, args) => args === 'skip' ? undefined : ({ 'fx:rates': visitor.fx, 'storefront:getHome': visitor.home, 'storefront:getLanguage': 'es', 'storefront:getCheckout': null })[getFunctionName(query)],
  useMutation: () => async () => null, useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}));
vi.mock('../src/storefront/useViewTracking.js', () => ({ useViewTracking: vi.fn() }));
vi.mock('../src/storefront/visitor-country.js', async original => ({ ...await original(), useVisitorCountry: enabled => (enabled ? visitor.country : undefined), visitorCountry: async () => visitor.country ?? null, startCountryLookup: () => {} }));

const view = {
  subdomain: 'tienda', html: '<h1>Oferta</h1><a href="/checkout">Comprar por {{price}}</a>', landingBriefId: 'brief1',
  store: { id: 's1', name: 'Tienda', currency: 'USD', language: 'es', metaPixelIds: ['111'] },
  productName: 'Guía', price: 1700, compareAtPrice: 4900,
};
const fx = { base: 'USD', fetchedAt: Date.now(), rates: { EUR: .5 } };
const euros = visitorPrices(localCurrency(countryCurrency('ES'), fx)).money;
const frames = () => [...document.querySelectorAll('iframe')];
const settle = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); };
// What the page inside the frame tells its parent.
const say = (frame, data, source = frame.contentWindow) => window.dispatchEvent(new MessageEvent('message', { data, source }));

// A page as index.html leaves it: its requests in __earlyLanding, each answered by the test.
function page({ pathname = '/l/tienda', search = '', early = true } = {}) {
  const answers = {};
  const pending = name => new Promise(resolve => { answers[name] = resolve; });
  const assign = vi.fn();
  const win = {
    document, location: { pathname, search, assign },
    setTimeout: (...args) => setTimeout(...args), clearTimeout: id => clearTimeout(id),
    addEventListener: (...args) => window.addEventListener(...args), removeEventListener: (...args) => window.removeEventListener(...args),
    ...(early && { __earlyLanding: { subdomain: 'tienda', promise: pending('landing'), rates: { promise: pending('rates') } } }),
  };
  const boot = createLandingBoot({ win, askCountry: () => pending('country') });
  return { boot, win, answers, assign };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); vi.clearAllMocks(); Object.assign(visitor, { country: undefined, fx: undefined, home: undefined }); });

describe('the landing shown ahead of the app', () => {
  it('is the frame the app would build, with the visitor\'s prices, once its three answers are in', async () => {
    const { boot, answers } = page();
    boot.start();
    answers.landing(view);
    answers.rates({ value: fx });
    await settle();
    // The country decides the currency: nothing shows before it.
    expect(frames()).toHaveLength(0);
    answers.country('ES');
    await settle();
    const [frame] = frames();
    expect(frames()).toHaveLength(1);
    expect(frame.getAttribute('sandbox')).toBe(CUSTOM_SANDBOX);
    expect(frame.title).toBe('Guía');
    expect(frame.srcdoc).toBe(customFrameDocument({ ...frameInput(view), money: euros }));
    expect(frame.srcdoc).toContain('€');
    expect(frame.getAttribute('style')).toBe('display:block;width:100%;border:0;height:100dvh');
    expect(frame.parentElement.getAttribute('style')).toBe('position:fixed;inset:0');
    // Outside the app's root, so the app renders under it without touching it.
    expect(frame.parentElement.parentElement).toBe(document.body);
    boot.start();
    await settle();
    expect(frames()).toHaveLength(1);
  });

  it('reads the store\'s prices without rates, and after waiting long enough for the country', async () => {
    const none = page();
    none.boot.start();
    none.answers.landing(view);
    none.answers.rates({ value: null });
    await settle();
    // Nobody waits to learn where the visitor is.
    expect(frames()[0].srcdoc).toBe(customFrameDocument({ ...frameInput(view), money: visitorPrices(null).money }));
    document.body.replaceChildren();

    const slow = page();
    slow.boot.start();
    slow.answers.landing(view);
    slow.answers.rates({ value: fx });
    await settle();
    await vi.advanceTimersByTimeAsync(2999);
    expect(frames()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(frames()[0].srcdoc).toBe(customFrameDocument(frameInput(view)));
    // A country that answers later changes nothing: the prices were decided.
    slow.answers.country('ES');
    await settle();
    expect(frames()).toHaveLength(1);
    expect(frames()[0].srcdoc).not.toContain('€');
  });

  it('leaves the address to the app without a landing, without an answer about the rates, or away from a store', async () => {
    for (const [landing, rates] of [[undefined, { value: fx }], [view, undefined]]) {
      const { boot, answers } = page();
      boot.start();
      answers.landing(landing);
      answers.rates(rates);
      await settle();
      await vi.advanceTimersByTimeAsync(5000);
      expect(frames()).toHaveLength(0);
      expect(boot.claim(view)).toBeNull();
    }
    const elsewhere = page({ early: false });
    elsewhere.boot.start();
    await settle();
    expect(frames()).toHaveLength(0);
    expect(elsewhere.boot.claim(view)).toBeNull();
  });

  it('stands down when the app reaches the landing first: there is never a second frame', async () => {
    const { boot, answers } = page();
    boot.start();
    answers.landing(view);
    expect(boot.claim(view)).toBeNull();
    answers.rates({ value: null });
    await settle();
    await vi.advanceTimersByTimeAsync(5000);
    expect(frames()).toHaveLength(0);
  });

  it('is handed to the app with its prices and with what its page said so far, once', async () => {
    const { boot, answers, assign } = page();
    boot.start();
    answers.landing(view);
    answers.rates({ value: fx });
    await settle();
    answers.country('ES');
    await settle();
    const [frame] = frames();
    const error = n => ({ type: LANDING_ERROR_MESSAGE, kind: 'script', line: n, column: 1, message: 'boom' });
    for (let n = 1; n <= 7; n++) say(frame, error(n));
    say(frame, { type: CUSTOM_CHECKOUT_MESSAGE });
    say(frame, { type: CUSTOM_CHECKOUT_MESSAGE });
    // Only the landing's own frame is listened to.
    say(frame, { type: CUSTOM_CHECKOUT_MESSAGE }, window);
    say(frame, { type: 'something-else' });

    // The live query answers with the same landing in another object.
    const handle = boot.claim(structuredClone(view));
    expect(handle.frame).toBe(frame);
    expect(handle.prices.money(1000)).toBe(euros(1000));
    expect(handle.shows({ ...view, store: { ...view.store } })).toBe(true);
    expect(handle.adopt()).toEqual([1, 2, 3, 4, 5].map(error).concat({ type: CUSTOM_CHECKOUT_MESSAGE }));
    expect(handle.adopt()).toEqual([]);
    expect(boot.claim(view)).toBe(handle);
    // The app opens the checkout from here on: the script does not.
    say(frame, { type: CUSTOM_CHECKOUT_MESSAGE });
    await vi.advanceTimersByTimeAsync(CHECKOUT_FALLBACK_MS * 2);
    expect(assign).not.toHaveBeenCalled();
    expect(frames()).toHaveLength(1);
  });

  it('stays with the app\'s page and leaves with it, surviving a page that mounts twice', async () => {
    const { boot, answers } = page();
    boot.start();
    answers.landing(view);
    answers.rates({ value: null });
    await settle();
    const handle = boot.claim(view);
    handle.adopt();
    // An adopted frame is the app's: releasing what nobody claimed does not touch it.
    boot.release();
    expect(frames()).toHaveLength(1);
    // Development mounts a page, unmounts it and mounts it again.
    const leave = handle.hold();
    leave();
    handle.hold();
    await vi.advanceTimersByTimeAsync(10);
    expect(frames()).toHaveLength(1);
    handle.hold()();
    await vi.advanceTimersByTimeAsync(0);
    expect(frames()).toHaveLength(0);
    expect(boot.claim(view)).toBeNull();
  });

  it('is removed when the address shows something else or the landing changed', async () => {
    const other = page();
    other.boot.start();
    other.answers.landing(view);
    other.answers.rates({ value: null });
    await settle();
    expect(frames()).toHaveLength(1);
    other.boot.release();
    expect(frames()).toHaveLength(0);
    expect(other.boot.claim(view)).toBeNull();

    for (const change of [{ html: view.html + '<p>nuevo</p>' }, { price: 1900 }, { compareAtPrice: null }, { landingBriefId: 'brief2' }, { productName: 'Otra' }, { store: { ...view.store, language: 'pt' } }]) {
      const changed = page();
      changed.boot.start();
      changed.answers.landing(view);
      changed.answers.rates({ value: null });
      await settle();
      expect(frames()).toHaveLength(1);
      expect(changed.boot.claim({ ...view, ...change })).toBeNull();
      expect(frames()).toHaveLength(0);
    }
  });

  it('opens the checkout by itself, with the campaign parameters, when the app never comes', async () => {
    for (const [pathname, target] of [['/l/tienda', '/l/tienda/checkout?utm_source=meta&fbclid=abc'], ['/l/tienda/', '/l/tienda/checkout?utm_source=meta&fbclid=abc'], ['/', '/checkout?utm_source=meta&fbclid=abc']]) {
      const { boot, answers, assign } = page({ pathname, search: '?utm_source=meta&fbclid=abc' });
      boot.start();
      answers.landing(view);
      answers.rates({ value: null });
      await settle();
      await vi.advanceTimersByTimeAsync(60_000);
      // Without a click nothing navigates.
      expect(assign).not.toHaveBeenCalled();
      say(frames()[0], { type: CUSTOM_CHECKOUT_MESSAGE });
      await vi.advanceTimersByTimeAsync(CHECKOUT_FALLBACK_MS - 1);
      expect(assign).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(assign).toHaveBeenCalledTimes(1);
      expect(assign).toHaveBeenCalledWith(target);
      document.body.replaceChildren();
    }
  });
});

describe('the app taking the landing over', () => {
  // The page's one boot lives in its module: each test loads the app's side anew.
  async function app() {
    vi.resetModules();
    const { act, createElement: h } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { MemoryRouter, Route, Routes, useLocation } = await import('react-router-dom');
    const { default: CustomPage } = await import('../src/storefront/CustomLanding.jsx');
    const { default: Storefront } = await import('../src/storefront/Storefront.jsx');
    const { VisitorRatesProvider } = await import('../src/storefront/visitor-prices.js');
    const boot = await import('../src/storefront/landing-boot.js');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.body.appendChild(document.createElement('div'));
    host.id = 'root';
    const root = createRoot(host);
    const Checkout = () => h('p', { id: 'checkout' }, JSON.stringify(useLocation().state));
    const render = shown => act(async () => root.render(h(MemoryRouter, { initialEntries: ['/l/tienda'] }, h(VisitorRatesProvider, null, h(Routes, null,
      h(Route, { path: '/l/tienda', element: h(CustomPage, { view: shown, waiting: h('p', { id: 'waiting' }) }) }),
      h(Route, { path: '/l/tienda/checkout', element: h(Checkout) }))))));
    // The whole store at its address, as App.jsx mounts it.
    const renderStore = () => act(async () => root.render(h(MemoryRouter, { initialEntries: ['/l/tienda'] }, h(Routes, null,
      h(Route, { path: '/l/:subdomain/*', element: h(Storefront, { subdomain: 'tienda', via: 'path' }) })))));
    return { act, boot, render, renderStore, unmount: () => act(async () => root.unmount()) };
  }
  const early = (landing, rates) => { window.__earlyLanding = { subdomain: 'tienda', promise: Promise.resolve(landing), rates: { promise: Promise.resolve(rates) } }; };
  afterEach(() => { delete window.__earlyLanding; vi.unstubAllGlobals(); });

  it('keeps the one frame on screen, fires the pixel once and opens the checkout from a click made before it loaded', async () => {
    const { act, boot, render, unmount } = await app();
    visitor.country = 'ES';
    visitor.fx = fx;
    early(view, { value: fx });
    boot.startLandingBoot();
    await act(settle);
    const [frame] = frames();
    expect(frame.srcdoc).toContain('€');
    say(frame, { type: CUSTOM_CHECKOUT_MESSAGE });

    // The live query's landing: equal, in another object.
    await render(structuredClone(view));
    expect(pixel.trackPageView).toHaveBeenCalledTimes(1);
    expect(pixel.trackPageView).toHaveBeenCalledWith(['111'], 'landing');
    expect(pixel.trackViewContent).toHaveBeenCalledTimes(1);
    // The click waited for the app, which opened the checkout as the landing's own.
    expect(document.querySelector('#checkout').textContent).toBe(JSON.stringify({ origin: 'custom', landingBriefId: 'brief1' }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(frames()).toHaveLength(0);
    await unmount();
  });

  it('does not load the landing again, nor decide its prices again, while its page stays', async () => {
    const { act, boot, render, unmount } = await app();
    // The page was written without knowing the country; the app learns it later.
    visitor.fx = fx;
    early(view, { value: null });
    boot.startLandingBoot();
    await act(settle);
    const [frame] = frames();
    await render(view);
    visitor.country = 'ES';
    await render({ ...view });
    expect(frames()).toEqual([frame]);
    expect(frame.srcdoc).not.toContain('€');
    expect(document.querySelector('#waiting')).toBeNull();
    expect(pixel.trackViewContent).toHaveBeenCalledTimes(1);
    // A buy click after the app loaded opens the checkout at once.
    await act(async () => { say(frame, { type: CUSTOM_CHECKOUT_MESSAGE }); });
    expect(document.querySelector('#checkout')).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(frames()).toHaveLength(0);
    await unmount();
  });

  it('builds its own frame when it arrives first or the landing changed, and there is still only one', async () => {
    const first = await app();
    visitor.fx = null;
    let answer;
    window.__earlyLanding = { subdomain: 'tienda', promise: new Promise(resolve => { answer = resolve; }), rates: { promise: Promise.resolve({ value: null }) } };
    first.boot.startLandingBoot();
    await first.render(view);
    answer(view);
    await first.act(settle);
    expect(frames()).toHaveLength(1);
    const [own] = frames();
    expect(own.closest('#root')).not.toBeNull();
    // The app's frame and the script's are the same one: document, isolation and place on screen.
    expect(own.getAttribute('srcdoc')).toBe(customFrameDocument({ ...frameInput(view), money: visitorPrices(null).money, monitor: Boolean(import.meta.env.VITE_SENTRY_DSN) }));
    expect(own.getAttribute('sandbox')).toBe(CUSTOM_SANDBOX);
    expect(own.title).toBe('Guía');
    expect(own.parentElement.style.position).toBe('fixed');
    await first.unmount();
    document.body.replaceChildren();

    const changed = await app();
    early(view, { value: null });
    changed.boot.startLandingBoot();
    await changed.act(settle);
    const [shown] = frames();
    await changed.render({ ...view, html: view.html + '<p>nuevo</p>', landingBriefId: 'brief2' });
    expect(frames()).toHaveLength(1);
    expect(frames()[0]).not.toBe(shown);
    expect(frames()[0].srcdoc).toContain('<p>nuevo</p>');
    await changed.unmount();
  });

  it('removes a frame nobody takes over once the store turns out to show something else', async () => {
    const { act, boot, renderStore, unmount } = await app();
    early(view, { value: null });
    boot.startLandingBoot();
    await act(settle);
    expect(frames()).toHaveLength(1);
    // The live query answers that no custom landing is published any more.
    visitor.home = null;
    visitor.fx = null;
    await renderStore();
    expect(frames()).toHaveLength(0);
    await unmount();
  });
});
