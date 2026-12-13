import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DownsellOfferView } from '../src/storefront/CheckoutPages.jsx';
import { api } from './api';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { CLASSIC_ACCENT } from '../shared/classic-design.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { BACK_POPUP_FIELDS, DOWNSELL_DEFAULTS, backPopupConfig, offerProductText, postLabels, purchaseText } from '../shared/purchase-copy.js';
import { createAdvancedQuizTemplate, createQuizTemplate, validateQuiz } from '../shared/quiz.js';
import { applyTexts, collectTexts } from '../shared/translate.js';
import { sourceKey } from '../shared/localize.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { LOCALES, defaultTexts } from '../shared/locales/index.js';
import { NOTICE_REGION_BY_LANGUAGE } from '../shared/landing-copy.js';
import { backend, signedIn, product, openStore, openCheckout, content, claudeReply } from './helpers';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// A fake translator: prefixes every text and keeps its placeholders, like the model is told to.
// `broken` makes every request fail, or the ones it picks by their number.
function mockClaude({ translate = text => `PT ${text}`, broken = false } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    const fails = typeof broken === 'function' ? broken(calls.length) : broken;
    calls.push(body);
    const items = JSON.parse(body.messages[0].content).map(({ index, text }) => ({ index, text: translate(text) }));
    return claudeReply(fails ? 'not json' : JSON.stringify({ items }));
  });
  return calls;
}
// Every text the translator was asked for.
const sent = calls => calls.flatMap(call => JSON.parse(call.messages[0].content));

// An offer written in Spanish and its Spanish store, selling at «tienda» with its checkout on its
// own. Every product has a file in each of these languages.
const LANGUAGES = ['es', 'pt', 'pl', 'lt', 'en'];
async function fixture(offer = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids } = await openStore(admin, { name: 'Tienda', language: 'es', languages: LANGUAGES, main: { key: 'main', name: 'Ebook', price: 2700 }, ...offer });
  await openCheckout(admin, storeId, 'tienda');
  return { t, admin, offerId, storeId, ids, main: ids.main };
}
// What the seller wrote in the checkout: the benefits of the post-purchase offer.
const benefit = (title, description = '') => ({ title, description, icon: 'check' });
const BENEFITS = { enabled: true, title: 'Qué vas a aprender', subtitle: 'Una guía práctica', items: [benefit('Presupuesto'), benefit('Ahorro', 'Sin planillas')] };
const written = { ...content, postPurchaseBenefits: BENEFITS };
// What the checkout's editor sends: its defaults in Spanish, plus what the seller wrote.
const form = (draft = written) => normalizeCheckout(draft, 'es');
const save = (f, draft) => f.admin.mutation(api.offer_checkout.saveDraft, { offerId: f.offerId, content: form(draft) });
const publish = async (f, draft) => { await save(f, draft); await f.admin.mutation(api.offer_checkout.publish, { offerId: f.offerId }); };
// The quiz of the offer, written from its Spanish store and published for every store.
const publishQuiz = async (f, quiz) => {
  await f.admin.mutation(api.quizzes.save, { storeId: f.storeId, quiz });
  await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
};
const quizOf = (f, subdomain) => f.t.query(api.quizzes.publicConfig, { subdomain });
// Another store of the offer, selling at «tienda-<language>» once its products are translated.
const open = async (f, language, extra = {}) => {
  const id = await f.admin.mutation(api.stores.create, { offerId: f.offerId, language, status: 'active', subdomain: `tienda-${language}`, prices: [{ productId: f.main, price: 2700 }], ...extra });
  await openCheckout(f.admin, id);
  return id;
};
const status = async (f, language = 'pt') => (await f.admin.query(api.translations.status, { offerId: f.offerId })).languages.find(row => row.language === language);
const list = (f, language = 'pt') => f.admin.query(api.translations.list, { offerId: f.offerId, language });
const row = async (f, source, language = 'pt') => (await list(f, language)).texts.find(item => item.source === source);
const translate = (f, language = 'pt') => f.admin.action(api.translations.translatePending, { offerId: f.offerId, language });
const saveText = (f, key, text, language = 'pt') => f.admin.mutation(api.translations.saveText, { offerId: f.offerId, language, key, text });
const setMedia = (f, key, url, language = 'pt') => f.admin.mutation(api.translations.setMedia, { offerId: f.offerId, language, key, url });
const checkout = (f, subdomain) => f.t.query(api.storefront.getCheckout, { subdomain });
// The benefits of the post-purchase offer as a store shows them.
const benefits = async (f, subdomain) => (await checkout(f, subdomain)).content.postPurchaseBenefits;

