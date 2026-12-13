import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { prerenderToNodeStream } from 'react-dom/static';
import { MemoryRouter, Route, Routes, useHref, useLocation } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api.js';
import Storefront from '../src/storefront/Storefront.jsx';
import { backPath, CHECKOUT_PATH, oldCustomRedirect } from '../src/storefront/store-paths.js';

vi.mock('convex/react', async original => ({ ...await original(), useQuery: vi.fn(), useMutation: vi.fn(), useConvexConnectionState: () => ({ isWebSocketConnected: true }) }));
// Where the visitor is, as country.is would have answered: undefined while it has not, null unknown.
const visitor = vi.hoisted(() => ({ country: null }));
vi.mock('../src/storefront/visitorCountry.js', () => ({ startCountryLookup: () => {}, useVisitorCountry: enabled => (enabled ? visitor.country : undefined) }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); visitor.country = null; });

// The same nesting as the app: App.jsx mounts the store at /l/:subdomain/* or, on its subdomain,
// at /*; Storefront.jsx under `*`; its LandingRoutes holds the index, checkout, oferta and custom.
// Each probe renders the href its page would navigate to, resolved by the router.
function Probe({ to }) { return h('a', { href: useHref(to) }); }
function OldCustom() { return h(Probe, { to: oldCustomRedirect(useLocation()) }); }
const landing = { home: 'landing' }, custom = { home: 'custom' }, quiz = { home: 'quiz' };
function resolve(path, { view = landing, origin } = {}) {
  const pages = h(Routes, null,
    h(Route, { index: true, element: h(Probe, { to: CHECKOUT_PATH }) }),
    h(Route, { path: 'checkout', element: h(Probe, { to: backPath(view, origin) }) }),
    h(Route, { path: 'oferta', element: h(Probe, { to: backPath(view, origin) }) }),
    h(Route, { path: 'custom', element: h(OldCustom) }));
  const storefront = h(Routes, null, h(Route, { path: '*', element: pages }));
  const app = h(Routes, null, path.startsWith('/l/') ? h(Route, { path: '/l/:subdomain/*', element: storefront }) : h(Route, { path: '/*', element: storefront }));
  return renderToStaticMarkup(h(MemoryRouter, { initialEntries: [path] }, app)).match(/href="([^"]*)"/)[1].replaceAll('&amp;', '&');
}

describe('one address for the store landing', () => {
  it('opens the checkout from the root and comes back to the root, under /l/<store> and on the subdomain', () => {
    for (const view of [landing, custom]) {
      expect(resolve('/l/mi-tienda', { view })).toBe('/l/mi-tienda/checkout');
      expect(resolve('/l/mi-tienda/', { view })).toBe('/l/mi-tienda/checkout');
      expect(resolve('/', { view })).toBe('/checkout');
      for (const origin of ['classic', 'custom', 'direct']) {
        expect(resolve('/l/mi-tienda/checkout', { view, origin })).toBe('/l/mi-tienda');
        expect(resolve('/checkout', { view, origin })).toBe('/');
        expect(resolve('/l/mi-tienda/oferta', { view, origin })).toBe('/l/mi-tienda');
      }
    }
  });

  it('keeps the way back to the quiz result for a quiz buyer, and to the quiz when it is the home', () => {
    expect(resolve('/l/mi-tienda/checkout', { view: custom, origin: 'quiz' })).toBe('/l/mi-tienda/quiz/resultado');
    expect(resolve('/checkout', { view: landing, origin: 'quiz' })).toBe('/quiz/resultado');
    expect(resolve('/l/mi-tienda/checkout', { view: quiz, origin: 'custom' })).toBe('/l/mi-tienda/quiz');
    expect(backPath({ home: 'checkout' }, 'custom')).toBeNull();
  });

  it('sends an old /custom link to the root with its campaign parameters and fragment', () => {
    expect(resolve('/l/mi-tienda/custom?utm_source=meta#precio')).toBe('/l/mi-tienda?utm_source=meta#precio');
    expect(resolve('/l/mi-tienda/custom/?utm_source=meta&utm_campaign=x')).toBe('/l/mi-tienda?utm_source=meta&utm_campaign=x');
    expect(resolve('/custom?utm_source=meta#precio')).toBe('/?utm_source=meta#precio');
    expect(resolve('/l/mi-tienda/custom')).toBe('/l/mi-tienda');
  });
});

