import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, product, openStore, openCheckout, content } from './helpers';
import { checkoutConfig, checkoutDefaults, paymentLocale } from '../shared/checkout-copy.js';
import { backPopupConfig, postLabels } from '../shared/purchase-copy.js';
import { postPurchaseContent } from '../shared/post-purchase.js';
import { STORE_LANGUAGE_CODES, stripeLanguage } from '../shared/languages.js';
import { ENGLISH, LOCALES, TEXT_PARTS, defaultTexts, editedTexts, isDefaultText, moveContent, tieContent, tieTexts } from '../shared/locales/index.js';
import { EMPTY_CHECKOUT, normalizeCheckout } from '../shared/checkout-content.js';
import { createQuizTemplate } from '../shared/quiz.js';
import { deliveryEmail } from '../convex/emails';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); });
const view = (language, saved = {}) => ({ store: { language }, content: saved });

describe('the texts a store starts with', () => {
  it('exist in every language for every part of its content', () => {
    expect(TEXT_PARTS).toEqual(expect.arrayContaining(['checkout', 'backPopup', 'postLabels', 'labels', 'hero', 'benefits', 'promotion', 'activity', 'postPurchase', 'postPurchaseBenefits', 'postPurchaseVideo']));
    for (const code of STORE_LANGUAGE_CODES) for (const part of TEXT_PARTS) {
      expect(Object.keys(defaultTexts(part, code)), `${code}.${part}`).toEqual(Object.keys(defaultTexts(part, 'en')));
    }
    // The checkout carries the purchase notice.
    expect(defaultTexts('checkout', 'pl').purchaseText).toBe(LOCALES.pl.notice.purchaseText);
    expect(defaultTexts('backPopup', 'lt').finalDiscountText).toBe(LOCALES.lt.finalDiscount);
    // The English ones are what a checkout without a store shows.
    expect(EMPTY_CHECKOUT.postPurchaseBenefits.title).toBe(ENGLISH.sections.postPurchaseBenefits.title);
    expect(EMPTY_CHECKOUT.checkout).toEqual({});
    expect(defaultTexts('checkout', undefined)).toBe(defaultTexts('checkout', 'en'));
    expect(defaultTexts('checkout', 'xx')).toBe(defaultTexts('checkout', 'en'));
  });
});