const PAY = 'Comprar por {importe}';
const FINAL = 'Antes {porcentaje}%, ahora {porcentajeFinal}% en {producto}.';

describe('which texts are translated', () => {
  it('leaves IDs, URLs, colors, rules and enums alone and keeps placeholders', () => {
    const quiz = createAdvancedQuizTemplate('Guía');
    quiz.identity.logoUrl = 'https://cdn.example.com/logo.png';
    const paths = collectTexts(quiz).map(item => item.path.join('.'));
    expect(paths).toContain('identity.backText');
    expect(paths.some(path => /\.(id|type|ref|operator|op|mode|tone|layout|imageLayout|color|background|textColor|logoUrl|icon)$/.test(path))).toBe(false);
    expect(paths.some(path => /conditions\.\d+\.value$/.test(path))).toBe(false);

    const found = [{ path: ['a'], text: '{nombre} compró' }, { path: ['b'], text: 'Hola' }];
    const { document, kept } = applyTexts({ a: '{nombre} compró', b: 'Hola' }, found, ['{name} bought', 'Hello']);
    expect(document).toEqual({ a: '{nombre} compró', b: 'Hello' });
    expect(kept).toBe(1);
  });
});

describe('a store in another language', () => {
  it('shows the checkout and the downsell pop-up translated, and the texts nobody rewrote in its own language', async () => {
    const VIDEO = 'https://cdn.example.com/oferta.mp4', TERMS = 'https://example.com/terminos';
    const f = await fixture({ downsell: { ...DOWNSELL_DEFAULTS, enabled: true, percent: 20, pageTitle: 'Oferta de la tienda' } });
    await publish(f, { ...written, checkout: { showTimer: false }, postPurchaseVideo: { enabled: true, title: 'Mirá cómo funciona', url: VIDEO }, footer: { brandName: 'Finanzas claras', termsUrl: TERMS, privacyUrl: '' } });
    const pt = await open(f, 'pt');
    // No translated main product yet. The market is not public.
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    const before = await status(f);
    expect(before).toMatchObject({ language: 'pt', stores: 1 });
    // Every text, plus the product, which has no name or description in Portuguese.
    expect(before.pending).toBe(before.texts + 1);

    const calls = mockClaude();
    expect(await translate(f)).toEqual({ translated: before.texts + 2, kept: 0 });
    // Only what the seller wrote reaches the translator. The fixed texts of the purchase pages are
    // not in it, and neither are the guarantee, told with its days, or the downsell pop-up.
    expect(sent(calls).map(item => item.text).sort()).toEqual([
      'Qué vas a aprender', 'Una guía práctica', 'Presupuesto', 'Ahorro', 'Sin planillas',
      'Mirá cómo funciona', 'Finanzas claras',
      'Ebook', 'Descripción de Ebook',
    ].sort());
    expect(calls[0].system).toContain('portugués de Brasil');
    // Translations run on Opus; the writing assistants' ANTHROPIC_MODEL doesn't change it.
    expect(calls[0].model).toBe('claude-opus-5-5');
    expect(calls[0].output_config.effort).toBe('medium');
    expect(await status(f)).toEqual({ ...before, pending: 0, pendingProducts: 0 });
    expect((await list(f)).texts.every(item => item.text === `PT ${item.source}` && !item.manual)).toBe(true);

    const view = await checkout(f, 'tienda-pt');
    expect(view.store).toMatchObject({ language: 'pt', name: 'PT Finanzas claras' });
    expect(view.content.postPurchaseBenefits).toMatchObject({ title: 'PT Qué vas a aprender', subtitle: 'PT Una guía práctica' });
    expect(view.content.postPurchaseBenefits.items).toEqual([benefit('PT Presupuesto'), benefit('PT Ahorro', 'PT Sin planillas')]);
    expect(view.content.postPurchaseVideo).toMatchObject({ enabled: true, title: 'PT Mirá cómo funciona', url: VIDEO });
    expect(view.content.footer).toEqual({ brandName: 'PT Finanzas claras', termsUrl: TERMS, privacyUrl: '' });
    expect(view.content.style.accentColor).toBe(CLASSIC_ACCENT);
    // The draft a seller previews as the Portuguese store shows it gets the same translation.
    const preview = await f.admin.query(api.offer_checkout.preview, { offerId: f.offerId, storeId: pt });
    expect(new Map(preview.texts).get(sourceKey('Presupuesto'))).toBe('PT Presupuesto');

    expect(checkoutConfig(view)).toMatchObject({ pay: LOCALES.pt.checkout.pay, upsellTitle: LOCALES.pt.checkout.upsellTitle, secure: LOCALES.pt.checkout.secure, title: LOCALES.pt.checkout.title, paymentLocale: 'pt', showTimer: false });
    const popup = backPopupConfig(view);
    expect(popup).toEqual(defaultTexts('backPopup', 'pt'));
    expect(purchaseText(popup, 'finalDiscountText', { porcentaje: 20, porcentajeFinal: 30, producto: 'Guía' })).not.toContain('{porcentaje');
    expect(postLabels(view.content, view.store.language).paidTitle).toBe(LOCALES.pt.post.paidTitle);

    // The store in the offer's language keeps the original, with its defaults in Spanish.
    const spanish = await checkout(f, 'tienda');
    expect(spanish.content.postPurchaseBenefits).toMatchObject(BENEFITS);
    expect(spanish.content.postPurchaseVideo.title).toBe('Mirá cómo funciona');
    expect(spanish.store.name).toBe('Finanzas claras');
    expect(checkoutConfig(spanish)).toMatchObject({ ...defaultTexts('checkout', 'es'), paymentLocale: 'es' });
    expect(backPopupConfig(spanish)).toEqual(defaultTexts('backPopup', 'es'));
    expect(spanish.offer.main.name).toBe('Ebook');
    expect(await list(f, 'es')).toBeNull();
  });

  it('shows the names and descriptions of the products translated, on /oferta too', async () => {
    const f = await fixture({
      bonuses: [{ key: 'bonus', name: 'Cuaderno de ejercicios' }],
      // A name the seller already wrote in Portuguese is theirs.
      upsells: [{ key: 'extra', name: 'Plan de 30 días', price: 900, texts: { pt: { name: 'Plano de 30 dias' } } }],
      downsell: { ...DOWNSELL_DEFAULTS, enabled: true, percent: 20, pageTitle: 'Oferta de la tienda' },
    });
    await publish(f);
    await open(f, 'pt', { prices: [{ productId: f.main, price: 2700 }, { productId: f.ids.extra, price: 900 }] });
    const { texts, pending } = await status(f);
    expect(pending).toBe(texts + 3);
    const calls = mockClaude();
    await translate(f);
    // The texts belong to the products, in the language they were translated to, each with the
    // original it came from: when that original changes, it is asked for again.
    const saved = key => f.t.run(async ctx => (await ctx.db.get(f.ids[key])).texts);
    expect(await saved('main')).toEqual({ pt: { name: 'PT Ebook', description: 'PT Descripción de Ebook', source: { name: 'Ebook', description: 'Descripción de Ebook' } } });
    expect(await saved('bonus')).toEqual({ pt: { name: 'PT Cuaderno de ejercicios', description: 'PT Descripción de Cuaderno de ejercicios', source: { name: 'Cuaderno de ejercicios', description: 'Descripción de Cuaderno de ejercicios' } } });
    // The name the seller wrote in Portuguese is theirs: only the description came from the translator.
    expect(await saved('extra')).toEqual({ pt: { name: 'Plano de 30 dias', description: 'PT Descripción de Plan de 30 días', source: { description: 'Descripción de Plan de 30 días' } } });
    expect(sent(calls).filter(item => item.productTitle).map(item => item.text).sort()).toEqual(['Cuaderno de ejercicios', 'Ebook']);
    expect(calls[0].system).toContain('productTitle');

    const view = await checkout(f, 'tienda-pt');
    const copy = backPopupConfig(view);
    expect(copy).toEqual(defaultTexts('backPopup', 'pt'));
    expect(JSON.stringify(calls.map(call => call.messages))).not.toContain(BACK_POPUP_FIELDS.modalTitle.value);
    expect(purchaseText(copy, 'promoApplied', { codigo: 'ATENEO_DISC' })).toBe('Código promocional aplicado · ATENEO_DISC');
    expect(offerProductText(view.offer.main, view.content)).toEqual({ name: 'PT Ebook', description: 'PT Descripción de Ebook' });
    expect(offerProductText(view.offer.bonuses[0], view.content).name).toBe('PT Cuaderno de ejercicios');
    expect(view.offer.upsells[0]).toMatchObject({ name: 'Plano de 30 dias', price: 900 });
    const html = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(DownsellOfferView, { view, preview: true, previewFinal: true })));
    for (const text of [copy.pageTitle, copy.pageDecline, copy.finalTitle, copy.finalAccept, copy.finalDecline,
      'PT Ebook', 'PT Descripción de Ebook', 'PT Cuaderno de ejercicios']) {
      expect(html).toContain(text);
    }
    expect(view.content).not.toHaveProperty('offerProducts');
    expect(view.offer.main.price).toBe(2700);
    expect(postLabels(view.content, view.store.language).videoError).toBe(defaultTexts('postLabels', 'pt').videoError);
    // The Spanish store keeps the base texts; a new main product is pending until it is translated.
    const spanish = await checkout(f, 'tienda');
    expect(spanish.offer.main).toMatchObject({ name: 'Ebook', description: 'Descripción de Ebook' });
    expect(spanish.offer.upsells[0].name).toBe('Plan de 30 días');
    const stores = (await f.admin.query(api.stores.list, {})).map(store => store._id);
    for (const id of stores) await f.admin.mutation(api.stores.setStatus, { id, status: 'draft' });
    await f.admin.mutation(api.products.remove, { id: f.main });
    const other = await f.admin.mutation(api.products.create, { offerId: f.offerId, ...product('Otra guía', 'otra', 'main', LANGUAGES) });
    for (const id of stores) {
      await f.admin.mutation(api.stores.setPrices, { id, prices: [{ productId: other, price: 2700 }] });
      await f.admin.mutation(api.stores.setStatus, { id, status: 'active' });
    }
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    expect((await status(f)).pending).toBe(1);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 2, kept: 0 });
    expect(sent(calls).map(item => item.text)).toEqual(['Otra guía', 'Descripción de Otra guía']);
    expect((await checkout(f, 'tienda-pt')).offer.main.name).toBe('PT Otra guía');
  });

  it('asks again for a product whose original changed, and never replaces what the seller wrote for a language', async () => {
    const f = await fixture({ bonuses: [{ key: 'bonus', name: 'Cuaderno' }] });
    await publish(f);
    await open(f, 'pt');
    const calls = mockClaude();
    await translate(f);
    expect((await status(f)).pending).toBe(0);
    // The product form sends every field back, the texts of each language included.
    const edit = async (id, change) => {
      const { _id, _creationTime, offerId, position, ...saved } = await f.admin.query(api.products.get, { id });
      await f.admin.mutation(api.products.update, { id, ...saved, ...change(saved) });
    };
    // The seller rewrites the Portuguese name of the bonus, and saves the main product without touching its translation.
    await edit(f.ids.bonus, saved => ({ texts: { ...saved.texts, pt: { ...saved.texts.pt, name: 'Caderno do vendedor' } } }));
    await edit(f.main, () => ({ featured: true }));
    expect((await status(f)).pending).toBe(0);

    // Both are renamed in the original: only the translated name is asked for again.
    await edit(f.main, () => ({ name: 'Ebook renovado' }));
    await edit(f.ids.bonus, () => ({ name: 'Cuaderno nuevo' }));
    expect((await checkout(f, 'tienda')).offer.main.name).toBe('Ebook renovado');
    expect((await status(f)).pending).toBe(1);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls).map(item => item.text)).toEqual(['Ebook renovado']);
    const view = await checkout(f, 'tienda-pt');
    expect(view.offer.main).toMatchObject({ name: 'PT Ebook renovado', description: 'PT Descripción de Ebook' });
    expect(view.offer.bonuses[0].name).toBe('Caderno do vendedor');
    expect((await status(f)).pending).toBe(0);

    // The same for its description.
    await edit(f.main, () => ({ description: 'Una guía nueva' }));
    expect((await status(f)).pending).toBe(1);
    calls.length = 0;
    await translate(f);
    expect(sent(calls).map(item => item.text)).toEqual(['Una guía nueva']);
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ name: 'PT Ebook renovado', description: 'PT Una guía nueva' });
  });

  it('shows the quiz translated, with the same steps, options and rules', async () => {
    const f = await fixture();
    const quiz = createAdvancedQuizTemplate('Guía');
    await f.admin.mutation(api.quizzes.save, { storeId: f.storeId, subdomain: 'tienda', quiz });
    await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
    const pt = await open(f, 'pt');
    mockClaude();
    expect((await translate(f)).kept).toBe(0);
    const translated = await f.t.query(api.quizzes.publicConfig, { subdomain: 'tienda-pt' });
    expect(validateQuiz(translated)).toEqual([]);
    expect(translated.steps.map(s => [s.id, s.type, s.options?.map(o => o.id)])).toEqual(quiz.steps.map(s => [s.id, s.type, s.options?.map(o => o.id)]));
    expect(translated.steps[0].title).toBe(`PT ${quiz.steps[0].title}`);
    expect(translated.steps[1].options.map(option => option.label)).toEqual(quiz.steps[1].options.map(option => `PT ${option.label}`));
    expect(translated.identity.color).toBe(quiz.identity.color);
    expect(translated.calculations.map(c => [c.id, c.expression])).toEqual(quiz.calculations.map(c => [c.id, c.expression]));
    // The draft a seller previews from the Portuguese store is the translated one too.
    expect((await f.admin.query(api.quizzes.get, { storeId: pt })).preview.steps[0].title).toBe(`PT ${quiz.steps[0].title}`);
    // The Spanish store shows the quiz as written.
    expect((await f.t.query(api.quizzes.publicConfig, { subdomain: 'tienda' })).steps[0].title).toBe(quiz.steps[0].title);
    expect(await status(f)).toMatchObject({ pending: 0 });
  });

  it('splits a long offer in several requests, and saves nothing when one of them fails', async () => {
    const f = await fixture();
    const quiz = createQuizTemplate('Guía');
    const faq = Array.from({ length: 20 }, (_, index) => ({ title: `¿Pregunta ${index}?`, text: `Respuesta ${index}.` }));
    quiz.results[0].blocks.find(block => block.type === 'faq').items = faq;
    await publishQuiz(f, quiz);
    await publish(f);
    await open(f, 'pt');
    const before = [await status(f), await list(f)];
    expect(before[0].texts).toBeGreaterThan(120);
    const failed = mockClaude({ broken: call => call === 1 });
    await expect(translate(f)).rejects.toThrow('No se pudo traducir. Volvé a intentar en unos minutos; nada cambió.');
    expect(failed).toHaveLength(2);
    expect([await status(f), await list(f)]).toEqual(before);
    expect((await f.t.run(ctx => ctx.db.get(f.main))).texts).toBeUndefined();
    const calls = mockClaude();
    expect(await translate(f)).toEqual({ translated: before[0].texts + 2, kept: 0 });
    // Each request numbers its own texts from zero.
    expect(calls.map(call => JSON.parse(call.messages[0].content).map(item => item.index))).toEqual([[...Array(120).keys()], [...Array(before[0].texts + 2 - 120).keys()]]);
    expect((await list(f)).texts.every(item => item.text === `PT ${item.source}`)).toBe(true);
    expect((await quizOf(f, 'tienda-pt')).results[0].blocks.find(block => block.type === 'faq').items).toEqual(faq.map(item => ({ title: `PT ${item.title}`, text: `PT ${item.text}` })));
    expect((await benefits(f, 'tienda-pt')).items[0].title).toBe('PT Presupuesto');
    expect((await checkout(f, 'tienda-pt')).offer.main.name).toBe('PT Ebook');
  });

  it('asks the translator only for what is pending after the original changes', async () => {
    const f = await fixture();
    await publish(f);
    const pt = await open(f, 'pt');
    mockClaude();
    await translate(f);
    const before = await status(f);
    expect(before.pending).toBe(0);

    // One text of the original is rewritten and saved.
    await save(f, { ...written, postPurchaseBenefits: { ...BENEFITS, title: 'Qué vas a aprender desde cero' } });
    // The text it replaces is still live, with its translation.
    expect(await status(f)).toEqual({ ...before, texts: before.texts + 1, pending: 1 });
    const calls = mockClaude({ translate: text => `NOVO ${text}` });
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: 'Qué vas a aprender desde cero' }]);
    // The draft previewed from the Portuguese store has it; buyers still read the live one.
    const draft = new Map((await f.admin.query(api.offer_checkout.preview, { offerId: f.offerId, storeId: pt })).texts);
    expect(draft.get(sourceKey('Qué vas a aprender desde cero'))).toBe('NOVO Qué vas a aprender desde cero');
    expect(draft.get(sourceKey('Una guía práctica'))).toBe('PT Una guía práctica');
    expect((await benefits(f, 'tienda-pt')).title).toBe('PT Qué vas a aprender');
    // Nothing is left to translate: the translator is not called again.
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    await f.admin.mutation(api.offer_checkout.publish, { offerId: f.offerId });
    expect(await benefits(f, 'tienda-pt')).toMatchObject({ title: 'NOVO Qué vas a aprender desde cero', subtitle: 'PT Una guía práctica' });
    expect(await status(f)).toEqual(before);
  });

  it('keeps a translation the seller wrote, shows it to buyers and asks for the text again once it is removed', async () => {
    const f = await fixture();
    const quiz = createQuizTemplate('Guía');
    const TITLE = quiz.steps[0].title;
    quiz.steps[1].title = PAY;
    await publishQuiz(f, quiz);
    await open(f, 'pt');
    await f.admin.mutation(api.products.setTexts, { id: f.main, language: 'pt', name: 'Livro', description: 'Livro digital' });
    const shown = async subdomain => (await quizOf(f, subdomain)).steps.slice(0, 2).map(step => step.title);
    const pending = (await status(f)).pending;
    const pay = await row(f, PAY);
    expect(pay).toEqual({ key: sourceKey(PAY), source: PAY, manual: false });
    // It must keep the markers of the original.
    await expect(saveText(f, pay.key, 'Leve agora')).rejects.toThrow('La traducción tiene que conservar los marcadores');
    await expect(saveText(f, pay.key, 'Leve por {valor}')).rejects.toThrow('La traducción tiene que conservar los marcadores');
    await expect(saveText(f, 'no-such-key', 'Olá')).rejects.toThrow('Ese texto ya no está en la oferta. Recargá la página.');
    await expect(saveText(f, pay.key, 'Comprar ya por {importe}', 'es')).rejects.toThrow('idioma original');
    expect((await status(f)).pending).toBe(pending);
    await saveText(f, pay.key, ' Leve por {importe} ');
    expect(await row(f, PAY)).toEqual({ ...pay, text: 'Leve por {importe}', manual: true });
    expect((await status(f)).pending).toBe(pending - 1);
    expect(await shown('tienda-pt')).toEqual([TITLE, 'Leve por {importe}']);
    expect(await shown('tienda')).toEqual([TITLE, PAY]);

    // Translating the rest does not touch it.
    const calls = mockClaude();
    await translate(f);
    expect(sent(calls).map(item => item.text)).not.toContain(PAY);
    expect(await row(f, PAY)).toMatchObject({ text: 'Leve por {importe}', manual: true });
    // A text the model translated can be rewritten by hand, and stays.
    const title = await row(f, TITLE);
    expect(title).toMatchObject({ text: `PT ${TITLE}`, manual: false });
    await saveText(f, title.key, 'Seu plano personalizado');
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    expect(await shown('tienda-pt')).toEqual(['Seu plano personalizado', 'Leve por {importe}']);

    // Removing it leaves the text pending, shown as written until it is translated again.
    await saveText(f, pay.key, '');
    expect(await row(f, PAY)).toEqual(pay);
    expect((await status(f)).pending).toBe(1);
    expect(await shown('tienda-pt')).toEqual(['Seu plano personalizado', PAY]);
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: PAY }]);
    expect(await shown('tienda-pt')).toEqual(['Seu plano personalizado', `PT ${PAY}`]);
  });

  it('keeps the translations of the items of the original when they are reordered', async () => {
    const f = await fixture();
    const items = [benefit('Presupuesto', 'Sin planillas'), benefit('Ahorro', 'Un fondo de emergencia'), benefit('Inversión', 'Paso a paso')];
    const draft = { ...written, postPurchaseBenefits: { ...BENEFITS, items } };
    await publish(f, draft);
    await open(f, 'pt');
    mockClaude();
    await translate(f);
    const before = await status(f);
    const calls = mockClaude({ translate: text => `OUTRO ${text}` });
    await publish(f, { ...draft, postPurchaseBenefits: { ...BENEFITS, items: [items[2], items[0], items[1]] } });
    expect(await status(f)).toEqual(before);
    expect(before.pending).toBe(0);
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    expect((await benefits(f, 'tienda-pt')).items).toEqual([items[2], items[0], items[1]].map(item => benefit(`PT ${item.title}`, `PT ${item.description}`)));
  });

  it('shows the image and the video loaded for its language in place of the original ones', async () => {
    const IMAGE = 'https://cdn.example.com/logo-es.png', VIDEO = 'https://cdn.example.com/oferta-es.mp4';
    const f = await fixture({ downsell: { ...DOWNSELL_DEFAULTS, enabled: true, percent: 20, videoUrl: VIDEO } });
    const quiz = createQuizTemplate('Guía');
    const TITLE = quiz.steps[0].title;
    quiz.identity.logoUrl = IMAGE;
    await publishQuiz(f, quiz);
    await open(f, 'pt');
    await f.admin.mutation(api.products.setTexts, { id: f.main, language: 'pt', name: 'Livro', description: 'Livro digital' });
    const media = [{ key: sourceKey(VIDEO), source: VIDEO, kind: 'video' }, { key: sourceKey(IMAGE), source: IMAGE, kind: 'image' }];
    expect((await list(f)).media).toEqual(media);
    await expect(setMedia(f, 'no-such-key', 'https://cdn.example.com/logo-pt.png')).rejects.toThrow('Ese medio ya no está en la oferta');
    await expect(setMedia(f, sourceKey(IMAGE), 'logo-pt.png')).rejects.toThrow('ingresá un link válido');
    await expect(setMedia(f, sourceKey(IMAGE), 'https://cdn.example.com/logo-pt.png', 'es')).rejects.toThrow('idioma original');
    await setMedia(f, sourceKey(IMAGE), 'https://cdn.example.com/logo-pt.png');
    await setMedia(f, sourceKey(VIDEO), 'https://cdn.example.com/oferta-pt.mp4');
    expect((await list(f)).media).toEqual([{ ...media[0], url: 'https://cdn.example.com/oferta-pt.mp4' }, { ...media[1], url: 'https://cdn.example.com/logo-pt.png' }]);
    expect((await quizOf(f, 'tienda-pt')).identity.logoUrl).toBe('https://cdn.example.com/logo-pt.png');
    expect((await checkout(f, 'tienda-pt')).downsell.videoUrl).toBe('https://cdn.example.com/oferta-pt.mp4');
    // The texts are still to translate: a language's media do not wait for them.
    expect((await quizOf(f, 'tienda-pt')).steps[0].title).toBe(TITLE);
    expect((await quizOf(f, 'tienda')).identity.logoUrl).toBe(IMAGE);
    expect((await checkout(f, 'tienda')).downsell.videoUrl).toBe(VIDEO);
    // Translating leaves them, and an empty one goes back to the original.
    mockClaude();
    await translate(f);
    const look = async () => { const shown = await quizOf(f, 'tienda-pt'); return { title: shown.steps[0].title, logoUrl: shown.identity.logoUrl }; };
    expect(await look()).toEqual({ title: `PT ${TITLE}`, logoUrl: 'https://cdn.example.com/logo-pt.png' });
    await setMedia(f, sourceKey(IMAGE), '');
    await setMedia(f, sourceKey(VIDEO), ' ');
    expect((await list(f)).media).toEqual(media);
    expect(await look()).toEqual({ title: `PT ${TITLE}`, logoUrl: IMAGE });
    expect((await checkout(f, 'tienda-pt')).downsell.videoUrl).toBe(VIDEO);
  });

  it('needs ANTHROPIC_API_KEY, and changes nothing when the provider fails', async () => {
    const f = await fixture();
    await publishQuiz(f, createQuizTemplate('Guía'));
    await publish(f);
    await open(f, 'pt');
    const before = [await status(f), await list(f), await quizOf(f, 'tienda-pt'), await checkout(f, 'tienda-pt')];
    mockClaude({ broken: true });
    await expect(translate(f)).rejects.toThrow('No se pudo traducir. Volvé a intentar en unos minutos; nada cambió.');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    await expect(translate(f)).rejects.toThrow('La traducción todavía no está habilitada: falta configurar ANTHROPIC_API_KEY en Convex.');
    expect([await status(f), await list(f), await quizOf(f, 'tienda-pt'), await checkout(f, 'tienda-pt')]).toEqual(before);
    expect(before[0].pending).toBeGreaterThan(0);
    expect((await f.t.run(ctx => ctx.db.get(f.main))).texts).toBeUndefined();
  });

  it('keeps the original of a text whose markers the translation changed, and counts it', async () => {
    const f = await fixture();
    const quiz = createQuizTemplate('Guía');
    const TITLE = quiz.steps[0].title;
    Object.assign(quiz.steps[1], { title: PAY, description: FINAL });
    await publishQuiz(f, quiz);
    await open(f, 'pt');
    const { pending } = await status(f);
    // One marker dropped, one renamed.
    const calls = mockClaude({ translate: text => text === PAY ? 'Leve agora' : text === FINAL ? 'Antes {percentual}%, agora {porcentajeFinal}% em {producto}.' : `PT ${text}` });
    // The product counts once as pending and brings two texts: its name and its description.
    expect(await translate(f)).toEqual({ translated: pending + 1 - 2, kept: 2 });
    expect(await row(f, PAY)).toMatchObject({ text: PAY, manual: false });
    expect(await row(f, FINAL)).toMatchObject({ text: FINAL, manual: false });
    const shown = await quizOf(f, 'tienda-pt');
    expect(shown.steps[1]).toMatchObject({ title: PAY, description: FINAL });
    expect(shown.steps[0].title).toBe(`PT ${TITLE}`);
    // They stay as written and are not asked for again.
    expect((await status(f)).pending).toBe(0);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
  });

  it('lets only an admin read, write and run the translation of an offer', async () => {
    const f = await fixture();
    await publish(f, { ...written, postPurchaseVideo: { enabled: true, title: 'Mirá cómo funciona', url: 'https://cdn.example.com/oferta.mp4' } });
    await open(f, 'pt');
    const before = [await status(f), await list(f)];
    const calls = mockClaude();
    const stranger = await signedIn(f.t, 'stranger@example.com');
    const args = { offerId: f.offerId, language: 'pt' };
    for (const client of [f.t, stranger]) {
      for (const call of [
        () => client.query(api.translations.status, { offerId: f.offerId }),
        () => client.query(api.translations.list, args),
        () => client.mutation(api.translations.saveText, { ...args, key: sourceKey('Presupuesto'), text: 'Orçamento' }),
        () => client.mutation(api.translations.setMedia, { ...args, key: sourceKey('https://cdn.example.com/oferta.mp4'), url: 'https://cdn.example.com/otro.mp4' }),
        () => client.action(api.translations.translatePending, args),
      ]) await expect(call()).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
    expect([await status(f), await list(f)]).toEqual(before);
    expect(await f.t.run(ctx => ctx.db.query('translations').collect())).toEqual([]);
  });
});

