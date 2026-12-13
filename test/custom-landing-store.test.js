import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { api } from './api';
import { backend, signedIn, openStore, content, mockStripe, WEBHOOK_SECRET } from './helpers';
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
const publishClassic = f => f.admin.mutation(api.landings.publish, { storeId: f.storeId });
const publishQuiz = async f => {
  await f.admin.mutation(api.quizzes.save, { storeId: f.storeId, quiz: createQuizTemplate('Guía') });
  await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
};
const unpublish = (f, type) => f.admin.mutation(api.landings.unpublish, { storeId: f.storeId, type });
const homeLanding = async (f, subdomain = 'guide') => { const found = await f.t.query(api.storefront.getHome, { subdomain }); return found && { kind: found.kind, title: found.kind === 'custom' ? found.view.html : found.view.content.hero.title }; };
const home = async (f, subdomain = 'guide') => (await f.t.query(api.storefront.getCheckout, { subdomain }))?.home ?? null;
const classicTitle = async (f, subdomain = 'guide') => (await f.t.query(api.storefront.getLanding, { subdomain }))?.content.hero.title ?? null;
const live = async f => ({
  classic: Boolean(await f.t.query(api.storefront.getLanding, { subdomain: 'guide' })),
  custom: Boolean(await f.t.query(api.storefront.getCustom, { subdomain: 'guide' })),
  quiz: Boolean(await f.t.query(api.quizzes.publicConfig, { subdomain: 'guide' })),
});
const buy = (f, origin) => f.t.action(api.checkout.start, { subdomain: 'guide', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', ...(origin ? { origin } : {}) });

describe('the custom landing', () => {
  it('saves only a valid HTML and publishes it with the store prices of today', async () => {
    const f = await fixture({ reference: 4700 });
    await expect(saveCustom(f, '<div>{{originalPrice}}<a href="/checkout">x</a></div>')).rejects.toThrow('{{originalPrice}}');
    await expect(saveCustom(f, '<div>{{price}}</div>')).rejects.toThrow('/checkout');
    await saveCustom(f);
    expect(await f.t.query(api.storefront.getCustom, { subdomain: 'guide' })).toBeNull();
    await publishCustom(f);
    expect(await f.t.query(api.storefront.getCustom, { subdomain: 'guide' })).toMatchObject({ html: BIBLIA, price: 1700, compareAtPrice: 4700, productName: 'Guía', store: { currency: 'USD', language: 'es' } });
    // A new price shows without publishing again; a draft does not.
    await f.admin.mutation(api.stores.setPrices, { id: f.storeId, prices: [{ productId: f.mainProductId, price: 2500, reference: 4700 }] });
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    expect(await f.t.query(api.storefront.getCustom, { subdomain: 'guide' })).toMatchObject({ html: BIBLIA, price: 2500 });
    // Without a regular price above the price there is no compare-at price to show (setPrices rejects such a table).
    await f.t.run(ctx => ctx.db.patch(f.storeId, { prices: [{ productId: f.mainProductId, price: 5000, reference: 4700 }] }));
    expect((await f.t.query(api.storefront.getCustom, { subdomain: 'guide' })).compareAtPrice).toBeNull();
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

  it('shares the store address with the classic landing: home goes custom → landing → quiz → checkout, the quiz publishes on its own', async () => {
    const f = await fixture();
    // The checkout on its own needs a row for its orders: the classic draft, not published yet.
    await f.admin.mutation(api.landings.saveDraft, { storeId: f.storeId, template: 'classic', draft: content });
    await f.t.run(ctx => ctx.db.patch(f.storeId, { directCheckout: true }));
    expect(await home(f)).toBe('checkout');
    await publishQuiz(f);
    expect(await home(f)).toBe('quiz');
    await saveCustom(f);
    await publishCustom(f);
    expect(await home(f)).toBe('custom');
    expect(await live(f)).toEqual({ classic: false, custom: true, quiz: true });
    await publishClassic(f);
    // The custom landing keeps the address; the classic one is published behind it and the quiz is never touched.
    expect(await home(f)).toBe('custom');
    expect(await live(f)).toEqual({ classic: true, custom: true, quiz: true });
    expect(await f.admin.query(api.landings.list, { storeId: f.storeId })).toHaveLength(3);
    await unpublish(f, 'custom');
    expect(await home(f)).toBe('landing');
    expect(await live(f)).toEqual({ classic: true, custom: false, quiz: true });
    await unpublish(f, 'quiz');
    expect(await live(f)).toEqual({ classic: true, custom: false, quiz: false });
    await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
    await unpublish(f, 'classic');
    expect(await home(f)).toBe('quiz');
    // The classic editor keeps reading its own row, not the custom one.
    expect((await f.admin.query(api.landings.getForStore, { storeId: f.storeId })).template).toBe('classic');
  });

  it('takes the checkout texts live with it while no classic landing is published', async () => {
    const f = await fixture();
    await saveCustom(f);
    await publishCustom(f);
    expect(await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).toMatchObject({ home: 'custom', offer: { main: { price: 1700 } } });
  });

  it('counts as published in the store list and never takes the orders of the checkout on its own', async () => {
    const f = await fixture();
    await saveCustom(f);
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(false);
    // Opening the checkout on its own gives the store a classic draft row for its orders.
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect(await home(f)).toBe('checkout');
    mockStripe();
    await buy(f);
    const rows = await f.admin.query(api.landings.list, { storeId: f.storeId });
    const [order] = await f.t.run(ctx => ctx.db.query('orders').collect());
    expect(rows.find(row => row._id === order.landingId).template).toBe('classic');
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: false });
    await publishCustom(f);
    expect((await f.admin.query(api.stores.list, {}))[0]).toMatchObject({ published: true, subdomain: 'guide' });
    // A store whose only row is the custom draft keeps its checkout closed.
    await f.t.run(async ctx => {
      for (const row of await ctx.db.query('landings').collect()) if (row.template !== 'custom') await ctx.db.delete(row._id);
      await ctx.db.patch(f.storeId, { directCheckout: true });
    });
    await unpublish(f, 'custom');
    expect(await home(f)).toBeNull();
  });

  it('sells with origin custom only while it is published', async () => {
    const f = await fixture();
    mockStripe();
    await saveCustom(f);
    await expect(buy(f, 'custom')).rejects.toThrow();
    await publishCustom(f);
    await buy(f, 'custom');
    const custom = (await f.admin.query(api.landings.list, { storeId: f.storeId })).find(row => row.template === 'custom');
    const orders = await f.t.run(ctx => ctx.db.query('orders').collect());
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ origin: 'custom', landingId: custom._id, total: 1700 });
    await unpublish(f, 'custom');
    await expect(buy(f, 'custom')).rejects.toThrow();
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

describe('one address, the custom landing ahead of the classic one in its language', () => {
  const saveClassic = (f, draft = content) => f.admin.mutation(api.landings.saveDraft, { storeId: f.storeId, template: 'classic', draft });
  const rowOf = async (f, template) => (await f.admin.query(api.landings.list, { storeId: f.storeId })).find(row => template === 'classic' ? row.template !== 'custom' && row.template !== 'quiz' : row.template === template);
  const editor = (f, storeId = f.storeId) => f.admin.query(api.custom_landings.get, { storeId });
  const htmlRows = f => f.t.run(ctx => ctx.db.query('customLandingHtml').collect());

  it('shows the custom landing instead of the classic one only in the stores of its language, and the classic one again once unpublished', async () => {
    const f = await fixture();
    const portuguese = await openPortuguese(f);
    await saveClassic(f);
    await publishClassic(f);
    expect(await homeLanding(f)).toEqual({ kind: 'classic', title: content.hero.title });
    await saveCustom(f);
    expect(await editor(f)).toMatchObject({ classicLive: true, live: false });
    await publishCustom(f);
    expect(await homeLanding(f)).toEqual({ kind: 'custom', title: BIBLIA });
    expect(await home(f)).toBe('custom');
    // The classic landing stays published, with its draft: the other languages of the offer show it.
    const classic = await rowOf(f, 'classic');
    expect(classic).toMatchObject({ draft: { hero: { title: content.hero.title } }, published: { hero: { title: content.hero.title } } });
    expect(await editor(f)).toMatchObject({ classicLive: true, live: true, pending: false });
    expect(await homeLanding(f, 'guide-pt')).toEqual({ kind: 'classic', title: content.hero.title });
    expect(await home(f, 'guide-pt')).toBe('landing');
    expect(await f.t.query(api.storefront.getCustom, { subdomain: 'guide-pt' })).toBeNull();
    // The HTML belongs to its language: the Portuguese store has none, and does not list the Spanish row.
    expect(await editor(f, portuguese)).toMatchObject({ html: '', live: false, classicLive: true, language: 'pt' });
    expect((await f.admin.query(api.landings.list, { storeId: portuguese })).map(row => row.template)).toEqual(['classic']);
    // Unpublishing the custom landing brings the classic one back in its language.
    await unpublish(f, 'custom');
    expect(await homeLanding(f)).toEqual({ kind: 'classic', title: content.hero.title });
    expect(await home(f)).toBe('landing');
    expect(await homeLanding(f, 'guide-pt')).toEqual({ kind: 'classic', title: content.hero.title });
  });

  it('stays live with its HTML when the classic landing is published, even when draft and publication are one document', async () => {
    const f = await fixture();
    await saveCustom(f);
    await publishCustom(f);
    const custom = await rowOf(f, 'custom');
    expect(custom.customDraftId).toBe(custom.customPublicationId);
    await saveClassic(f);
    await publishClassic(f);
    expect(await homeLanding(f)).toEqual({ kind: 'custom', title: BIBLIA });
    expect(await classicTitle(f)).toBe(content.hero.title);
    expect(await editor(f)).toMatchObject({ html: BIBLIA, live: true, pending: false, classicLive: true });
    expect(await htmlRows(f)).toHaveLength(1);
    // Unpublished, the classic landing is back and the HTML stays as the draft.
    await unpublish(f, 'custom');
    expect(await homeLanding(f)).toEqual({ kind: 'classic', title: content.hero.title });
    expect(await f.t.query(api.storefront.getCustom, { subdomain: 'guide' })).toBeNull();
    expect(await editor(f)).toMatchObject({ html: BIBLIA, live: false, classicLive: true });
    expect(await htmlRows(f)).toHaveLength(1);
    // With a draft newer than what was live, the old publication goes and the draft stays.
    await publishCustom(f);
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    await unpublish(f, 'custom');
    expect(await editor(f)).toMatchObject({ html: '<a href="/checkout">{{price}}</a>', live: false });
    expect(await htmlRows(f)).toHaveLength(1);
    // And back again, from its own draft.
    await publishCustom(f);
    expect(await homeLanding(f)).toEqual({ kind: 'custom', title: '<a href="/checkout">{{price}}</a>' });
  });

  it('never changes what buyers see when a draft is saved', async () => {
    const f = await fixture();
    await saveClassic(f);
    await publishClassic(f);
    await saveCustom(f);
    await saveCustom(f, '<a href="/checkout">{{price}}</a>');
    expect(await homeLanding(f)).toEqual({ kind: 'classic', title: content.hero.title });
    await publishCustom(f);
    await saveClassic(f, { ...content, hero: { ...content.hero, title: 'Otro título' } });
    await saveCustom(f, BIBLIA);
    expect(await homeLanding(f)).toEqual({ kind: 'custom', title: '<a href="/checkout">{{price}}</a>' });
    // The classic landing behind it is still the one that was published.
    expect(await classicTitle(f)).toBe(content.hero.title);
  });

  it('keeps what is live when a landing fails to publish', async () => {
    const f = await fixture();
    await saveClassic(f);
    await publishClassic(f);
    await saveCustom(f);
    // A draft that no longer passes validation (saved before a rule changed, for example).
    await f.t.run(async ctx => { const row = (await ctx.db.query('landings').collect()).find(item => item.template === 'custom'); await ctx.db.patch(row.customDraftId, { html: '<p>{{price}}</p>' }); });
    await expect(publishCustom(f)).rejects.toThrow('/checkout');
    expect(await homeLanding(f)).toEqual({ kind: 'classic', title: content.hero.title });
    expect(await live(f)).toEqual({ classic: true, custom: false, quiz: false });
    await saveCustom(f);
    await publishCustom(f);
    // The other way: a classic draft without its main title.
    await saveClassic(f, { ...content, hero: { ...content.hero, title: '' } });
    await expect(publishClassic(f)).rejects.toThrow('título principal');
    expect(await homeLanding(f)).toEqual({ kind: 'custom', title: BIBLIA });
    expect(await classicTitle(f)).toBe(content.hero.title);
    expect(await live(f)).toEqual({ classic: true, custom: true, quiz: false });
  });

  it('ends with both published and the custom one at the address when both publish at once', async () => {
    const f = await fixture();
    await saveClassic(f);
    await saveCustom(f);
    await Promise.all([publishClassic(f), publishCustom(f)]);
    expect(await live(f)).toEqual({ classic: true, custom: true, quiz: false });
    expect((await homeLanding(f)).kind).toBe('custom');
    await Promise.all([publishCustom(f), publishClassic(f)]);
    expect(await live(f)).toEqual({ classic: true, custom: true, quiz: false });
    expect((await homeLanding(f)).kind).toBe('custom');
    expect(await editor(f)).toMatchObject({ html: BIBLIA, live: true, classicLive: true });
    expect(await htmlRows(f)).toHaveLength(1);
  });

  it('leaves the checkout texts as buyers see them when the custom landing takes the place of the classic one', async () => {
    const f = await fixture();
    await saveClassic(f);
    await publishClassic(f);
    const published = async () => (await f.admin.query(api.offers.get, { id: f.offerId })).purchasePublished;
    const before = await published();
    expect(before).toMatchObject({ hero: { title: content.hero.title } });
    // A change saved in Checkout and not published there.
    await f.admin.mutation(api.landings.savePurchaseDraft, { storeId: f.storeId, content: { ...content, checkout: { pay: 'Texto sin publicar {importe}' } } });
    await saveCustom(f);
    await publishCustom(f);
    expect(await published()).toEqual(before);
  });

  it('lets a buyer who opened the checkout from one landing pay after the seller switches to the other', async () => {
    const f = await fixture();
    mockStripe();
    await saveClassic(f);
    await publishClassic(f);
    await saveCustom(f);
    await publishCustom(f);
    // Opened from the classic landing before the custom one took its place.
    await buy(f, 'classic');
    await unpublish(f, 'custom');
    // Opened from the custom landing before the classic one came back.
    await buy(f, 'custom');
    const rows = await f.admin.query(api.landings.list, { storeId: f.storeId });
    const orders = await f.t.run(ctx => ctx.db.query('orders').collect());
    expect(orders.map(order => [order.origin, rows.find(row => row._id === order.landingId).template])).toEqual([['classic', 'classic'], ['custom', 'custom']]);
    // With neither live there is no landing to buy from.
    await unpublish(f, 'classic');
    await expect(buy(f, 'classic')).rejects.toThrow();
    await expect(buy(f, 'custom')).rejects.toThrow();
  });
});
