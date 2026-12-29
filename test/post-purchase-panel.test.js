// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PanelContext } from '../src/panel/PanelContext.jsx';
import OfferFormPage from '../src/panel/offer/OfferFormPage.jsx';
import OfferCheckoutPage from '../src/panel/checkout/OfferCheckoutPage.jsx';
import { OFFER_SECTIONS, offerSectionPath } from '../src/lib/panel-routes.js';

const offer = { _id: 'o42', name: 'Curso', stores: [], sourceLanguage: 'es', tracking: { metaPixelIds: [] }, postPurchase: { enabled: false } };
const write = vi.fn();
let root, products;
vi.mock('convex/react', () => ({
  useAction: () => write, useMutation: () => write, useConvex: () => ({}),
  useQuery: ref => ({
    'offers:get': offer, 'products:list': products,
    'offer_checkout:get': { sourceLanguage: 'es', draft: {}, published: null },
  })[getFunctionName(ref)],
}));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  write.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const open = path => act(async () => root.render(createElement(PanelContext.Provider, { value: { offer } },
  createElement(MemoryRouter, { key: path, initialEntries: [path] }, createElement(Routes, null,
    createElement(Route, { path: offerSectionPath(':offerId', OFFER_SECTIONS.postPurchase), element: createElement(OfferFormPage, { section: 'post' }) }),
    createElement(Route, { path: offerSectionPath(':offerId', OFFER_SECTIONS.checkout), element: createElement(OfferCheckoutPage) }))))));

it.each([true, false])('opens the same offer at Benefits without saving or publishing (product present: %s)', async present => {
  products = present ? [{ _id: 'p1', name: 'Guía', role: 'post_purchase' }] : [];
  await open(offerSectionPath(offer._id, OFFER_SECTIONS.postPurchase));
  if (present) await act(async () => document.querySelector('input[type=checkbox]').click());
  const link = [...document.links].find(item => item.textContent.includes('Configurar detalles post compra'));
  expect(link.target).toBe('_blank');
  expect(link.getAttribute('href')).toBe('/panel/ofertas/o42/checkout#postPurchaseBenefits');
  await open(link.getAttribute('href'));
  await act(async () => new Promise(resolve => requestAnimationFrame(resolve)));
  expect(document.querySelector('[role=tab][aria-selected=true]').textContent).toBe('Post-compra');
  expect(document.getElementById('postPurchaseBenefits').open).toBe(true);
  expect(write).not.toHaveBeenCalled();
});