describe('a text nobody rewrote follows the store’s language', () => {
  it('is shown in the language of the store, whatever was saved', () => {
    const polish = defaultTexts('checkout', 'pl');
    // Nothing saved, the English default saved (what every draft holds) or the Polish one.
    for (const saved of [{}, { checkout: { secure: 'Secure checkout' } }, { checkout: { secure: polish.secure } }]) {
      expect(checkoutConfig(view('pl', saved)).secure, JSON.stringify(saved)).toBe(polish.secure);
    }
    expect(checkoutConfig(view('pl'))).toMatchObject({ pay: polish.pay, exitTitle: polish.exitTitle, noticeAge: polish.noticeAge, showTimer: true });
    expect(postLabels({ postLabels: { paidTitle: 'Thank you for your purchase!' } }, 'lt').paidTitle).toBe(LOCALES.lt.post.paidTitle);
    expect(backPopupConfig(view('pt')).modalTitle).toBe(LOCALES.pt.backPopup.modalTitle);
    // Legacy store settings saved with the English defaults follow it too.
    expect(backPopupConfig({ ...view('es'), downsell: { modalTitle: ENGLISH.backPopup.modalTitle, acceptText: 'Ver mi regalo' } }))
      .toMatchObject({ modalTitle: LOCALES.es.backPopup.modalTitle, acceptText: LOCALES.es.backPopup.acceptText });
    expect(postPurchaseContent({ postPurchase: { ctaText: ENGLISH.sections.postPurchase.ctaText } }, 'pl').postPurchase)
      .toMatchObject({ ctaText: LOCALES.pl.sections.postPurchase.ctaText, finalTitle: LOCALES.pl.sections.postPurchase.finalTitle });
  });

  it('ignores custom labels, including defaults in a different language', () => {
    const copy = checkoutConfig(view('pl', { checkout: { secure: 'Kup bez obaw', title: 'Completa tu compra', emailHint: '' } }));
    expect(copy).toMatchObject(defaultTexts('checkout', 'pl'));
    expect(isDefaultText('checkout', 'title', 'Completa tu compra', 'pl')).toBe(false);
    expect(isDefaultText('checkout', 'title', 'Completa tu compra', 'es')).toBe(true);
    expect(isDefaultText('checkout', 'title', ' Complete your purchase ', 'pl')).toBe(true);
    expect(isDefaultText('checkout', 'noticeAge', 'hace {minutos} min', 'en')).toBe(true);
    expect(isDefaultText('checkout', 'unknown', 'x', 'en')).toBe(false);
    expect(isDefaultText('offerProducts', 'name', 'x', 'en')).toBe(false);
  });

  it('leaves a store without a language in English, as it was', () => {
    for (const language of [undefined, 'xx']) {
      expect(checkoutConfig(view(language)).secure).toBe('Secure checkout');
      expect(postLabels({}, language).paidTitle).toBe('Thank you for your purchase!');
      expect(normalizeCheckout({}, language)).toEqual(normalizeCheckout({}));
    }
    expect(normalizeCheckout({}, 'en')).toEqual(normalizeCheckout({}));
    // With no market language the checkout falls back to its English catalog.
    expect(checkoutConfig(view(undefined, { checkout: { nameLabel: 'Nombre *', secure: 'Pago seguro' } }))).toMatchObject({ nameLabel: 'Name *', secure: 'Secure checkout' });
  });

  it('ties the titles of the checkout nobody rewrote and keeps the ones the seller wrote', () => {
    const english = ENGLISH.sections;
    const spanish = normalizeCheckout({ ...content, postPurchaseBenefits: { title: 'Qué te llevás', items: [] }, postPurchaseVideo: { enabled: false, title: english.postPurchaseVideo.title, url: '' } }, 'es');
    expect(spanish.postPurchaseBenefits).toMatchObject({ title: 'Qué te llevás', enabled: true, items: [] });
    expect(spanish.postPurchaseVideo.title).toBe(LOCALES.es.sections.postPurchaseVideo.title);
    expect(spanish.guarantee).toEqual(content.guarantee);
    expect(normalizeCheckout({}, 'pl').postPurchaseBenefits.title).toBe(LOCALES.pl.sections.postPurchaseBenefits.title);
    // A title saved in the default of another language is the seller's.
    expect(normalizeCheckout({ postPurchaseBenefits: { title: LOCALES.es.sections.postPurchaseBenefits.title, items: [] } }, 'pl').postPurchaseBenefits.title).toBe(LOCALES.es.sections.postPurchaseBenefits.title);
  });
});

describe('moving a content between languages', () => {
  it('ties, moves and filters whole contents part by part', () => {
    const saved = { checkout: { secure: 'Pago seguro', pay: 'Paga {importe} ya', showTimer: false }, hero: { title: 'Mi título', ctaText: 'Quiero mi copia' }, faq: { items: [{ question: '¿?' }] }, offerProducts: { a: { name: 'x' } } };
    // From Spanish to Polish: what was a Spanish default becomes the Polish one; the rest waits for the translation.
    expect(moveContent(saved, 'es', 'pl')).toEqual({ ...saved, checkout: { ...saved.checkout, secure: LOCALES.pl.checkout.secure }, hero: { title: 'Mi título', ctaText: LOCALES.pl.sections.hero.ctaText } });
    // Saved content keeps unedited texts in English.
    expect(moveContent(saved, 'es', 'en').checkout.secure).toBe('Secure checkout');
    expect(tieContent(moveContent(saved, 'es', 'en'), 'lt').checkout).toEqual({ secure: LOCALES.lt.checkout.secure, pay: 'Paga {importe} ya', showTimer: false });
    expect(editedTexts('checkout', saved.checkout, 'es')).toEqual({ pay: 'Paga {importe} ya', showTimer: false });
    expect(tieTexts('offerProducts', saved.offerProducts, 'pl')).toBe(saved.offerProducts);
    expect(tieContent(undefined, 'pl')).toEqual({});
  });
});