describe('the prompt of each language', () => {
  it('adds the rule of the target language to the prompt, only for that language', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pl');
    await open(f, 'pt');
    const calls = mockClaude({ translate: text => `PL ${text}` });
    await translate(f, 'pl');
    const polish = await checkout(f, 'tienda-pl');
    expect((await benefits(f, 'tienda-pl')).title).toBe('PL Qué vas a aprender');
    // Stripe's form follows the language of the store.
    expect(checkoutConfig(polish).paymentLocale).toBe('pl');
    expect(calls[0].system).toContain('polaco');
    expect(calls[0].system).toContain('«{nombre} kupuje e-booka»');
    calls.length = 0;
    await translate(f, 'pt');
    expect(calls[0].system).not.toContain('kupuje');
    // Each language has its own translation.
    expect((await benefits(f, 'tienda-pl')).title).toBe('PL Qué vas a aprender');
    expect((await status(f, 'pl')).pending).toBe(0);
  });

  it('translates to Lithuanian on the translation model, with the Stripe form in Lithuanian too', async () => {
    const f = await fixture();
    vi.stubEnv('ANTHROPIC_MODEL', 'claude-sonnet-5-5');
    await publish(f);
    await open(f, 'lt');
    await open(f, 'en');
    const calls = mockClaude({ translate: text => `LT ${text}` });
    await translate(f, 'lt');
    expect((await benefits(f, 'tienda-lt')).title).toBe('LT Qué vas a aprender');
    expect(checkoutConfig(await checkout(f, 'tienda-lt')).paymentLocale).toBe('lt');
    expect(calls[0].system).toContain('lituano');
    expect(calls[0].system).toContain('nominativo');
    expect(calls.every(call => call.model === 'claude-opus-5-5')).toBe(true);
    vi.stubEnv('ANTHROPIC_TRANSLATION_MODEL', 'claude-fable-5-2');
    const again = mockClaude({ translate: text => `EN ${text}` });
    await translate(f, 'en');
    expect(again[0].model).toBe('claude-fable-5-2');
    expect(again[0].system).toContain('inglés de Estados Unidos');
    expect(checkoutConfig(await checkout(f, 'tienda-en')).paymentLocale).toBe('en');
  });
});

describe('purchase notices follow the language of the store', () => {
  it('has a region for every language the translator offers', () => {
    expect(Object.keys(NOTICE_REGION_BY_LANGUAGE).sort()).toEqual([...STORE_LANGUAGE_CODES].sort());
    expect(NOTICE_REGION_BY_LANGUAGE).toMatchObject({ en: 'en', es: 'es', pt: 'br', lt: 'lt' });
  });

  it('shows them from where the language of each store is spoken', async () => {
    const f = await fixture();
    await publish(f);
    mockClaude();
    for (const language of ['pt', 'en']) { await open(f, language); await translate(f, language); }
    for (const [subdomain, region] of [['tienda', 'es'], ['tienda-pt', 'br'], ['tienda-en', 'en']]) {
      expect((await checkout(f, subdomain)).content.activity.noticeRegion, subdomain).toBe(region);
    }
  });
});
