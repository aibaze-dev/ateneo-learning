import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, content } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { checkoutContent } from '../convex/schema';
import { EMPTY_CHECKOUT, checkoutPending } from '../shared/checkout-content.js';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId } = await openStore(admin, { name: 'Tienda', main: { key: 'main', name: 'Guía', price: 2700 } });
  const f = { t, admin, offerId, storeId };
  return { ...f,
    // The checkout is the offer's: what its editor reads and saves.
    checkout: () => admin.query(api.offer_checkout.get, { offerId }),
    live: () => t.query(api.storefront.getCheckout, { subdomain: 'guide' }),
    openCheckout: () => openCheckout(admin, storeId, 'guide'),
    saveCheckout: value => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: value }),
    publishCheckout: () => admin.mutation(api.offer_checkout.publish, { offerId }),
    saveQuiz: () => admin.mutation(api.quizzes.save, { storeId, subdomain: 'guide', quiz: createQuizTemplate('Guía') }),
    publishQuiz: () => admin.mutation(api.quizzes.publish, { storeId }),
  };
}

describe('the checkout has its own editor, in the offer', () => {
  it('names the same parts as the schema', () => {
    expect(Object.keys(EMPTY_CHECKOUT).sort()).toEqual(Object.keys(checkoutContent.fields).sort());
  });

  it('starts from the default checkout, with nothing published', async () => {
    const f = await fixture();
    expect(await f.checkout()).toEqual({ sourceLanguage: 'en', draft: EMPTY_CHECKOUT, published: null });
    await f.saveCheckout({ ...content, checkout: { showTimer: false } });
    expect(await f.checkout()).toMatchObject({ draft: { checkout: { showTimer: false }, guarantee: content.guarantee }, published: null });
    await f.publishCheckout();
    const { draft, published } = await f.checkout();
    expect(published).toEqual(draft);
    // Without a draft of its own, the editor starts from what is published.
    await f.t.run(ctx => ctx.db.patch(f.offerId, { purchaseDraft: undefined }));
    expect((await f.checkout()).draft).toEqual(published);
  });

  it('is saved by admins only and takes nothing but its own parts', async () => {
    const f = await fixture();
    const save = (as, value = content) => as.mutation(api.offer_checkout.saveDraft, { offerId: f.offerId, content: value });
    await expect(save(f.t)).rejects.toThrow();
    const other = await signedIn(f.t, 'someone@example.com');
    await expect(save(other)).rejects.toThrow();
    await expect(other.query(api.offer_checkout.get, { offerId: f.offerId })).rejects.toThrow();
    // The fixed texts of the purchase pages follow each market's language: none is saved.
    await expect(f.saveCheckout({ ...content, checkout: { pay: 'Pagar {importe}' } })).rejects.toThrow();
    // Nor is a part of a landing.
    await expect(f.saveCheckout({ ...content, hero: { title: 'Otro título' } })).rejects.toThrow();
    await expect(f.saveCheckout({ ...content, faq: { title: 'Preguntas', items: [] } })).rejects.toThrow();
    await expect(f.saveCheckout({ ...content, purchaseStyle: { accentColor: 'pink' } })).rejects.toThrow();
    expect((await f.checkout()).draft).toEqual(EMPTY_CHECKOUT);
  });

  it('works for a store that has no landing at all', async () => {
    const f = await fixture();
    await f.saveQuiz();
    await f.publishQuiz();
    await f.saveCheckout({ ...content, checkout: { showTimer: false } });
    expect(await f.t.run(ctx => ctx.db.query('landings').collect())).toHaveLength(1);
    expect((await f.live()).content.checkout.showTimer).toBeUndefined();
    await f.publishCheckout();
    expect((await f.live()).content.checkout.showTimer).toBe(false);
  });

  it('is only published from the offer, even when its store opens for the first time', async () => {
    const f = await fixture();
    await f.saveCheckout({ ...content, checkout: { showTimer: false } });
    await f.openCheckout();
    expect((await f.live()).content.checkout.showTimer).toBeUndefined();
    await f.saveQuiz();
    await f.publishQuiz();
    const live = await f.live();
    expect(live.home).toBe('quiz');
    expect(live.content.checkout.showTimer).toBeUndefined();
    await f.publishCheckout();
    expect((await f.live()).content.checkout.showTimer).toBe(false);
  });

  it('does not take an unpublished quiz live with it', async () => {
    const f = await fixture();
    await f.openCheckout();
    await f.saveQuiz();
    await f.saveCheckout({ ...content, checkout: { showTrust: false } });
    await f.publishCheckout();
    const live = await f.live();
    expect(live.content.checkout.showTrust).toBe(false);
    expect(live.home).toBe('checkout');
    expect(await f.t.query(api.quizzes.publicConfig, { subdomain: 'guide' })).toBeNull();
  });

  it('owns the guarantee and the legal links', async () => {
    const f = await fixture();
    await f.openCheckout();
    const edited = { ...content, guarantee: { enabled: true, text: '30 días.', days: 30 }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms', privacyUrl: '' } };
    await f.saveCheckout(edited);
    expect((await f.checkout()).draft).toMatchObject({ guarantee: { text: '30 días.', days: 30 }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms' } });
    // Buyers read them once the checkout is published, with or without a quiz in front.
    expect((await f.live()).content).toMatchObject({ guarantee: { text: '' }, footer: { brandName: '' } });
    await f.publishCheckout();
    expect((await f.live()).content).toMatchObject({ guarantee: { enabled: true, text: '30 días.', days: 30 }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms' } });
    await f.saveQuiz();
    await f.publishQuiz();
    expect((await f.live()).content).toMatchObject({ guarantee: { days: 30 }, footer: { brandName: 'Marca' } });
    await expect(f.saveCheckout({ ...edited, guarantee: { ...edited.guarantee, days: 0 } })).rejects.toThrow('Garantía');
  });
});

describe('checkout content helpers', () => {
  it('tell a draft with changes apart from what is published', () => {
    expect(checkoutPending(undefined, content)).toBe(false);
    expect(checkoutPending(content, undefined)).toBe(true);
    expect(checkoutPending(content, content)).toBe(false);
    // A part nobody saved counts as its default.
    expect(checkoutPending(EMPTY_CHECKOUT, undefined)).toBe(false);
    expect(checkoutPending(content, { ...EMPTY_CHECKOUT, ...content })).toBe(false);
    expect(checkoutPending({ ...content, checkout: { showTimer: false } }, content)).toBe(true);
    expect(checkoutPending({ ...content, purchaseStyle: { accentColor: '#000000' } }, content)).toBe(true);
    expect(checkoutPending({ ...content, guarantee: { ...content.guarantee, text: 'Cambió' } }, content)).toBe(true);
  });
});

it('lets an admin prepare a checkout before the first market and refuses a market of another offer', async () => {
  const f = await fixture();
  const offerId = await f.admin.mutation(api.offers.create, { name: 'Nueva', sourceLanguage: 'es' });
  await f.admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, checkout: { showTimer: false } } });
  await f.admin.mutation(api.offer_checkout.publish, { offerId });
  const offer = await f.admin.query(api.offers.get, { id: offerId });
  expect(offer.purchasePublished.checkout.showTimer).toBe(false);
  expect(offer.purchasePublished.guarantee.text).toBe(content.guarantee.text);
  // The preview shows the checkout as one of its markets sells it.
  await expect(f.admin.query(api.offer_checkout.preview, { offerId, storeId: f.storeId })).rejects.toThrow('no pertenece');
  expect(await f.admin.query(api.offer_checkout.preview, { offerId: f.offerId, storeId: f.storeId })).toMatchObject({ sale: { offer: { price: 2700 } }, texts: [], media: [] });
  await expect(f.t.query(api.offer_checkout.preview, { offerId: f.offerId, storeId: f.storeId })).rejects.toThrow();
});
