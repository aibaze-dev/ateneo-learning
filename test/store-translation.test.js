// @vitest-environment happy-dom
import { act, createElement as h, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import Storefront from '../src/storefront/Storefront.jsx';

vi.mock('convex/react', () => ({ useQuery: () => undefined, useMutation: () => vi.fn() }));
vi.mock('../src/storefront/visitor-country.js', () => ({ startCountryLookup: vi.fn() }));
vi.mock('../src/storefront/Quiz.jsx', () => ({ default: () => null }));
vi.mock('../src/storefront/CheckoutPages.jsx', () => ({ ThankYou: () => null }));
vi.mock('../src/storefront/SupportPage.jsx', () => ({ default: () => null }));

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each(['', '/l/checkout'])('scopes translation rules to purchase routes with base "%s"', async base => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let navigate;
  function App() {
    navigate = useNavigate();
    return h(Routes, null,
      h(Route, { path: '/panel/*', element: h('main') }),
      h(Route, { path: base ? '/l/:subdomain/*' : '/*', element: h(Storefront, { subdomain: 'checkout', via: base ? 'path' : 'subdomain' }) }));
  }
  const html = document.documentElement;
  const check = disabled => {
    expect(html.getAttribute('translate')).toBe(disabled ? 'no' : null);
    expect(html.classList.contains('notranslate')).toBe(disabled);
    expect(document.head.querySelectorAll('meta[name="google"][content="notranslate"]')).toHaveLength(disabled ? 1 : 0);
  };
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(h(StrictMode, null, h(MemoryRouter, { initialEntries: [base + '/checkout'] }, h(App)))));
  check(true);
  for (const path of ['/', '/quiz', '/quiz/resultado', '/oferta/', '/post-purchase?session_id=preview', '/soporte', '/checkout']) {
    await act(async () => navigate(base + path));
    check(path !== '/' && path !== '/soporte');
  }
  await act(async () => navigate('/panel/checkout'));
  check(false);
});
