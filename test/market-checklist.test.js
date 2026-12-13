import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { api, internal } from './api';
import { backend, openStore, product, signedIn } from './helpers';
import { MarketChecklist, MarketNavigation } from '../src/panel/offer/MarketChecklist.jsx';
import { marketStatus, taskSummary } from '../src/panel/offer/market-status.js';

const email = 'admin@example.com';
const render = (component, props) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(component, props)));
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', email);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('shows the next actions for a draft and clears them as the direct checkout becomes reachable', async () => {
  const admin = await signedIn(backend(), email);
  const { offerId, storeId } = await admin.mutation(api.offers.open, { name: 'Curso', language: 'es' });
  const tasks = async () => marketStatus((await admin.query(api.offers.checklist, { id: offerId }))[0], offerId);
  await admin.mutation(api.stores.setStatus, { id: storeId, status: 'draft' });
  const first = await tasks();
  expect(first.count).toBe(4);
  expect(first.selling).toBe(false);
  const html = render(MarketChecklist, { tasks: first });
  expect(html).toContain(`/panel/ofertas/${offerId}/productos/nuevo?rol=main`);
  expect(html).toContain(`/panel/tiendas/${storeId}/configuracion`);
  expect(html).toContain(`/panel/tiendas/${storeId}/landings`);
  expect(html).toContain(`/panel/tiendas/${storeId}#checkout-directo`);
  const productId = await admin.mutation(api.products.create, { offerId, ...product('Guía', 'guide', 'main', ['es']) });
  expect((await tasks()).required[0].to).toBe(`/panel/tiendas/${storeId}/precios`);
  await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId, price: 2500 }] });
  await admin.mutation(api.stores.setSubdomain, { id: storeId, subdomain: 'guia' });
  await admin.mutation(api.stores.setDirectCheckout, { id: storeId, enabled: true });
  expect((await tasks()).required.map(item => item.label)).toEqual(['Activar el mercado en borrador']);
  await admin.mutation(api.stores.setStatus, { id: storeId, status: 'active' });
  expect(taskSummary(await tasks())).toBe('En venta');
});

it('links the missing file to the right product tab and counts a blocking translation only once', async () => {
  const admin = await signedIn(backend(), email);
  const { offerId, storeId, ids } = await openStore(admin, { language: 'es', languages: ['es'], subdomain: 'guia' });
  await admin.mutation(api.stores.setDirectCheckout, { id: storeId, enabled: true });
  const id = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'guia-pt' });
  const [source, market] = await admin.query(api.offers.checklist, { id: offerId });
  expect(taskSummary(marketStatus(source, offerId))).toBe('En venta');
  const tasks = marketStatus(market, offerId);
  expect(tasks.required).toHaveLength(2);
  // What keeps a market from selling is said in the server's own words.
  expect(tasks.required.map(item => item.label)).toEqual(market.issues.map(issue => issue.message));
  expect(tasks.pending).toEqual([]);
  const links = render(MarketChecklist, { tasks });
  expect(links).toContain(`/panel/ofertas/${offerId}/productos/${ids.main}?idioma=pt`);
  expect(links).toContain(`/panel/ofertas/${offerId}/idiomas?idioma=pt`);
  const nav = { store: { _id: id, offerId, language: 'pt' }, pathname: '/panel/tiendas/other/precios' };
  expect(render(MarketNavigation, nav)).toContain('Cargando estado');
  const loaded = render(MarketNavigation, { ...nav, market });
  expect(loaded).toContain('Estado de Portugués, 2 pendientes');
  expect(loaded).toContain('aria-expanded="false"');
  expect(loaded).toContain(`/panel/tiendas/${id}/precios`);
});

it('keeps live markets live while translating a new bonus and lists optional prices separately', async () => {
  const t = backend();
  const admin = await signedIn(t, email);
  const { offerId, storeId } = await openStore(admin, {
    language: 'es', languages: ['es', 'pt'], translated: true, subdomain: 'guia',
    upsells: [{ key: 'extra', name: 'Plan' }], post: { key: 'post', name: 'Curso' },
  });
  await admin.mutation(api.stores.setDirectCheckout, { id: storeId, enabled: true });
  await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'guia-pt' });
  const tasks = async () => marketStatus((await admin.query(api.offers.checklist, { id: offerId }))[1], offerId);
  expect((await tasks()).selling).toBe(true);
  const productId = await admin.mutation(api.products.create, { offerId, ...product('Bono', 'bonus', 'bonus', ['es', 'pt']) });
  const waiting = await tasks();
  expect(waiting.selling).toBe(true);
  expect(waiting.optional).toHaveLength(2);
  expect(waiting.pending.map(item => item.label)).toEqual(['Traducir bono «Bono»']);
  expect(taskSummary(waiting)).toBe('En venta · 1 tarea');
  await t.mutation(internal.translations.applyProductWork, { offerId, language: 'pt', products: [{
    productId, source: { name: 'Bono', description: 'Descripción de Bono' }, name: 'Bônus', description: 'Descrição',
  }] });
  expect((await tasks()).count).toBe(0);
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
  expect((await tasks()).optional.map(item => item.label)).toEqual(['Poner precio a un extra · Plan']);
});
