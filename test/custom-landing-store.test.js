import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, content, mockStripe, WEBHOOK_SECRET } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';

vi.mock('../convex/lib/analytics_ip', async original => ({ ...await original(), requestIp: vi.fn(async () => '192.0.2.1') }));
const ADMIN = 'owner@example.com';
const BIBLIA = readFileSync(new URL('../shared/custom-landing-reference.html', import.meta.url), 'utf8');
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only'); vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function fixture(main = {}) {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids, prices } = await openStore(admin, { translated: true, name: 'Tienda', language: 'es', languages: ['es', 'pt'], subdomain: 'guide', main: { key: 'main', name: 'Guía', price: 1700, ...main } });
  return { t, admin, offerId, storeId, prices, mainProductId: ids.main };
}
// A second store of the same offer, in another language.
const openPortuguese = f => f.admin.mutation(api.stores.create, { offerId: f.offerId, language: 'pt', status: 'active', subdomain: 'guide-pt', prices: f.prices });
const saveCustom = (f, html = BIBLIA) => f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, html });
const publishCustom = f => f.admin.mutation(api.custom_landings.publish, { storeId: f.storeId });
const publishQuiz = async f => {
  await f.admin.mutation(api.quizzes.save, { storeId: f.storeId, quiz: createQuizTemplate('Guía') });
  await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
};
const unpublish = (f, kind) => f.admin.mutation(api.landings.unpublish, { storeId: f.storeId, kind });
// The custom landing the store's address shows: its view, or null.
const customHome = (f, subdomain = 'guide') => f.t.query(api.storefront.getHome, { subdomain });
const customHtml = async (f, subdomain = 'guide') => (await customHome(f, subdomain))?.html ?? null;
const home = async (f, subdomain = 'guide') => (await f.t.query(api.storefront.getCheckout, { subdomain }))?.home ?? null;
const live = async f => ({
  custom: Boolean(await customHome(f)),
  quiz: Boolean(await f.t.query(api.quizzes.publicConfig, { subdomain: 'guide' })),
});
const buy = (f, origin) => f.t.action(api.checkout.start, { subdomain: 'guide', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', ...(origin ? { origin } : {}) });

describe('the custom landing', () => {
  it('saves only a valid HTML and publishes it with the store prices of today', async () => {
    const f = await fixture({ reference: 4700 });
    await expect(saveCustom(f, '<div>{{originalPrice}}<a href="/checkout">x</a></div>')).rejects.toThrow('{{originalPrice}}');
    await expect(saveCustom(f, '<div>{{price}}</div>')).rejects.toThrow('/checkout');
    await saveCustom(f);
    expect(await customHome(f)).toBeNull();
    await publishCustom(f);
    expect(await customHome(f)).toMatchObject({ html: BIBLIA, price: 1700, compareAtPrice: 4700, productName: 'Guía', store: { currency: 'USD', language: 'es' } });
    // A new price shows without publishing again; a draft does not.
    await f.admin.mutation(api.stores.setPrices, { id: f.storeId, prices: [{ productId: f.mainProductId, price: 2500, reference: 4700 }] });
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    expect(await customHome(f)).toMatchObject({ html: BIBLIA, price: 2500 });
    // Without a regular price above the price there is no compare-at price to show (setPrices rejects such a table).
    await f.t.run(ctx => ctx.db.patch(f.storeId, { prices: [{ productId: f.mainProductId, price: 5000, reference: 4700 }] }));
    expect((await customHome(f)).compareAtPrice).toBeNull();
    const editor = await f.admin.query(api.custom_landings.get, { storeId: f.storeId });
    expect(editor).toMatchObject({ subdomain: 'guide', productName: 'Guía', price: 5000, compareAtPrice: null, html: '<a href="/checkout">{{price}}</a>', live: true, pending: true, language: 'es' });
    // The list of landings carries no HTML, and publishing leaves a single document behind.
    expect(JSON.stringify(await f.admin.query(api.landings.list, { storeId: f.storeId }))).not.toContain('{{price}}');
    await publishCustom(f);
    expect(await f.admin.query(api.custom_landings.get, { storeId: f.storeId })).toMatchObject({ live: true, pending: false });
    expect(await f.t.run(ctx => ctx.db.query('customLandingHtml').collect())).toHaveLength(1);
    // Pasting again what is live leaves nothing to publish; an answer in a code fence is saved clean.
    await saveCustom(f, BIBLIA);
    await saveCustom(f, '```html\n<a href="/checkout">{{price}}</a>\n```');
    expect(await f.admin.query(api.custom_landings.get, { storeId: f.storeId })).toMatchObject({ html: '<a href="/checkout">{{price}}</a>', pending: false });
    expect(await f.t.run(ctx => ctx.db.query('customLandingHtml').collect())).toHaveLength(1);
    // Unpublishing keeps the draft.
    await saveCustom(f, BIBLIA);
    await unpublish(f, 'custom');
    expect(await f.admin.query(api.custom_landings.get, { storeId: f.storeId })).toMatchObject({ html: BIBLIA, live: false, pending: false });
    expect(await f.t.run(ctx => ctx.db.query('customLandingHtml').collect())).toHaveLength(1);
  });

  it('is only for admins', async () => {
    const f = await fixture();
    const visitor = await signedIn(f.t, 'visitor@example.com');
    await expect(visitor.mutation(api.custom_landings.save, { storeId: f.storeId, html: BIBLIA })).rejects.toThrow();
    await expect(visitor.query(api.custom_landings.get, { storeId: f.storeId })).rejects.toThrow();
  });

  it('holds the store address ahead of the quiz and the checkout: home goes custom → quiz → checkout, the quiz publishes on its own', async () => {
    const f = await fixture();
    await openCheckout(f.admin, f.storeId);
    expect(await home(f)).toBe('checkout');
    await publishQuiz(f);
    expect(await home(f)).toBe('quiz');
    await saveCustom(f);
    // A draft takes nothing.
    expect(await home(f)).toBe('quiz');
    await publishCustom(f);
    expect(await home(f)).toBe('custom');
    // The quiz is never touched: it stays published behind the custom landing.
    expect(await live(f)).toEqual({ custom: true, quiz: true });
    expect((await f.admin.query(api.landings.list, { storeId: f.storeId })).map(row => row.kind).sort()).toEqual(['custom', 'quiz']);
    await unpublish(f, 'quiz');
    expect(await home(f)).toBe('custom');
    expect(await live(f)).toEqual({ custom: true, quiz: false });
    await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
    await unpublish(f, 'custom');
    expect(await home(f)).toBe('quiz');
    expect(await live(f)).toEqual({ custom: false, quiz: true });
    await unpublish(f, 'quiz');
    expect(await home(f)).toBe('checkout');
    // Each editor keeps reading its own row.
    expect((await f.admin.query(api.landings.getForStore, { storeId: f.storeId, kind: 'custom' })).kind).toBe('custom');
    expect((await f.admin.query(api.landings.getForStore, { storeId: f.storeId, kind: 'quiz' })).kind).toBe('quiz');
  });

  it('opens the checkout of its store once it is published', async () => {
    const f = await fixture();
    await saveCustom(f);
    expect(await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).toBeNull();
    await publishCustom(f);
    expect(await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).toMatchObject({ home: 'custom', offer: { main: { price: 1700 } } });
  });

  it('counts as published in the store list and never takes the orders of the checkout on its own', async () => {
    const f = await fixture();
    await saveCustom(f);
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(false);
    // The checkout on its own has no row: its orders name no landing, with a custom draft saved or not.
    await openCheckout(f.admin, f.storeId);
    expect(await home(f)).toBe('checkout');
    mockStripe();
    await buy(f);
    const [order] = await f.t.run(ctx => ctx.db.query('orders').collect());
    expect(order.origin).toBe('direct');
    expect(order.landingId).toBeUndefined();
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: false });
    expect(await home(f)).toBeNull();
    await publishCustom(f);
    expect((await f.admin.query(api.stores.list, {}))[0]).toMatchObject({ published: true, subdomain: 'guide' });
    // Back to a draft, the store has nothing to show.
    await unpublish(f, 'custom');
    expect(await home(f)).toBeNull();
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(false);
  });

  it('sells with origin custom, and keeps selling to a buyer who came from it after it is taken down', async () => {
    const f = await fixture();
    mockStripe();
    await saveCustom(f);
    // A draft sells nothing: the store shows nothing yet.
    await expect(buy(f, 'custom')).rejects.toThrow();
    await publishCustom(f);
    await buy(f, 'custom');
    const orders = () => f.t.run(ctx => ctx.db.query('orders').collect());
    expect(await orders()).toHaveLength(1);
    expect((await orders())[0]).toMatchObject({ origin: 'custom', total: 1700 });
    // Taken down with nothing else to show, the store stops selling.
    await unpublish(f, 'custom');
    await expect(buy(f, 'custom')).rejects.toThrow('Esta oferta no está disponible.');
    // While the store sells some other way, a buyer who had the checkout open from the landing
    // still pays: the order says where they came from.
    await openCheckout(f.admin, f.storeId);
    await buy(f, 'custom');
    expect((await orders()).map(order => order.origin)).toEqual(['custom', 'custom']);
  });

  it('counts its visits as custom', async () => {
    const f = await fixture();
    const view = { subdomain: 'guide', page: 'landing', origin: 'custom', eventId: crypto.randomUUID() };
    expect(await f.t.mutation(api.analytics.recordView, view)).toBeNull();
    await saveCustom(f);
    await publishCustom(f);
    expect(await f.t.mutation(api.analytics.recordView, { ...view, eventId: crypto.randomUUID() })).toMatchObject({ status: 'recorded' });
    const views = await f.t.run(ctx => ctx.db.query('pageViews').collect());
    expect(views.map(row => row.origin)).toEqual(['custom']);
  });
});

