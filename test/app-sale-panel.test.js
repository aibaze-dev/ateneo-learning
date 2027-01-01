// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DropdownMenu } from 'radix-ui';
import { getFunctionName } from 'convex/server';
import { PanelContext } from '../src/panel/PanelContext.jsx';
import OfferFormPage from '../src/panel/offer/OfferFormPage.jsx';
import ProductFormPage from '../src/panel/products/ProductFormPage.jsx';
import OrdersPage from '../src/panel/sales/OrdersPage.jsx';
import RecentSales from '../src/panel/sales/RecentSales.jsx';
import { RiskNotices } from '../src/panel/sales/RiskNotices.jsx';
import { OFFER_SECTIONS, newProductPath, offerSectionPath, productPath, productsPath } from '../src/lib/panel-routes.js';

// What the panel reads, as the server answers it. `offer` is offers.get.
const data = vi.hoisted(() => ({ offer: null, products: [], orders: [] }));
vi.mock('convex/react', () => ({
  useAction: () => vi.fn(), useMutation: () => vi.fn(), useConvex: () => ({}),
  useQuery: (ref, args) => (args === 'skip' ? undefined : ({
    'offers:get': data.offer, 'products:list': data.products, 'stores:list': [],
    'orders:list': data.orders, 'orders:recentSales': data.orders,
  })[getFunctionName(ref)]),
}));

const OFFER = { _id: 'o42', name: 'Curso', sourceLanguage: 'es', tracking: { metaPixelIds: [] }, postPurchase: { enabled: false } };
const product = extra => ({ _id: 'p-main', offerId: OFFER._id, role: 'main', type: 'app', appUrl: 'https://fitness.example.com', name: 'Fitness', description: '', coverUrl: '', ...extra });

let root, copy;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  Object.assign(data, { offer: { ...OFFER }, products: [product()], orders: [] });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (element, path = '/') => act(async () => root.render(createElement(PanelContext.Provider, { value: { offer: { ...OFFER, stores: [] }, store: { _id: 's1', name: 'Mercado' } } },
  createElement(MemoryRouter, { initialEntries: [path] }, element))));
const page = () => document.body.textContent;
const buttonIn = (node, label) => [...node.querySelectorAll('button')].find(button => button.textContent.includes(label));
// A value with its copy button (CopyField), found by its label.
const field = label => [...document.querySelectorAll('[role=group]')].find(node => document.getElementById(node.getAttribute('aria-labelledby'))?.textContent === label);
const click = node => act(async () => node.click());

describe('«Venta desde la app» in the settings of an offer', () => {
  const open = () => render(createElement(Routes, null,
    createElement(Route, { path: offerSectionPath(':offerId', OFFER_SECTIONS.settings), element: createElement(OfferFormPage, { section: 'settings' }) })),
  offerSectionPath(OFFER._id, OFFER_SECTIONS.settings));
  const card = () => [...document.querySelectorAll('[data-slot=card]')].find(node => node.querySelector('[data-slot=card-title]').textContent === 'Venta desde la app');

  it('says what the app sells and which key it uses, with nothing to generate', async () => {
    await open();
    expect(card().textContent).toContain('los extras con precio y el producto de post-compra');
    expect(card().textContent).toContain('La app se autentica con la clave del deployment (ORDER_LOOKUP_API_KEY), la misma para todas las ofertas. Va solo en el backend de la app');
    expect(card().textContent).not.toContain('no se puede vender desde la app');
    // Only the ids have a button.
    expect([...card().querySelectorAll('button')].map(button => button.textContent)).toEqual(['Copiar ID de la oferta', 'Copiar ID de su producto principal']);
  });

  it('gives the id of the offer and of its main product, each with its copy button', async () => {
    await open();
    expect(card().contains(field('ID de la oferta'))).toBe(true);
    expect(field('ID de la oferta').querySelector('code').textContent).toBe(OFFER._id);
    expect(field('ID del producto principal').querySelector('code').textContent).toBe('p-main');
    await click(buttonIn(field('ID de la oferta'), 'Copiar ID de la oferta'));
    expect(copy).toHaveBeenLastCalledWith(OFFER._id);
    await click(buttonIn(field('ID del producto principal'), 'Copiar ID de su producto principal'));
    expect(copy).toHaveBeenLastCalledWith('p-main');
    expect([...card().querySelectorAll('a')].find(link => link.textContent === 'Productos de la oferta').getAttribute('href')).toBe(productsPath(OFFER._id));
  });

  it.each([
    ['no main product', [], 'Esta oferta todavía no tiene producto principal.', 'Agregar el producto principal', newProductPath(OFFER._id, 'main')],
    ['a main product that is an e-book', [product({ type: 'e-book', appUrl: undefined })], 'El producto principal de esta oferta no es una app con su link.', 'Editar el producto principal', productPath(OFFER._id, 'p-main')],
    ['a main app without its link', [product({ appUrl: undefined })], 'El producto principal de esta oferta no es una app con su link.', 'Editar el producto principal', productPath(OFFER._id, 'p-main')],
    ['an app that is only an extra', [product({ _id: 'p-extra', role: 'upsell' })], 'Esta oferta todavía no tiene producto principal.', 'Agregar el producto principal', newProductPath(OFFER._id, 'main')],
  ])('says that an offer with %s cannot sell from the app', async (_, products, reason, action, href) => {
    data.products = products;
    await open();
    expect(card().textContent).toContain(`${reason} Sin un producto principal de tipo app, con su link, no se puede vender desde la app`);
    expect([...card().querySelectorAll('a')].find(link => link.textContent === action).getAttribute('href')).toBe(href);
    expect(card().textContent.includes('Aparece acá cuando la oferta tenga su producto principal.')).toBe(!products.some(item => item.role === 'main'));
    // The id of the offer is still there: the order of the setup is the seller's.
    expect(card().textContent).toContain(OFFER._id);
  });

  it('shows the page loading until the offer and its products arrive', async () => {
    data.products = undefined;
    await open();
    expect(document.querySelector('[role=status][aria-label="Cargando oferta"]')).not.toBeNull();
    expect(card()).toBeUndefined();
  });
});