describe('the storefront at the root', () => {
  const customView = { subdomain: 'mi-tienda', html: '<a href="/checkout">Comprar por {{price}}</a>', store: { id: 's', name: 'Tienda', currency: 'USD', language: 'es', metaPixelIds: [] }, productName: 'Guía', price: 1700, compareAtPrice: null };
  // `fx`: what fx.rates answers; null is «no rates today», LOADING that it has not answered yet.
  const LOADING = Symbol('loading');
  async function render(path, { home, checkout = null, fx = null }) {
    vi.stubGlobal('window', { location: { search: '' }, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('navigator', { language: 'es-AR', userAgent: 'test' });
    const results = new Map([[api.storefront.getHome, home], [api.storefront.getCheckout, checkout], [api.storefront.getLanguage, 'es'], [api.fx.rates, fx === LOADING ? undefined : fx]]);
    useQuery.mockImplementation((query, args) => args === 'skip' ? undefined : results.get(query));
    useMutation.mockImplementation(() => async () => null);
    const app = h(MemoryRouter, { initialEntries: [path] }, h(Routes, null,
      h(Route, { path: '/l/:subdomain/*', element: h(Storefront, { subdomain: 'mi-tienda', via: 'path' }) }),
      h(Route, { path: '/*', element: h(Storefront, { subdomain: 'mi-tienda', via: 'subdomain' }) })));
    // Waits for the lazy pages, as a browser does.
    const { prelude } = await prerenderToNodeStream(app);
    let html = '';
    for await (const chunk of prelude) html += chunk;
    return html;
  }

  it('shows the published custom landing at /l/<store> and on the subdomain, with no /custom in the address', async () => {
    for (const path of ['/l/mi-tienda', '/']) {
      const page = await render(path, { home: { kind: 'custom', view: customView }, checkout: { home: 'custom', store: customView.store } });
      expect(page).toContain('<iframe');
      expect(page).toContain('title="Guía"');
      // Nothing says where the visitor is: the store's own price, to the cent.
      expect(page).toContain('Comprar por $17.00');
    }
  });

  it('writes the custom landing in the currency of the visitor\'s country, at what the checkout charges, and waits to know it before loading the page', async () => {
    const pages = { home: { kind: 'custom', view: customView }, checkout: { home: 'custom', store: customView.store } };
    const fx = { base: 'USD', date: '2026-12-13', fetchedAt: Date.now(), rates: { MXN: 19.8847, EUR: 0.92472 } };
    // The frame is filled once: until the country and the rates are there, it is not loaded.
    // Meanwhile the store shows what it shows while any page loads.
    visitor.country = undefined;
    const waiting = await render('/', { ...pages, fx });
    expect(waiting).not.toContain('<iframe');
    expect(waiting).toContain('role="status"');
    visitor.country = 'MX';
    expect(await render('/', { ...pages, fx: LOADING })).not.toContain('<iframe');
    // 17 USD at 19.8847 are 338.04 pesos: 338, rounded down.
    expect(await render('/', { ...pages, fx })).toContain('Comprar por $338');
    // A country whose currency has no rate today, the store's own, and a code that is no country's.
    for (const country of ['AR', 'US', 'ZZ']) {
      visitor.country = country;
      expect(await render('/', { ...pages, fx }), country).toContain('Comprar por $17.00');
    }
  });

  it('renders nothing of its own at /custom: it only redirects to the root', async () => {
    const page = await render('/l/mi-tienda/custom?utm_source=meta#precio', { home: { kind: 'custom', view: customView }, checkout: { home: 'custom', store: customView.store } });
    expect(page).not.toContain('<iframe');
  });

  it('keeps the store unavailable, not a custom page, when nothing is published', async () => {
    const page = await render('/l/mi-tienda', { home: null, checkout: null });
    expect(page).not.toContain('<iframe');
    expect(page).toContain('Esta página no está disponible');
  });
});
