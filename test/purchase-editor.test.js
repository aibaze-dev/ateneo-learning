import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, content, ADMIN } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { checkoutContent } from '../convex/schema';
import { EMPTY_CHECKOUT, checkoutPending, normalizeCheckout } from '../shared/checkout-content.js';
import { CHECKOUT_BOOST_NUMBERS, CHECKOUT_DEFAULTS } from '../shared/checkout-copy.js';

beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId } = await openStore(admin, { name: 'Tienda', subdomain: 'guide', main: { key: 'main', name: 'Guía', price: 2700 } });
  const f = { t, admin, offerId, storeId };
  return { ...f,
    // The checkout is the offer's: what its editor reads and saves.
    checkout: () => admin.query(api.offer_checkout.get, { offerId }),
    live: () => t.query(api.storefront.getCheckout, { subdomain: 'guide' }),
    openCheckout: () => openCheckout(admin, storeId),
    saveCheckout: value => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: value }),
    publishCheckout: () => admin.mutation(api.offer_checkout.publish, { offerId }),
    saveQuiz: () => admin.mutation(api.quizzes.save, { storeId, quiz: createQuizTemplate('Guía') }),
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
    await f.saveCheckout({ ...content, checkout: { showExit: false } });
    expect(await f.checkout()).toMatchObject({ draft: { checkout: { showExit: false }, guarantee: { mode: 'lifetime' } }, published: null });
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
    await f.saveCheckout({ ...content, checkout: { showExit: false } });
    expect(await f.t.run(ctx => ctx.db.query('landings').collect())).toHaveLength(1);
    expect((await f.live()).content.checkout.showExit).toBeUndefined();
    await f.publishCheckout();
    expect((await f.live()).content.checkout.showExit).toBe(false);
  });

  it('is only published from the offer, even when its store opens for the first time', async () => {
    const f = await fixture();
    await f.saveCheckout({ ...content, checkout: { showExit: false } });
    await f.openCheckout();
    expect((await f.live()).content.checkout.showExit).toBeUndefined();
    await f.saveQuiz();
    await f.publishQuiz();
    const live = await f.live();
    expect(live.home).toBe('quiz');
    expect(live.content.checkout.showExit).toBeUndefined();
    await f.publishCheckout();
    expect((await f.live()).content.checkout.showExit).toBe(false);
  });

  it('does not take an unpublished quiz live with it', async () => {
    const f = await fixture();
    await f.openCheckout();
    await f.saveQuiz();
    await f.saveCheckout({ ...content, checkout: { showExit: false } });
    await f.publishCheckout();
    const live = await f.live();
    expect(live.content.checkout.showExit).toBe(false);
    expect(live.home).toBe('checkout');
    expect(await f.t.query(api.quizzes.publicConfig, { subdomain: 'guide' })).toBeNull();
  });

  it('owns the guarantee and the legal links', async () => {
    const f = await fixture();
    await f.openCheckout();
    const edited = { ...content, guarantee: { enabled: true, text: '30 días.', days: 30 }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms', privacyUrl: '' } };
    await f.saveCheckout(edited);
    expect((await f.checkout()).draft).toMatchObject({ guarantee: { mode: 'lifetime', text: '' }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms' } });
    // Buyers read them once the checkout is published, with or without a quiz in front.
    expect((await f.live()).content).toMatchObject({ guarantee: { text: '' }, footer: { brandName: '' } });
    await f.publishCheckout();
    expect((await f.live()).content).toMatchObject({ guarantee: { enabled: true, mode: 'lifetime' }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms' } });
    await f.saveQuiz();
    await f.publishQuiz();
    expect((await f.live()).content).toMatchObject({ guarantee: { mode: 'lifetime' }, footer: { brandName: 'Marca' } });
    await expect(f.saveCheckout({ ...edited, guarantee: { ...edited.guarantee, days: 0 } })).rejects.toThrow('Garantía');
  });
});

// A checkout with every field its validator has, none left at its default: a switch is turned
// the other way, a number is the largest it may be, a text is one its seller wrote.
const STORED_VIDEO = 'https://example-123.convex.cloud/api/storage/4e364f57-c5e6-4e8f-a3cb-0d97e097b5dc';
const TEXTS = { accentColor: '#0055aa', buttonColor: '#aa0055', bandColor: '#5500aa', highlightColor: '#00aa55', backgroundColor: '#f5f0e6', darkColor: '#102040', urgencyColor: '#aa5500', url: STORED_VIDEO, termsUrl: 'https://example.com/terms', privacyUrl: 'https://example.com/privacy', refundUrl: 'https://example.com/refund', icon: 'star' };
const NUMBERS = { ...Object.fromEntries(Object.entries(CHECKOUT_BOOST_NUMBERS).map(([key, field]) => [key, field.max])), days: 365 };
function filled(validator, path = []) {
  const key = path.at(-1);
  if (validator.kind === 'object') return Object.fromEntries(Object.entries(validator.fields).map(([name, field]) => [name, filled(field, [...path, name])]));
  if (validator.kind === 'array') return [filled(validator.element, path), filled(validator.element, [...path, 'second'])];
  if (validator.kind === 'literal') return validator.value;
  if (validator.kind === 'union') return validator.members.at(-1).value;
  if (validator.kind === 'boolean') return !((path[0] === 'checkout' ? CHECKOUT_DEFAULTS : EMPTY_CHECKOUT[path[0]])[key] ?? true);
  if (validator.kind === 'float64' && key in NUMBERS) return NUMBERS[key];
  if (validator.kind === 'string') return TEXTS[key] ?? `Texto de ${path.join(' ')}`;
  throw new Error(`The test does not know how to fill ${path.join('.')} (${validator.kind})`);
}
// Every field of the validator that `value` lacks, as a.b.c.
function missing(validator, value, path = []) {
  if (value === undefined) return [path.join('.')];
  if (validator.kind === 'object') return Object.entries(validator.fields).flatMap(([name, field]) => missing(field, value[name], [...path, name]));
  if (validator.kind === 'array') return value.length ? value.flatMap((item, index) => missing(validator.element, item, [...path, index])) : [path.join('.')];
  return [];
}

describe('the whole checkout through its editor', () => {
  it('every compatible field of a checkout survives a save and the editor\'s next save', async () => {
    const f = await fixture();
    // An offer written in Spanish: the editor shows it, and saves it again, in that language.
    const offerId = await f.admin.mutation(api.offers.create, { name: 'Completa', sourceLanguage: 'es' });
    const save = value => f.admin.mutation(api.offer_checkout.saveDraft, { offerId, content: value });
    const read = () => f.admin.query(api.offer_checkout.get, { offerId });
    const sent = filled(checkoutContent);
    expect(missing(checkoutContent, sent)).toEqual([]);
    expect(sent).toMatchObject({ checkout: { showTimer: false, showUrgencyBar: false, showProductHeader: false, urgencyMinutes: 120, urgencyColor: '#aa5500' }, purchaseStyle: { accentColor: '#0055aa' },
      postPurchaseBenefits: { enabled: false }, postPurchaseVideo: { enabled: true, url: STORED_VIDEO, format: 'landscape' }, guarantee: { enabled: false, days: 365 } });
    expect(sent.postPurchaseBenefits.items).toHaveLength(2);

    await save(sent);
    const { sourceLanguage, draft } = await read();
    expect(sourceLanguage).toBe('es');
    const expected = { ...sent, checkout: { urgencyColor: '#aa5500', showExit: false, notifications: true }, guarantee: EMPTY_CHECKOUT.guarantee };
    expect(draft).toEqual(expected);

    // The editor opens what it read and saves it back without a change.
    const reopened = normalizeCheckout(draft, sourceLanguage);
    expect(reopened).toEqual(expected);
    await save(reopened);
    const again = (await read()).draft;
    expect(again).toEqual(draft);
    // Published, it is the same document.
    await f.admin.mutation(api.offer_checkout.publish, { offerId });
    expect((await read()).published).toEqual(expected);
  });
});

describe('checkout content helpers', () => {
  it('tell a draft with changes apart from what is published', () => {
    expect(checkoutPending(undefined, content)).toBe(false);
    expect(checkoutPending(content, undefined)).toBe(false);
    expect(checkoutPending(content, content)).toBe(false);
    // A part nobody saved counts as its default.
    expect(checkoutPending(EMPTY_CHECKOUT, undefined)).toBe(false);
    expect(checkoutPending(content, { ...EMPTY_CHECKOUT, ...content })).toBe(false);
    expect(checkoutPending({ ...content, checkout: { showExit: false } }, content)).toBe(true);
    expect(checkoutPending({ ...content, purchaseStyle: { accentColor: '#000000' } }, content)).toBe(true);
    expect(checkoutPending({ ...content, guarantee: { ...content.guarantee, text: 'Cambió' } }, content)).toBe(false);
  });
});

it('lets an admin prepare a checkout before the first market and refuses a market of another offer', async () => {
  const f = await fixture();
  const offerId = await f.admin.mutation(api.offers.create, { name: 'Nueva', sourceLanguage: 'es' });
  await f.admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, checkout: { showExit: false } } });
  await f.admin.mutation(api.offer_checkout.publish, { offerId });
  const offer = await f.admin.query(api.offers.get, { id: offerId });
  expect(offer.purchasePublished.checkout.showExit).toBe(false);
  expect(offer.purchasePublished.guarantee).toEqual(EMPTY_CHECKOUT.guarantee);
  // The preview shows the checkout as one of its markets sells it.
  await expect(f.admin.query(api.offer_checkout.preview, { offerId, storeId: f.storeId })).rejects.toThrow('no pertenece');
  expect(await f.admin.query(api.offer_checkout.preview, { offerId: f.offerId, storeId: f.storeId })).toMatchObject({ sale: { offer: { price: 2700 } }, texts: [], media: [] });
  await expect(f.t.query(api.offer_checkout.preview, { offerId: f.offerId, storeId: f.storeId })).rejects.toThrow();
});
