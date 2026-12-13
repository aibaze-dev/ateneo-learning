import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DownsellOfferView } from '../src/storefront/CheckoutPages.jsx';
import { api } from './api';
import { normalizeContent } from '../src/templates/content.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { BACK_POPUP_FIELDS, DOWNSELL_DEFAULTS, backPopupConfig, offerProductText, postLabels, purchaseText } from '../shared/purchase-copy.js';
import { createAdvancedQuizTemplate, validateQuiz } from '../shared/quiz.js';
import { applyTexts, collectTexts } from '../shared/translate.js';
import { sourceKey } from '../shared/localize.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { LOCALES, defaultTexts, tieContent } from '../shared/locales/index.js';
import { NOTICE_REGION_BY_LANGUAGE } from '../shared/landing-copy.js';
import { backend, signedIn, product, openStore, content, claudeReply } from './helpers';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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

// An offer written in Spanish and its Spanish store, which takes the address «tienda» with its
// first save. Every product has a file in each of these languages.
const LANGUAGES = ['es', 'pt', 'pl', 'lt', 'en'];
async function fixture(offer = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids } = await openStore(admin, { name: 'Tienda', language: 'es', languages: LANGUAGES, main: { key: 'main', name: 'Ebook', price: 2700 }, ...offer });
  return { t, admin, offerId, storeId, ids, main: ids.main };
}
// What the editor of the Spanish store sends: its defaults in Spanish, plus what the seller wrote.
const form = (draft = content) => normalizeContent(draft, 'es');
const save = (f, draft) => f.admin.mutation(api.landings.saveDraft, { storeId: f.storeId, subdomain: 'tienda', template: 'classic', draft: form(draft) });
const publish = async (f, draft) => { await save(f, draft); await f.admin.mutation(api.landings.publish, { storeId: f.storeId }); };
// Another store of the offer, live at «tienda-<language>».
const open = (f, language, extra = {}) => f.admin.mutation(api.stores.create, { offerId: f.offerId, language, currency: 'usd', status: 'active', subdomain: `tienda-${language}`, prices: [{ productId: f.main, price: 2700 }], ...extra });
const status = async (f, language = 'pt') => (await f.admin.query(api.translations.status, { offerId: f.offerId })).languages.find(row => row.language === language);
const list = (f, language = 'pt') => f.admin.query(api.translations.list, { offerId: f.offerId, language });
const row = async (f, source, language = 'pt') => (await list(f, language)).texts.find(item => item.source === source);
const translate = (f, language = 'pt') => f.admin.action(api.translations.translatePending, { offerId: f.offerId, language });
const saveText = (f, key, text, language = 'pt') => f.admin.mutation(api.translations.saveText, { offerId: f.offerId, language, key, text });
const setMedia = (f, key, url, language = 'pt') => f.admin.mutation(api.translations.setMedia, { offerId: f.offerId, language, key, url });
const home = async (f, subdomain) => (await f.t.query(api.storefront.getHome, { subdomain })).view;
const checkout = (f, subdomain) => f.t.query(api.storefront.getCheckout, { subdomain });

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
  it('shows the landing, the checkout and the downsell pop-up translated, and the texts nobody rewrote in its own language', async () => {
    const f = await fixture({ downsell: { ...DOWNSELL_DEFAULTS, enabled: true, percent: 20, pageTitle: 'Oferta de la tienda' } });
    await publish(f, { ...content, hero: { ...content.hero, imageUrl: 'https://cdn.example.com/hero.png' }, checkout: { pay: PAY, upsellTitle: 'Sumá estos extras' }, backPopup: { pageDecline: 'Seguir sin el descuento', finalDiscountText: FINAL } });
    const pt = await open(f, 'pt');
    // Nothing is translated yet: the Portuguese store shows the offer as it was written.
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe('Aprendé a invertir');
    const before = await status(f);
    expect(before).toMatchObject({ language: 'pt', stores: 1 });
    // Every text, plus the product, which has no name or description in Portuguese.
    expect(before.pending).toBe(before.texts + 1);

    const calls = mockClaude();
    expect(await translate(f)).toEqual({ translated: before.texts + 2, kept: 0 });
    // Only what the seller wrote reaches the translator. The defaults are not in it, and neither is
    // «Quiero mi copia», which is the button every Spanish landing starts with.
    expect(sent(calls).map(item => item.text).sort()).toEqual([
      'Aprendé a invertir', 'Una guía práctica', 'Qué vas a aprender', 'Presupuesto', 'Ahorro', 'Bonos incluidos',
      'Preguntas', '¿Es digital?', 'Sí.', 'Garantía', '7 días.', PAY, 'Seguir sin el descuento', FINAL, 'Oferta de la tienda', 'Sumá estos extras',
      'Ebook', 'Descripción de Ebook',
    ].sort());
    expect(calls[0].system).toContain('portugués de Brasil');
    // Translations run on Opus; the writing assistants' ANTHROPIC_MODEL doesn't change it.
    expect(calls[0].model).toBe('claude-opus-5-5');
    expect(calls[0].output_config.effort).toBe('medium');
    expect(await status(f)).toEqual({ ...before, pending: 0, pendingProducts: 0 });
    expect((await list(f)).texts.every(item => item.text === `PT ${item.source}` && !item.manual)).toBe(true);

    const landing = await home(f, 'tienda-pt');
    expect(landing.store.language).toBe('pt');
    expect(landing.content.hero).toMatchObject({ title: 'PT Aprendé a invertir', subtitle: 'PT Una guía práctica', imageUrl: 'https://cdn.example.com/hero.png' });
    expect(landing.content.benefits.items.map(item => item.title)).toEqual(['PT Presupuesto', 'PT Ahorro']);
    expect(landing.content.faq.items).toEqual([{ question: 'PT ¿Es digital?', answer: 'PT Sí.' }]);
    expect(landing.content.style.accentColor).toBe('#c15f3c');
    // The draft a seller previews from the Portuguese store is the translated one too.
    expect((await f.admin.query(api.landings.preview, { storeId: pt })).content.hero.title).toBe('PT Aprendé a invertir');

    const view = await checkout(f, 'tienda-pt');
    expect(checkoutConfig(view)).toMatchObject({ pay: `PT ${PAY}`, upsellTitle: 'PT Sumá estos extras', secure: LOCALES.pt.checkout.secure, title: LOCALES.pt.checkout.title, paymentLocale: 'pt' });
    const popup = backPopupConfig(view);
    expect(popup).toMatchObject({ pageTitle: 'PT Oferta de la tienda', pageDecline: 'PT Seguir sin el descuento', modalTitle: LOCALES.pt.backPopup.modalTitle, acceptText: LOCALES.pt.backPopup.acceptText });
    expect(purchaseText(popup, 'finalDiscountText', { porcentaje: 20, porcentajeFinal: 30, producto: 'Guía' })).toBe('PT Antes 20%, ahora 30% en Guía.');
    expect(postLabels(view.content, view.store.language).paidTitle).toBe(LOCALES.pt.post.paidTitle);
    const page = normalizeContent(landing.content, 'pt');
    expect(page.summary.title).toBe(LOCALES.pt.sections.summary.title);
    expect(page.hero.ctaText).toBe(LOCALES.pt.sections.hero.ctaText);

    // The store in the offer's language keeps the original, with its defaults in Spanish.
    const original = await home(f, 'tienda');
    expect(normalizeContent(original.content, 'es').hero).toMatchObject({ title: 'Aprendé a invertir', subtitle: 'Una guía práctica', ctaText: 'Quiero mi copia' });
    expect(original.content.faq.items).toEqual(content.faq.items);
    const spanish = await checkout(f, 'tienda');
    expect(checkoutConfig(spanish)).toMatchObject({ pay: PAY, upsellTitle: 'Sumá estos extras', secure: LOCALES.es.checkout.secure, paymentLocale: 'es' });
    expect(backPopupConfig(spanish)).toMatchObject({ pageTitle: 'Oferta de la tienda', pageDecline: 'Seguir sin el descuento', finalDiscountText: FINAL, modalTitle: LOCALES.es.backPopup.modalTitle });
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
    await publish(f, { ...content, backPopup: { pageDecline: 'Seguir sin el descuento', pageSubtitle: '' } });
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
    expect(copy.pageTitle).toBe('PT Oferta de la tienda');
    expect(copy.pageDecline).toBe('PT Seguir sin el descuento');
    expect(copy.pageSubtitle).toBe('');
    // The rest was never rewritten: it is not translated, it is the Portuguese of the store.
    const portuguese = defaultTexts('backPopup', 'pt');
    for (const key of Object.keys(BACK_POPUP_FIELDS).filter(key => !['pageSubtitle', 'pageTitle', 'pageDecline'].includes(key))) {
      expect(copy[key], key).toBe(portuguese[key]);
    }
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
    expect((await checkout(f, 'tienda-pt')).offer.main.name).toBe('Otra guía');
    expect((await status(f)).pending).toBe(1);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 2, kept: 0 });
    expect(sent(calls).map(item => item.text)).toEqual(['Otra guía', 'Descripción de Otra guía']);
    expect((await checkout(f, 'tienda-pt')).offer.main.name).toBe('PT Otra guía');
  });

  it('translates the name and the description the seller gave a product in the landing editor', async () => {
    const f = await fixture();
    await publish(f, { ...content, offerProducts: { [f.main]: { name: 'Título exclusivo de la oferta', description: 'Texto de la oferta' } } });
    expect((await checkout(f, 'tienda')).offer.main).toMatchObject({ name: 'Título exclusivo de la oferta', description: 'Texto de la oferta' });
    await open(f, 'pt');
    const calls = mockClaude();
    await translate(f);
    expect(sent(calls).filter(item => item.productTitle).map(item => item.text)).toEqual(['Título exclusivo de la oferta']);
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ name: 'PT Título exclusivo de la oferta', description: 'PT Texto de la oferta' });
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

  it('keeps a pain-points section saved without a closing line empty, instead of an English sentence nobody wrote', async () => {
    const f = await fixture();
    const { closingText: _empty, ...painPoints } = form().painPoints;
    await f.admin.mutation(api.landings.saveDraft, { storeId: f.storeId, subdomain: 'tienda', template: 'classic', draft: { ...form(), painPoints } });
    expect((await f.admin.query(api.landings.getForStore, { storeId: f.storeId })).draft.painPoints.closingText).toBe('');
    await open(f, 'pt');
    expect((await list(f)).texts.map(item => item.source).filter(text => /sounds familiar/i.test(text))).toEqual([]);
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
    expect((await f.admin.query(api.landings.preview, { storeId: pt, type: 'quiz' })).quiz.steps[0].title).toBe(`PT ${quiz.steps[0].title}`);
    // The Spanish store shows the quiz as written.
    expect((await f.t.query(api.quizzes.publicConfig, { subdomain: 'tienda' })).steps[0].title).toBe(quiz.steps[0].title);
    expect(await status(f)).toMatchObject({ pending: 0 });
  });

  it('splits a long offer in several requests, and saves nothing when one of them fails', async () => {
    const f = await fixture();
    await f.admin.mutation(api.quizzes.save, { storeId: f.storeId, subdomain: 'tienda', quiz: createAdvancedQuizTemplate('Guía') });
    const faq = Array.from({ length: 20 }, (_, index) => ({ question: `¿Pregunta ${index}?`, answer: `Respuesta ${index}.` }));
    await publish(f, { ...content, faq: { ...content.faq, items: faq }, benefits: { ...content.benefits, items: Array.from({ length: 12 }, (_, index) => `Beneficio ${index}`) } });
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
    expect((await home(f, 'tienda-pt')).content.faq.items).toEqual(faq.map(item => ({ question: `PT ${item.question}`, answer: `PT ${item.answer}` })));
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
    await save(f, { ...content, hero: { ...content.hero, title: 'Aprendé a invertir desde cero' } });
    // The text it replaces is still live, with its translation.
    expect(await status(f)).toEqual({ ...before, texts: before.texts + 1, pending: 1 });
    const calls = mockClaude({ translate: text => `NOVO ${text}` });
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: 'Aprendé a invertir desde cero' }]);
    const draft = await f.admin.query(api.landings.preview, { storeId: pt });
    expect(draft.content.hero).toMatchObject({ title: 'NOVO Aprendé a invertir desde cero', subtitle: 'PT Una guía práctica' });
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe('PT Aprendé a invertir');
    // Nothing is left to translate: the translator is not called again.
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    await f.admin.mutation(api.landings.publish, { storeId: f.storeId });
    expect((await home(f, 'tienda-pt')).content.hero).toMatchObject({ title: 'NOVO Aprendé a invertir desde cero', subtitle: 'PT Una guía práctica' });
    expect(await status(f)).toEqual(before);
  });

  it('keeps a translation the seller wrote, shows it to buyers and asks for the text again once it is removed', async () => {
    const f = await fixture();
    await publish(f, { ...content, checkout: { pay: PAY } });
    await open(f, 'pt');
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
    expect(checkoutConfig(await checkout(f, 'tienda-pt')).pay).toBe('Leve por {importe}');
    expect(checkoutConfig(await checkout(f, 'tienda')).pay).toBe(PAY);

    // Translating the rest does not touch it.
    const calls = mockClaude();
    await translate(f);
    expect(sent(calls).map(item => item.text)).not.toContain(PAY);
    expect(await row(f, PAY)).toMatchObject({ text: 'Leve por {importe}', manual: true });
    // A text the model translated can be rewritten by hand, and stays.
    const title = await row(f, 'Aprendé a invertir');
    expect(title).toMatchObject({ text: 'PT Aprendé a invertir', manual: false });
    await saveText(f, title.key, 'Aprenda a investir');
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe('Aprenda a investir');
    expect(checkoutConfig(await checkout(f, 'tienda-pt')).pay).toBe('Leve por {importe}');

    // Removing it leaves the text pending, shown as written until it is translated again.
    await saveText(f, pay.key, '');
    expect(await row(f, PAY)).toEqual(pay);
    expect((await status(f)).pending).toBe(1);
    expect(checkoutConfig(await checkout(f, 'tienda-pt')).pay).toBe(PAY);
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: PAY }]);
    expect(checkoutConfig(await checkout(f, 'tienda-pt')).pay).toBe(`PT ${PAY}`);
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe('Aprenda a investir');
  });

  it('keeps the translations of the items of the original when they are reordered', async () => {
    const f = await fixture();
    const faq = [{ question: '¿Es digital?', answer: 'Sí.' }, { question: '¿Hay garantía?', answer: 'Siete días.' }, { question: '¿Cómo lo recibo?', answer: 'Por email.' }];
    const draft = { ...content, benefits: { ...content.benefits, items: ['Presupuesto', 'Ahorro', 'Inversión'] }, faq: { ...content.faq, items: faq } };
    await publish(f, draft);
    await open(f, 'pt');
    mockClaude();
    await translate(f);
    const before = await status(f);
    const calls = mockClaude({ translate: text => `OUTRO ${text}` });
    await publish(f, { ...draft, benefits: { ...draft.benefits, items: ['Inversión', 'Presupuesto', 'Ahorro'] }, faq: { ...draft.faq, items: [faq[2], faq[0], faq[1]] } });
    expect(await status(f)).toEqual(before);
    expect(before.pending).toBe(0);
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    const { content: shown } = await home(f, 'tienda-pt');
    expect(shown.benefits.items.map(item => item.title)).toEqual(['PT Inversión', 'PT Presupuesto', 'PT Ahorro']);
    expect(shown.faq.items).toEqual([faq[2], faq[0], faq[1]].map(item => ({ question: `PT ${item.question}`, answer: `PT ${item.answer}` })));
  });

  it('shows the image and the video loaded for its language in place of the original ones', async () => {
    const IMAGE = 'https://cdn.example.com/hero-es.png', VIDEO = 'https://cdn.example.com/oferta-es.mp4';
    const f = await fixture({ downsell: { ...DOWNSELL_DEFAULTS, enabled: true, percent: 20, videoUrl: VIDEO } });
    await publish(f, { ...content, hero: { ...content.hero, imageUrl: IMAGE } });
    await open(f, 'pt');
    const media = [{ key: sourceKey(IMAGE), source: IMAGE, kind: 'image' }, { key: sourceKey(VIDEO), source: VIDEO, kind: 'video' }];
    expect((await list(f)).media).toEqual(media);
    await expect(setMedia(f, 'no-such-key', 'https://cdn.example.com/hero-pt.png')).rejects.toThrow('Ese medio ya no está en la oferta');
    await expect(setMedia(f, sourceKey(IMAGE), 'hero-pt.png')).rejects.toThrow('ingresá un link válido');
    await expect(setMedia(f, sourceKey(IMAGE), 'https://cdn.example.com/hero-pt.png', 'es')).rejects.toThrow('idioma original');
    await setMedia(f, sourceKey(IMAGE), 'https://cdn.example.com/hero-pt.png');
    await setMedia(f, sourceKey(VIDEO), 'https://cdn.example.com/oferta-pt.mp4');
    expect((await list(f)).media).toEqual([{ ...media[0], url: 'https://cdn.example.com/hero-pt.png' }, { ...media[1], url: 'https://cdn.example.com/oferta-pt.mp4' }]);
    expect((await home(f, 'tienda-pt')).content.hero.imageUrl).toBe('https://cdn.example.com/hero-pt.png');
    expect((await checkout(f, 'tienda-pt')).downsell.videoUrl).toBe('https://cdn.example.com/oferta-pt.mp4');
    // The texts are still to translate: a language's media do not wait for them.
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe('Aprendé a invertir');
    expect((await home(f, 'tienda')).content.hero.imageUrl).toBe(IMAGE);
    expect((await checkout(f, 'tienda')).downsell.videoUrl).toBe(VIDEO);
    // Translating leaves them, and an empty one goes back to the original.
    mockClaude();
    await translate(f);
    expect((await home(f, 'tienda-pt')).content.hero).toMatchObject({ title: 'PT Aprendé a invertir', imageUrl: 'https://cdn.example.com/hero-pt.png' });
    await setMedia(f, sourceKey(IMAGE), '');
    await setMedia(f, sourceKey(VIDEO), ' ');
    expect((await list(f)).media).toEqual(media);
    expect((await home(f, 'tienda-pt')).content.hero).toMatchObject({ title: 'PT Aprendé a invertir', imageUrl: IMAGE });
    expect((await checkout(f, 'tienda-pt')).downsell.videoUrl).toBe(VIDEO);
  });

  it('shares its texts with the other stores of that language: opening one more leaves nothing pending', async () => {
    const f = await fixture();
    await publish(f, { ...content, checkout: { pay: PAY } });
    await open(f, 'pt');
    mockClaude();
    await translate(f);
    const calls = mockClaude({ translate: text => `OUTRO ${text}` });
    await open(f, 'pt', { currency: 'BRL', subdomain: 'tienda-br', prices: [{ productId: f.main, price: 9700 }] });
    expect(await status(f)).toMatchObject({ language: 'pt', stores: 2, pending: 0 });
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    const [usd, brl] = [await checkout(f, 'tienda-pt'), await checkout(f, 'tienda-br')];
    expect(brl.store).toMatchObject({ language: 'pt', currency: 'BRL' });
    expect(brl.offer.main).toMatchObject({ name: 'PT Ebook', price: 9700 });
    expect(checkoutConfig(brl).pay).toBe(`PT ${PAY}`);
    expect(brl.content).toEqual(usd.content);
    expect((await home(f, 'tienda-br')).content).toEqual((await home(f, 'tienda-pt')).content);
    expect((await home(f, 'tienda-br')).content.hero.title).toBe('PT Aprendé a invertir');
  });

  it('needs ANTHROPIC_API_KEY, and changes nothing when the provider fails', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    const before = [await status(f), await list(f), await home(f, 'tienda-pt'), await checkout(f, 'tienda-pt')];
    mockClaude({ broken: true });
    await expect(translate(f)).rejects.toThrow('No se pudo traducir. Volvé a intentar en unos minutos; nada cambió.');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    await expect(translate(f)).rejects.toThrow('La traducción todavía no está habilitada: falta configurar ANTHROPIC_API_KEY en Convex.');
    expect([await status(f), await list(f), await home(f, 'tienda-pt'), await checkout(f, 'tienda-pt')]).toEqual(before);
    expect(before[0].pending).toBeGreaterThan(0);
    expect((await f.t.run(ctx => ctx.db.get(f.main))).texts).toBeUndefined();
  });

  it('keeps the original of a text whose markers the translation changed, and counts it', async () => {
    const f = await fixture();
    await publish(f, { ...content, checkout: { pay: PAY }, backPopup: { finalDiscountText: FINAL } });
    await open(f, 'pt');
    const { pending } = await status(f);
    // One marker dropped, one renamed.
    const calls = mockClaude({ translate: text => text === PAY ? 'Leve agora' : text === FINAL ? 'Antes {percentual}%, agora {porcentajeFinal}% em {producto}.' : `PT ${text}` });
    // The product counts once as pending and brings two texts: its name and its description.
    expect(await translate(f)).toEqual({ translated: pending + 1 - 2, kept: 2 });
    expect(await row(f, PAY)).toMatchObject({ text: PAY, manual: false });
    expect(await row(f, FINAL)).toMatchObject({ text: FINAL, manual: false });
    const view = await checkout(f, 'tienda-pt');
    expect(checkoutConfig(view).pay).toBe(PAY);
    expect(backPopupConfig(view).finalDiscountText).toBe(FINAL);
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe('PT Aprendé a invertir');
    // They stay as written and are not asked for again.
    expect((await status(f)).pending).toBe(0);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
  });

  it('lets only an admin read, write and run the translation of an offer', async () => {
    const f = await fixture();
    await publish(f, { ...content, hero: { ...content.hero, imageUrl: 'https://cdn.example.com/hero.png' } });
    await open(f, 'pt');
    const before = [await status(f), await list(f)];
    const calls = mockClaude();
    const stranger = await signedIn(f.t, 'stranger@example.com');
    const args = { offerId: f.offerId, language: 'pt' };
    for (const client of [f.t, stranger]) {
      for (const call of [
        () => client.query(api.translations.status, { offerId: f.offerId }),
        () => client.query(api.translations.list, args),
        () => client.mutation(api.translations.saveText, { ...args, key: sourceKey('Aprendé a invertir'), text: 'Aprenda a investir' }),
        () => client.mutation(api.translations.setMedia, { ...args, key: sourceKey('https://cdn.example.com/hero.png'), url: 'https://cdn.example.com/otro.png' }),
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
    expect((await home(f, 'tienda-pl')).content.hero.title).toBe('PL Aprendé a invertir');
    // Stripe's form follows the language of the store.
    expect(checkoutConfig(polish).paymentLocale).toBe('pl');
    expect(calls[0].system).toContain('polaco');
    expect(calls[0].system).toContain('«{nombre} kupuje e-booka»');
    calls.length = 0;
    await translate(f, 'pt');
    expect(calls[0].system).not.toContain('kupuje');
    // Each language has its own translation.
    expect((await home(f, 'tienda-pl')).content.hero.title).toBe('PL Aprendé a invertir');
    expect((await status(f, 'pl')).pending).toBe(0);
  });

  it('translates to Lithuanian on the translation model, with the Stripe form in Lithuanian too', async () => {
    const f = await fixture();
    vi.stubEnv('ANTHROPIC_MODEL', 'claude-sonnet-5-5');
    await publish(f, { ...content, checkout: { paymentLocale: 'es' } });
    await open(f, 'lt');
    await open(f, 'en');
    const calls = mockClaude({ translate: text => `LT ${text}` });
    await translate(f, 'lt');
    expect((await home(f, 'tienda-lt')).content.hero.title).toBe('LT Aprendé a invertir');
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

describe('the texts of the products in the landing editor', () => {
  it('saves them to the product itself, which is written in the language of the offer', async () => {
    const { t, admin, storeId, main } = await fixture();
    const save = offerProducts => admin.mutation(api.landings.saveDraft, { storeId, subdomain: 'tienda', draft: normalizeContent({ ...content, offerProducts }) });
    const saved = () => t.run(async ctx => { const { name, description, texts } = await ctx.db.get(main); return { name, description, texts }; });
    await save({ [main]: { name: 'Guía', description: 'Texto' } });
    expect(await saved()).toEqual({ name: 'Guía', description: 'Texto', texts: undefined });
    // An emptied description keeps the product's.
    await save({ [main]: { name: 'Ebook', description: '' } });
    expect(await saved()).toEqual({ name: 'Ebook', description: 'Texto', texts: undefined });
    await expect(save({ [main]: { name: ' ' } })).rejects.toThrow('completá este campo');
  });
});

describe('the external JSON prompt and import', () => {
  it('round-trips every text of the prompt through draft and publication, including manual reviews and product copy', async () => {
    const { t, admin, storeId, main } = await fixture();
    const base = normalizeContent({
      ...content, hero: { ...content.hero, imageUrl: 'https://cdn.example.com/cover.png' },
      checkout: { paymentLocale: 'auto', showTimer: false },
      socialProof: { items: [{ name: 'Ana', quote: 'Mi opinión real', verified: true, photoUrl: 'https://cdn.example.com/ana.png' }] },
      backPopup: { pageTitle: 'Título de oferta sin guardar' },
      offerProducts: { [main]: { name: 'Título del catálogo para esta oferta' } },
    });
    await admin.mutation(api.landings.saveDraft, { storeId, subdomain: 'tienda', draft: content });
    await admin.mutation(api.landings.publish, { storeId });
    const published = await t.query(api.storefront.getCheckout, { subdomain: 'tienda' });
    const prompt = await admin.query(api.landing_wizard.importPrompt, { storeId, content: base });
    const template = JSON.parse(prompt.slice(prompt.lastIndexOf('\n{\n') + 1));
    // The landing is written in the language of the offer.
    expect(template.language).toBe('es');
    expect(template.backPopup.pageTitle).toBe(base.backPopup.pageTitle);
    expect(template.checkout).not.toHaveProperty('paymentLocale');
    expect(template.hero).not.toHaveProperty('imageUrl');
    // The fixed texts of the purchase screens are not in the prompt while nobody rewrote them.
    expect(template).not.toHaveProperty('postLabels');
    expect(template.checkout ?? {}).not.toHaveProperty('secure');
    expect(template.summary.title).toBe('What your order includes');
    const rewrite = text => `ES ${text}`;
    const { language: _language, ...fields } = template;
    const paths = collectTexts(fields);
    const raw = applyTexts(fields, paths, paths.map(({ text }) => rewrite(text))).document;
    const paste = json => admin.action(api.landing_wizard.importJson, { storeId, content: base, json: JSON.stringify(json) });
    // A JSON written in another language is not this offer's: its other stores get the translation.
    await expect(paste({ ...raw, language: 'lt' })).rejects.toThrow('El JSON está en otro idioma que la oferta.');
    // Calls from the UI pass the same current form, including changes the seller hasn't saved.
    const { importedContent, language } = await paste({ ...raw, language: 'es', style: { accentColor: '#ffffff' } });
    expect(language).toBe('es');
    // Every text the chat wrote is in the landing, where the prompt had it.
    for (const { path, text } of paths) expect(path.reduce((value, key) => value[key], importedContent), path.join('.')).toBe(rewrite(text));
    expect(importedContent.checkout.secure).toBe(defaultTexts('checkout', 'es').secure);
    expect(importedContent.socialProof.items).toHaveLength(1);
    expect(importedContent.socialProof.items[0]).toMatchObject({ verified: true, photoUrl: 'https://cdn.example.com/ana.png' });
    expect(importedContent.style.accentColor).toBe(base.style.accentColor);
    expect(importedContent.hero.imageUrl).toBe(base.hero.imageUrl);
    expect(importedContent.checkout).toMatchObject({ paymentLocale: 'auto', showTimer: false });
    // The region of the purchase notices is the seller's choice: an import leaves it as it was.
    expect(importedContent.activity.noticeRegion).toBe(base.activity.noticeRegion);
    // An import carries the checkout's texts too, as the editor saves it.
    await admin.mutation(api.landings.saveDraft, { storeId, draft: importedContent, withPurchase: true });
    // Until it is published the store keeps selling as it was. Only the texts of the products
    // are already the new ones: they belong to the products, which have no draft.
    const unpublished = await t.query(api.storefront.getCheckout, { subdomain: 'tienda' });
    expect({ ...unpublished, offer: published.offer }).toEqual(published);
    expect(unpublished.offer.main.name).toBe(importedContent.offerProducts[main].name);
    expect((await admin.query(api.landings.preview, { storeId })).content.hero.title).toBe(importedContent.hero.title);
    await admin.mutation(api.landings.publish, { storeId });
    // The checkout's texts go live from Checkout once the store has some published.
    await admin.mutation(api.stores.publishCheckoutTexts, { id: storeId });
    const live = await t.query(api.storefront.getCheckout, { subdomain: 'tienda' });
    const { offerProducts, ...landingCopy } = importedContent;
    // Saved content keeps unedited texts in English; every screen shows them in the store's language.
    expect(tieContent(live.content, 'es')).toEqual(landingCopy);
    expect(live.store.language).toBe('es');
    // The product texts the chat wrote are the product's own now: the offer is written in Spanish.
    expect(await t.run(ctx => ctx.db.get(main))).toMatchObject(offerProducts[main]);
    expect(live.offer.main.name).toBe(offerProducts[main].name);
  });

  it('creates a landing from the full template and rejects invalid placeholders and unknown product references', async () => {
    const { admin, storeId } = await fixture();
    const prompt = await admin.query(api.landing_wizard.importPrompt, { storeId });
    const raw = JSON.parse(prompt.slice(prompt.lastIndexOf('\n{\n') + 1));
    const paste = value => admin.action(api.landing_wizard.importJson, { storeId, json: JSON.stringify(value) });
    raw.hero.title = 'Guía práctica';
    expect(raw.language).toBe('es');
    raw.socialProof.items = [{ name: 'Paula', quote: 'Un ejemplo', verified: true }];
    raw.comparison.items = [{ title: 'Guía', description: 'Incluye ejercicios', highlighted: true }];
    const { importedContent } = await paste(raw);
    expect(importedContent.comparison).toMatchObject({ items: raw.comparison.items });
    expect(importedContent.socialProof.items[0]).toMatchObject({ isExample: true, format: 'chat' });
    expect(importedContent.socialProof.items[0].verified).toBeUndefined();
    // Stripe's form follows the language the landing is written in.
    expect(importedContent.checkout.paymentLocale).toBe('es');
    await expect(paste({ ...raw, promotion: { spotsText: 'Quedan {OTRO} cupos' } })).rejects.toThrow('promotion.spotsText');
    // A fixed text of the purchase screens is not part of the prompt: it follows the store's language.
    expect((await paste({ ...raw, backPopup: { promoApplied: 'Cupón {OTRO}' } })).importedContent.backPopup.promoApplied ?? defaultTexts('backPopup', 'es').promoApplied).toBe(defaultTexts('backPopup', 'es').promoApplied);
    await expect(paste({ ...raw, offerProducts: { desconocido: { name: 'Otro' } } })).rejects.toThrow('desconocido');
    await expect(paste({ ...raw, language: 'pt' })).rejects.toThrow('El JSON está en otro idioma que la oferta.');
  });
});

describe('purchase notices follow the language of the store', () => {
  it('has a region for every language the translator offers', () => {
    expect(Object.keys(NOTICE_REGION_BY_LANGUAGE).sort()).toEqual([...STORE_LANGUAGE_CODES].sort());
    expect(NOTICE_REGION_BY_LANGUAGE).toMatchObject({ en: 'en', es: 'es', pt: 'br', lt: 'lt' });
  });

  it('shows them from where the language of each store is spoken, whatever region the original was saved with', async () => {
    const f = await fixture();
    await publish(f);
    for (const language of ['pt', 'en']) await open(f, language);
    for (const [subdomain, language, region] of [['tienda', 'es', 'es'], ['tienda-pt', 'pt', 'br'], ['tienda-en', 'en', 'en']]) {
      for (const view of [await home(f, subdomain), await checkout(f, subdomain)]) {
        expect(normalizeContent(view.content, language).activity.noticeRegion, subdomain).toBe(region);
      }
    }
  });
});