describe('the id of a product in its form', () => {
  const route = createElement(Routes, null,
    createElement(Route, { path: newProductPath(':offerId'), element: createElement(ProductFormPage) }),
    createElement(Route, { path: productPath(':offerId', ':productId'), element: createElement(ProductFormPage) }));

  it('is shown with its copy button once the product is saved', async () => {
    data.products = [product(), product({ _id: 'p-section', role: 'upsell', appUrl: 'https://fitness.example.com/calculadora', name: 'Calculadora' })];
    await render(route, productPath(OFFER._id, 'p-section'));
    expect(field('ID del producto').querySelector('code').textContent).toBe('p-section');
    await click(buttonIn(field('ID del producto'), 'Copiar ID de este producto'));
    expect(copy).toHaveBeenCalledExactlyOnceWith('p-section');
    // The help of the app's link follows the model of today: the app asks what the buyer owns.
    expect(page()).toContain('le pregunta a Ateneo qué productos tiene el comprador');
    expect(page()).toContain('Cada sección premium de la app es otro producto de tipo app, con su propio link.');
    expect(page()).not.toContain('paid-exists');
  });

  it('is not shown for a product that does not exist yet', async () => {
    await render(route, newProductPath(OFFER._id, 'upsell'));
    expect(page()).toContain('Lugar en la oferta');
    expect(field('ID del producto')).toBeUndefined();
  });
});

describe('a purchase made from the app in the lists of sales', () => {
  // One paid order as convex/orders.ts lists it. A purchase from the app is a child order too.
  const order = extra => ({
    _id: 'o1', storeId: 's1', storeName: 'Mercado', language: 'es', createdAt: 0, paidAt: 0, buyer: { email: 'dev+app-sale-panel@aibaze.agency', name: 'Ana' },
    status: 'paid', currency: 'USD', total: 900, amount: 900, usd: 900, items: [{ name: 'Calculadora', role: 'upsell', price: 900 }], deliveries: [], ...extra,
  });
  const CASES = [
    ['a purchase from the app', { isPostPurchase: true, postPurchase: true, fromApp: true }],
    ['a post-purchase order', { isPostPurchase: true, postPurchase: true }],
    ['a first purchase', { isPostPurchase: false, postPurchase: false }],
  ];
  // The text each list shows for each of them; none for a first purchase.
  const shows = (labels, fields) => labels[fields.fromApp ? 0 : fields.isPostPurchase ? 1 : 2];
  const expectOnly = (text, labels, fields) => {
    const shown = shows(labels, fields);
    for (const label of labels.filter(Boolean)) expect(text.includes(label)).toBe(label === shown);
  };

  it.each(CASES)('«Cobros y entregas» names %s', async (_, fields) => {
    data.orders = [order(fields)];
    await render(createElement(OrdersPage));
    expectOnly(page(), ['Desde la app', 'Oferta post-compra', ''], fields);
    if (!fields.fromApp && fields.isPostPurchase) expect(document.body.innerHTML).toContain('<span class="block text-xs text-muted-foreground">Oferta post-compra</span>');
  });

  it.each([true, false])('«Cobros y entregas» explains a duplicate in review (from the app: %s)', async fromApp => {
    data.orders = [order({ isPostPurchase: true, ...(fromApp ? { fromApp } : {}), status: 'needs_review', reviewReason: 'duplicate', charged: { amount: 900, currency: 'USD' }, stripePaymentIntentId: 'pi_1' })];
    await render(createElement(OrdersPage, { orderId: 'o1' }));
    expect(page().includes('por una oferta post-compra que ya estaba pagada. Revisá el pago pi_1')).toBe(!fromApp);
    expect(page().includes('por un producto que este comprador ya tenía o ya había pagado. Revisá el pago pi_1')).toBe(fromApp);
  });

  it.each(CASES)('«Últimas ventas» names %s, in the global list and in the one of an offer', async (_, fields) => {
    data.orders = [order(fields)];
    await render(createElement(RecentSales));
    expectOnly(page(), ['Desde la app', 'Postcompra', ''], fields);
    const { isPostPurchase, ...sale } = order(fields);
    await render(createElement(RecentSales, { recent: [sale] }));
    expectOnly(page(), ['Desde la app', 'Postcompra', ''], fields);
  });

  it.each(CASES)('the notices of Stripe name %s', async (_, fields) => {
    const item = {
      _id: 'c1', status: 'new', outcome: 'Stripe avisó de un riesgo.', updatedAt: 0, objectId: 'du_1', orderId: 'order-12345678', storeId: 's1',
      ...(fields.isPostPurchase ? { parentOrderId: 'parent-87654321' } : {}), fromApp: fields.fromApp,
    };
    await render(createElement(DropdownMenu.Root, { open: true, modal: false }, createElement(DropdownMenu.Trigger),
      createElement(DropdownMenu.Content, null, createElement(RiskNotices, { data: { usage: { used: 0, limit: 3, completed: 0 }, items: [item] } }))));
    expectOnly(page(), ['Ver pedido · Desde la app · …12345678', 'Ver poscompra · …12345678', 'Ver pedido · …12345678'], fields);
    // The first purchase it hangs from stays one click away.
    expect(page().includes('Ver pedido principal · …87654321')).toBe(Boolean(fields.isPostPurchase));
  });
});