describe('Stripe’s payment form', () => {
  it('always follows the store’s language, ignoring browser and legacy settings', () => {
    expect(paymentLocale('en', 'pl')).toBe('pl');
    expect(paymentLocale(undefined, 'lt')).toBe('lt');
    expect(paymentLocale('auto', 'pl')).toBe('pl');
    expect(paymentLocale('pt', undefined)).toBe('en');
    expect(paymentLocale(undefined, undefined)).toBe('en');
    expect(paymentLocale('zz', 'yy')).toBe('en');
    expect(paymentLocale('pt', 'en')).toBe('en');
    expect(paymentLocale('pl', 'pl')).toBe('pl');
    expect(checkoutConfig(view('pl', { checkout: { paymentLocale: 'en' } })).paymentLocale).toBe('pl');
    expect(checkoutDefaults('es').paymentLocale).toBe('es');
  });
});

describe('one store, one language', () => {
  // An offer written in `language` and its store, which takes the address «tienda» with its first
  // save. `open` adds a store of the same offer in another language, live at its own address.
  async function fixture(language, languages = [language]) {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const { offerId, storeId, ids } = await openStore(admin, { translated: true, name: 'Tienda', language, languages, main: { key: 'main', name: 'Ebook', price: 2700 } });
    await openCheckout(admin, storeId, 'tienda');
    const live = (subdomain = 'tienda') => t.query(api.storefront.getCheckout, { subdomain });
    const open = async (code, subdomain) => {
      const id = await admin.mutation(api.stores.create, { offerId, language: code, status: 'active', subdomain, prices: [{ productId: ids.main, price: 2700 }] });
      await openCheckout(admin, id);
      return id;
    };
    const save = checkout => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: checkout });
    const publish = () => admin.mutation(api.offer_checkout.publish, { offerId });
    return { t, admin, offerId, storeId, store: (id = storeId) => t.run(ctx => ctx.db.get(id)), live, open, save, publish };
  }

  it.each(STORE_LANGUAGE_CODES)('saves and publishes localized defaults for %s', async code => {
    const f = await fixture(code);
    await f.save(normalizeCheckout(content, code));
    await f.publish();
    const published = await f.live();
    expect(published.store.language).toBe(code);
    expect(published.content.guarantee).toMatchObject(content.guarantee);
    expect(checkoutConfig(published)).toMatchObject({ secure: LOCALES[code].checkout.secure, paymentLocale: stripeLanguage(code) });
    expect(postLabels(published.content, code).paidTitle).toBe(LOCALES[code].post.paidTitle);
    expect(postPurchaseContent(published.content, code).postPurchaseBenefits.title).toBe(LOCALES[code].sections.postPurchaseBenefits.title);
  });

  it('saves unedited texts in English whatever language the editor showed them in', async () => {
    const f = await fixture('es', ['es', 'pl']);
    // What the editor sends for a Spanish offer: every default in Spanish, plus what the seller wrote.
    const form = normalizeCheckout({ ...content, postPurchaseVideo: { enabled: false, title: 'Mirá cómo funciona', url: '' } }, 'es');
    expect(form.postPurchaseBenefits.title).toBe(LOCALES.es.sections.postPurchaseBenefits.title);
    await f.save(form);
    const { draft } = await f.admin.query(api.offer_checkout.get, { offerId: f.offerId });
    expect(draft.postPurchaseBenefits.title).toBe(ENGLISH.sections.postPurchaseBenefits.title);
    expect(draft.postPurchaseVideo.title).toBe('Mirá cómo funciona');
    expect(draft.guarantee).toMatchObject(content.guarantee);
    // So a store of the offer in another language shows those texts in its own.
    await f.save(normalizeCheckout(content, 'es'));
    await f.open('pl', 'sklep');
    await f.publish();
    const published = await f.live('sklep');
    expect(published.store.language).toBe('pl');
    expect(checkoutConfig(published)).toMatchObject({ secure: LOCALES.pl.checkout.secure, pay: LOCALES.pl.checkout.pay, paymentLocale: 'pl' });
    expect(postPurchaseContent(published.content, 'pl').postPurchaseBenefits.title).toBe(LOCALES.pl.sections.postPurchaseBenefits.title);
  });

  it('keeps every store in its language: the content is written once and each store shows it in its own', async () => {
    const f = await fixture('es', ['es', 'pl']);
    await f.save(normalizeCheckout(content, 'es'));
    await f.publish();
    const before = await f.live();
    expect(checkoutConfig(before).secure).toBe(LOCALES.es.checkout.secure);
    const polish = await f.open('pl', 'sklep');
    // The quiz is written from the Spanish store: a draft from the Polish one is not saved.
    await expect(f.admin.mutation(api.quizzes.save, { storeId: polish, quiz: createQuizTemplate('Ebook') }))
      .rejects.toThrow('Este contenido se edita desde una tienda en español, el idioma original de la oferta. Esta tienda lo muestra traducido.');
    expect(await f.admin.query(api.landings.list, { storeId: polish })).toEqual([]);
    // The Polish store shows the offer's checkout: its fixed texts in Polish.
    const preview = await f.live('sklep');
    expect(preview.store.language).toBe('pl');
    expect(checkoutConfig(preview).secure).toBe(LOCALES.pl.checkout.secure);
    // A draft changes nothing; publishing it publishes it for every store, each in its language.
    await f.save(normalizeCheckout({ ...content, checkout: { showTimer: false }, guarantee: { enabled: true, text: '7 días.', days: 30 } }, 'es'));
    expect(await f.live()).toEqual(before);
    await f.publish();
    expect(await f.store()).toMatchObject({ language: 'es' });
    expect(await f.store(polish)).toMatchObject({ language: 'pl' });
    expect(await f.store(polish)).not.toHaveProperty('draftLanguage');
    const after = await f.live('sklep');
    expect(after.store.language).toBe('pl');
    expect(after.content.guarantee.days).toBe(30);
    expect(checkoutConfig(after)).toMatchObject({ secure: LOCALES.pl.checkout.secure, paymentLocale: 'pl', showTimer: false });
    const spanish = await f.live();
    expect(spanish.content.guarantee.days).toBe(30);
    expect(checkoutConfig(spanish)).toMatchObject({ secure: LOCALES.es.checkout.secure, paymentLocale: 'es', showTimer: false });
  });

  it('publishes the checkout of an offer without a landing for its stores in every language', async () => {
    const f = await fixture('en', ['en', 'lt']);
    await f.open('lt', 'parduotuve');
    await f.save(normalizeCheckout({ ...content, checkout: { showTrust: false } }, 'en'));
    expect(checkoutConfig(await f.live('parduotuve'))).toMatchObject({ pay: LOCALES.lt.checkout.pay, showTrust: true });
    // The checkout is the offer's: one publication reaches every store.
    await f.publish();
    expect(await f.store()).toMatchObject({ language: 'en' });
    const view = await f.live('parduotuve');
    expect(view).toMatchObject({ home: 'checkout', store: { language: 'lt' } });
    expect(checkoutConfig(view)).toMatchObject({ secure: LOCALES.lt.checkout.secure, pay: LOCALES.lt.checkout.pay, paymentLocale: 'lt', showTrust: false });
    expect(checkoutConfig(await f.live())).toMatchObject({ secure: LOCALES.en.checkout.secure, pay: LOCALES.en.checkout.pay, paymentLocale: 'en', showTrust: false });
  });
});