describe('one address, the custom landing of each language ahead of the quiz', () => {
  const editor = (f, storeId = f.storeId) => f.admin.query(api.custom_landings.get, { storeId });
  const customRow = async f => (await f.admin.query(api.landings.list, { storeId: f.storeId })).find(row => row.kind === 'custom');
  const htmlRows = f => f.t.run(ctx => ctx.db.query('customLandingHtml').collect());

  it('shows only in the stores of its language, and gives the address back once unpublished', async () => {
    const f = await fixture();
    const portuguese = await openPortuguese(f);
    await publishQuiz(f);
    expect(await home(f)).toBe('quiz');
    // The quiz is each market's own: the Portuguese store shows nothing until it publishes one.
    expect(await home(f, 'guide-pt')).toBeNull();
    await publishQuiz({ ...f, storeId: portuguese });
    expect(await home(f, 'guide-pt')).toBe('quiz');
    await saveCustom(f);
    expect(await editor(f)).toMatchObject({ live: false });
    await publishCustom(f);
    expect(await customHtml(f)).toBe(BIBLIA);
    expect(await home(f)).toBe('custom');
    expect(await editor(f)).toMatchObject({ live: true, pending: false });
    // The other languages of the offer keep showing their own quiz.
    expect(await customHome(f, 'guide-pt')).toBeNull();
    expect(await home(f, 'guide-pt')).toBe('quiz');
    // The HTML belongs to its language: the Portuguese store has none, and lists no Spanish row.
    expect(await editor(f, portuguese)).toMatchObject({ html: '', live: false, language: 'pt' });
    expect((await f.admin.query(api.landings.list, { storeId: portuguese })).map(row => [row.language, row.kind])).toEqual([['pt', 'quiz']]);
    // A custom landing of its own shows there, and only there.
    const other = '<a href="/checkout">Comprar por {{price}}</a>';
    await f.admin.mutation(api.custom_landings.save, { storeId: portuguese, html: other });
    await f.admin.mutation(api.custom_landings.publish, { storeId: portuguese });
    expect(await customHtml(f, 'guide-pt')).toBe(other);
    expect(await customHtml(f)).toBe(BIBLIA);
    // Unpublishing the custom landing leaves the address to the quiz in its language alone.
    await unpublish(f, 'custom');
    expect(await customHome(f)).toBeNull();
    expect(await home(f)).toBe('quiz');
    expect(await customHtml(f, 'guide-pt')).toBe(other);
  });

  it('stays live with its HTML when the quiz is published, even when draft and publication are one document', async () => {
    const f = await fixture();
    await saveCustom(f);
    await publishCustom(f);
    const custom = await customRow(f);
    expect(custom.customDraftId).toBe(custom.customPublicationId);
    await publishQuiz(f);
    expect(await customHtml(f)).toBe(BIBLIA);
    expect(await editor(f)).toMatchObject({ html: BIBLIA, live: true, pending: false });
    expect(await htmlRows(f)).toHaveLength(1);
    // Unpublished, the quiz has the address and the HTML stays as the draft.
    await unpublish(f, 'custom');
    expect(await home(f)).toBe('quiz');
    expect(await customHome(f)).toBeNull();
    expect(await editor(f)).toMatchObject({ html: BIBLIA, live: false });
    expect(await htmlRows(f)).toHaveLength(1);
    // With a draft newer than what was live, the old publication goes and the draft stays.
    await publishCustom(f);
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    await unpublish(f, 'custom');
    expect(await editor(f)).toMatchObject({ html: '<a href="/checkout">{{price}}</a>', live: false });
    expect(await htmlRows(f)).toHaveLength(1);
    // And back again, from its own draft.
    await publishCustom(f);
    expect(await customHtml(f)).toBe('<a href="/checkout">{{price}}</a>');
  });

  it('never changes what buyers see when a draft is saved', async () => {
    const f = await fixture();
    await publishQuiz(f);
    await saveCustom(f);
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    expect(await customHome(f)).toBeNull();
    expect(await home(f)).toBe('quiz');
    await publishCustom(f);
    await saveCustom(f, BIBLIA);
    expect(await customHtml(f)).toBe('<a href="/checkout">{{price}}</a>');
  });

  it('keeps what is live when it fails to publish', async () => {
    const f = await fixture();
    await publishQuiz(f);
    await saveCustom(f);
    // A draft that no longer passes validation (saved before a rule changed, for example).
    const spoilDraft = () => f.t.run(async ctx => { const row = (await ctx.db.query('landings').collect()).find(item => item.kind === 'custom'); await ctx.db.patch(row.customDraftId, { html: '<p>{{price}}</p>' }); });
    await spoilDraft();
    await expect(publishCustom(f)).rejects.toThrow('/checkout');
    expect(await home(f)).toBe('quiz');
    expect(await live(f)).toEqual({ custom: false, quiz: true });
    await saveCustom(f);
    await publishCustom(f);
    // With a landing live: its HTML stays as buyers see it.
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    await spoilDraft();
    await expect(publishCustom(f)).rejects.toThrow('/checkout');
    expect(await customHtml(f)).toBe(BIBLIA);
    expect(await live(f)).toEqual({ custom: true, quiz: true });
  });

  it('leaves the checkout as buyers see it when it is published', async () => {
    const f = await fixture();
    const saveCheckout = text => f.admin.mutation(api.offer_checkout.saveDraft, { offerId: f.offerId, content: { ...content, guarantee: { ...content.guarantee, text } } });
    await saveCheckout('Publicada');
    await f.admin.mutation(api.offer_checkout.publish, { offerId: f.offerId });
    const published = async () => (await f.admin.query(api.offer_checkout.get, { offerId: f.offerId })).published;
    const before = await published();
    expect(before).toMatchObject({ guarantee: { text: 'Publicada' } });
    // A change saved in Checkout and not published there.
    await saveCheckout('Sin publicar');
    await saveCustom(f);
    await publishCustom(f);
    expect(await published()).toEqual(before);
    expect((await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).content.guarantee.text).toBe('Publicada');
  });
});
