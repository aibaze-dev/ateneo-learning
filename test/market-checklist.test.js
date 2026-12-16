import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { api, internal } from './api';
import { backend, openCheckout, openStore, product, signedIn } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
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

it('checks existing products even before a main product is added', async () => {
  const admin = await signedIn(backend(), email);
  const { offerId, ids } = await openStore(admin, {
    language: 'es', main: null, bonuses: [{ key: 'bonus', name: 'Bono' }],
    upsells: [{ key: 'extra', name: 'Plan', price: 900 }, { key: 'optional', name: 'Manual' }],
    post: { key: 'post', name: 'Curso', price: 1200 },
  });
  await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'plan-pt' });
  const [original, market] = await admin.query(api.offers.checklist, { id: offerId });
  expect(original.issues.map(issue => issue.kind)).toEqual(['main']);
  expect(market.issues.map(issue => [issue.kind, issue.productId])).toEqual([
    ['main', undefined], ['translation', ids.bonus], ['file', ids.bonus], ['file', ids.extra], ['file', ids.post],
  ]);
  const tasks = marketStatus(market, offerId);
  expect(tasks.required).toHaveLength(6); // Also needs an entry point.
  expect(tasks.pending.map(item => item.label)).toEqual(['Traducir extra «Plan»', 'Traducir producto de post-compra «Curso»']);
  expect(tasks.optional.map(item => item.label)).toEqual(['Poner precio a un extra · Manual']);
  expect(taskSummary(tasks)).toBe('8 pendientes');
});

it('tracks saved changes per market and shared checkout without interrupting the public checkout', async () => {
  const t = backend();
  const admin = await signedIn(t, email);
  const { offerId, storeId } = await openStore(admin, {
    language: 'es', languages: ['es', 'pt'], translated: true, subdomain: 'guia',
  });
  const tasks = async () => (await admin.query(api.offers.checklist, { id: offerId })).map(row => marketStatus(row, offerId));
  const home = async () => (await t.query(api.storefront.getCheckout, { subdomain: 'guia' }))?.home;
  const quiz = createQuizTemplate('Guía');
  const saveQuiz = value => admin.mutation(api.quizzes.save, { storeId, quiz: value });
  const saveCustom = title => admin.mutation(api.custom_landings.save, { storeId, html: `<a href="/checkout">${title}</a>` });
  await saveQuiz(quiz);
  await saveCustom('Comprar');
  expect(taskSummary((await tasks())[0])).toBe('1 pendiente');
  expect(await home()).toBeUndefined();
  await admin.mutation(api.quizzes.publish, { storeId });
  expect(await home()).toBe('quiz');
  expect(taskSummary((await tasks())[0])).toBe('En venta');
  await admin.mutation(api.custom_landings.publish, { storeId });
  const other = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'guia-pt' });
  await openCheckout(admin, other);
  await saveQuiz(createQuizTemplate('Guía nueva'));
  await saveCustom('Descargar');
  await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { purchaseStyle: { accentColor: '#332211' } } });
  const [source, translated] = await tasks();
  expect(await home()).toBe('custom');
  expect(taskSummary(source)).toBe('En venta · 3 tareas');
  expect(source.pending.map(item => item.to)).toEqual([
    `/panel/ofertas/${offerId}/checkout?mercado=${storeId}`,
    `/panel/tiendas/${storeId}/custom`, `/panel/tiendas/${storeId}/quiz`,
  ]);
  expect(taskSummary(translated)).toBe('En venta · 1 tarea');
  expect(translated.pending[0].to).toBe(`/panel/ofertas/${offerId}/checkout?mercado=${other}`);
  await saveQuiz(quiz);
  await saveCustom('Comprar');
  await admin.mutation(api.offer_checkout.publish, { offerId });
  expect((await tasks()).map(taskSummary)).toEqual(['En venta', 'En venta']);
  await saveQuiz(createQuizTemplate('Guía nueva'));
  await admin.mutation(api.quizzes.publish, { storeId });
  expect(taskSummary((await tasks())[0])).toBe('En venta');
});

it('groups offer texts into one task and counts a priced extra only in the market selling it', async () => {
  const t = backend();
  const admin = await signedIn(t, email);
  const { offerId, storeId, ids } = await openStore(admin, {
    language: 'es', languages: ['es', 'pt'], subdomain: 'guia',
    main: { key: 'main', name: 'Guía', price: 2500, type: 'app', appUrl: 'https://app.example.com', texts: { pt: { name: 'Guia', description: 'Um guia' } } },
    upsells: [{ key: 'extra', name: 'Plan', price: 900 }],
  });
  await openCheckout(admin, storeId);
  await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: {
    postPurchaseBenefits: { title: 'Lo que sumás', subtitle: 'Todo en un solo lugar', items: [] },
  } });
  await admin.mutation(api.offer_checkout.publish, { offerId });
  const id = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'guia-pt' });
  const tasks = async () => marketStatus((await admin.query(api.offers.checklist, { id: offerId }))[1], offerId);
  const waiting = await tasks();
  expect(taskSummary(waiting)).toBe('En venta · 2 tareas');
  expect(waiting.pending.map(item => item.label)).toEqual(['Traducir extra «Plan»', 'Traducir 2 textos de la oferta']);
  expect(await t.query(api.storefront.getCheckout, { subdomain: 'guia-pt' })).toMatchObject({ home: 'checkout', offer: { upsells: [] } });
  await admin.mutation(api.stores.setPrices, { id, prices: [{ productId: ids.main, price: 2500 }] });
  expect(taskSummary(await tasks())).toBe('En venta · 1 tarea');
  expect((await tasks()).optional).toHaveLength(1);
});