describe('a store is born in its language', () => {
  const order = {
    status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Tienda', buyer: { email: 'a@example.com', name: 'Ana' },
    currency: 'USD', total: 2700, charged: null, reviewReason: 'amount', paymentIntentId: '',
    items: [{ name: 'Ebook', role: 'main', price: 2700 }],
    deliveries: [{ productName: 'Ebook', title: 'PDF', url: 'https://files.example.com/book.pdf', kind: 'file', role: 'main' }],
  };
  async function create(language) {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const { storeId } = await openStore(admin, { name: 'Tienda', language, subdomain: 'tienda', main: { key: 'main', name: 'Ebook', price: 2700 } });
    return { t, admin, storeId };
  }

  it('cannot be created without one', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const offerId = await admin.mutation(api.offers.create, { name: 'Tienda', sourceLanguage: 'en' });
    const main = await admin.mutation(api.products.create, { offerId, ...product('Ebook', 'main') });
    const args = { offerId, subdomain: 'tienda', status: 'active', prices: [{ productId: main, price: 2700 }] };
    // The language is a required argument now: the validator refuses the call.
    await expect(admin.mutation(api.stores.create, args)).rejects.toThrow('language');
    await expect(admin.mutation(api.stores.create, { ...args, language: 'xx' })).rejects.toThrow();
    expect(await t.run(ctx => ctx.db.query('stores').collect())).toHaveLength(0);
    await admin.mutation(api.stores.create, { ...args, language: 'en' });
  });

  it.each(STORE_LANGUAGE_CODES)('%s: checkout, pop-ups, /oferta, /gracias, the purchase email, Stripe and the notices, without translating', async code => {
    const { t, admin, storeId } = await create(code);
    // The seller only opens the checkout: nothing was written, nothing was translated.
    await admin.mutation(api.stores.setDirectCheckout, { id: storeId, enabled: true });
    const live = await t.query(api.storefront.getCheckout, { subdomain: 'tienda' });
    expect(live.store.language).toBe(code);
    const locale = LOCALES[code];
    expect(checkoutConfig(live)).toMatchObject({ title: locale.checkout.title, pay: locale.checkout.pay, exitTitle: locale.checkout.exitTitle, noticeAge: locale.notice.noticeAge, paymentLocale: stripeLanguage(code) });
    expect(backPopupConfig(live)).toMatchObject({ modalTitle: locale.backPopup.modalTitle, finalDiscountText: locale.finalDiscount });
    expect(postLabels(live.content, live.store.language)).toMatchObject({ paidTitle: locale.post.paidTitle, supportTitle: locale.post.supportTitle });
    expect(live.content.activity.noticeRegion).toBe(locale.meta.noticeRegion.code);
    expect(normalizeCheckout(live.content, live.store.language).postPurchaseBenefits.title).toBe(locale.sections.postPurchaseBenefits.title);
    const { html, subject } = deliveryEmail({ ...order, presentation: { postLabels: live.content.postLabels ?? {}, language: live.store.language } });
    expect(html).toContain(`<html lang="${code}">`);
    expect(html).toContain(locale.post.paidTitle.replace(/'/g, '&#39;'));
    expect(subject).toBe(locale.post.emailSubject.replace('{tienda}', 'Tienda'));
  });

  it('lets an admin, and nobody else, open /gracias with a test purchase of the store', async () => {
    const { t, admin, storeId } = await create('pl');
    const sample = await admin.query(api.storefront.previewDelivery, { subdomain: 'tienda' });
    expect(sample).toMatchObject({ status: 'paid', storeName: 'Ebook', total: 2700, postPurchaseOffer: null, metaPixelIds: [], presentation: { language: 'pl' } });
    expect(sample.items).toEqual([{ name: 'Ebook', role: 'main', price: 2700 }]);
    expect(sample.deliveries).toEqual([{ title: 'PDF', url: 'https://files.example.com/main.pdf', productName: 'Ebook', role: 'main' }]);
    expect(postLabels(sample.presentation).paidTitle).toBe(LOCALES.pl.post.paidTitle);
    await expect(t.query(api.storefront.previewDelivery, { subdomain: 'tienda' })).rejects.toThrow();
    expect(await admin.query(api.storefront.previewDelivery, { subdomain: 'no-existe' })).toBeNull();
    // It is not a purchase: no order or transaction is created, and the public query does not know it.
    expect(await t.run(ctx => ctx.db.query('orders').collect())).toHaveLength(0);
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'preview' })).toBeNull();
    expect(storeId).toBeTruthy();
  });
});
