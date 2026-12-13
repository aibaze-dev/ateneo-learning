import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { normalizeContent } from '../src/templates/content.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { DOWNSELL_DEFAULTS } from '../shared/purchase-copy.js';
import { createQuizTemplate, validateQuiz } from '../shared/quiz.js';
import { sourceKey } from '../shared/localize.js';
import { LOCALES } from '../shared/locales/index.js';
import { backend, signedIn, openStore, content, product as newProduct, claudeReply } from './helpers';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// A fake translator: prefixes every text and keeps its placeholders, like the model is told to.
// `omit` picks the texts it leaves out of its answer.
function mockClaude({ translate = text => `PT ${text}`, omit = () => false } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const items = JSON.parse(body.messages[0].content).filter(({ text }) => !omit(text)).map(({ index, text }) => ({ index, text: translate(text) }));
    return claudeReply(JSON.stringify({ items }));
  });
  return calls;
}
// Every text the translator was asked for.
const sent = calls => calls.flatMap(call => JSON.parse(call.messages[0].content));
const sentTexts = calls => sent(calls).map(item => item.text);

// An offer written in Spanish and its Spanish store, which takes the address «tienda» with its
// first save. Every product has a file in each of these languages.
const LANGUAGES = ['es', 'pt', 'pl'];
async function fixture(offer = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids } = await openStore(admin, { name: 'Tienda', language: 'es', languages: LANGUAGES, main: { key: 'main', name: 'Ebook', price: 2700 }, ...offer });
  return { t, admin, offerId, storeId, ids, main: ids.main };
}
// What the editor of the Spanish store sends: its defaults in Spanish, plus what the seller wrote.
const save = (f, draft = content) => f.admin.mutation(api.landings.saveDraft, { storeId: f.storeId, subdomain: 'tienda', template: 'classic', draft: normalizeContent(draft, 'es') });
const publish = async (f, draft) => { await save(f, draft); await f.admin.mutation(api.landings.publish, { storeId: f.storeId }); };
// Another store of the offer, live at «tienda-<language>».
const open = (f, language, extra = {}) => f.admin.mutation(api.stores.create, { offerId: f.offerId, language, status: 'active', subdomain: `tienda-${language}`, prices: [{ productId: f.main, price: 2700 }], ...extra });
const status = async (f, language = 'pt') => (await f.admin.query(api.translations.status, { offerId: f.offerId })).languages.find(row => row.language === language);
const list = (f, language = 'pt') => f.admin.query(api.translations.list, { offerId: f.offerId, language });
const row = async (f, source, language = 'pt') => (await list(f, language)).texts.find(item => item.source === source);
const translate = (f, language = 'pt') => f.admin.action(api.translations.translatePending, { offerId: f.offerId, language });
const saveText = (f, key, text, language = 'pt') => f.admin.mutation(api.translations.saveText, { offerId: f.offerId, language, key, text });
const setMedia = (f, key, url, language = 'pt') => f.admin.mutation(api.translations.setMedia, { offerId: f.offerId, language, key, url });
const home = async (f, subdomain) => (await f.t.query(api.storefront.getHome, { subdomain })).view;
const checkout = (f, subdomain) => f.t.query(api.storefront.getCheckout, { subdomain });
// The product texts a language still lacks, as the translator gets them.
const pendingProducts = async (f, language = 'pt') => (await f.admin.query(internal.translations.pending, { offerId: f.offerId, language })).products;
const product = (f, id = f.main) => f.t.run(ctx => ctx.db.get(id));
// The translation of the offer as it is saved.
const savedRow = (f, language = 'pt') => f.t.run(async ctx => (await ctx.db.query('translations').collect()).find(entry => entry.offerId === f.offerId && entry.language === language));
// The product form sends every field back; `change` is what the seller edits in it.
async function edit(f, id, change) {
  const { _id, _creationTime, offerId, position, shortDescription, previousTexts, pendingBonusStores, ...saved } = await f.admin.query(api.products.get, { id });
  await f.admin.mutation(api.products.update, { id, ...saved, ...change });
}

const PAY = 'Comprar por {importe}';
const DESCRIPTION = 'Descripción de Ebook';

describe('the description of a product', () => {
  it('is translated once per language, asked for again alone when it changes, and kept by the product form', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, name: 'Ebook', description: DESCRIPTION }]);
    const calls = mockClaude();
    await translate(f);
    expect(sentTexts(calls)).toEqual(expect.arrayContaining(['Ebook', DESCRIPTION]));
    const translated = { name: 'PT Ebook', description: `PT ${DESCRIPTION}`, source: { name: 'Ebook', description: DESCRIPTION } };
    expect((await product(f)).texts).toEqual({ pt: translated });
    expect((await status(f)).pending).toBe(0);
    // The checkout and the landing show the one description of their language.
    for (const view of [await checkout(f, 'tienda-pt'), await home(f, 'tienda-pt')]) {
      expect(view.offer.main).toMatchObject({ name: 'PT Ebook', description: `PT ${DESCRIPTION}` });
      expect(view.offer.main).not.toHaveProperty('shortDescription');
    }
    expect((await checkout(f, 'tienda')).offer.main).toMatchObject({ name: 'Ebook', description: DESCRIPTION });

    // The product form sends the texts of each language back: untouched, they stay a translation.
    await edit(f, f.main, { featured: true, texts: { pt: { name: translated.name, description: translated.description } } });
    expect((await product(f)).texts).toEqual({ pt: translated });
    expect((await status(f)).pending).toBe(0);

    // A new description in the offer's language: only that one is pending.
    const longer = 'La guía completa, ahora con ejercicios.';
    await edit(f, f.main, { description: longer });
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, description: longer }]);
    expect(await status(f)).toMatchObject({ pending: 1, pendingProducts: 1 });
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: longer }]);
    expect((await product(f)).texts.pt).toEqual({ ...translated, description: `PT ${longer}`, source: { ...translated.source, description: longer } });
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ description: `PT ${longer}` });
  });

  // A product once had a short and a long description, each with its translation.
  it('ignores the short description and the long translation a product was saved with, and drops them on save', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    const old = { name: 'PT Ebook', description: 'PT corta', details: 'PT larga', source: { name: 'Ebook', description: 'Corta', details: DESCRIPTION } };
    await f.t.run(ctx => ctx.db.patch(f.main, { shortDescription: 'Corta', texts: { pt: old } }));
    expect((await checkout(f, 'tienda')).offer.main).toMatchObject({ description: DESCRIPTION });
    // The translation of the short one is not the translation of the description: it is pending.
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, description: DESCRIPTION }]);

    // The offer's own language is the product's name and description, never an entry of `texts`.
    await edit(f, f.main, { texts: { es: { name: 'Otro nombre' }, pt: { name: old.name, description: old.description } } });
    const saved = await product(f);
    expect(saved).not.toHaveProperty('shortDescription');
    expect(saved.texts).toEqual({ pt: { name: old.name, description: old.description, source: { name: 'Ebook', description: 'Corta' } } });
    expect((await checkout(f, 'tienda')).offer.main).toMatchObject({ name: 'Ebook', description: DESCRIPTION });
  });

  it('is saved with the original it was translated from', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, name: 'Ebook', description: 'Descripción de Ebook' }]);
    mockClaude();
    await translate(f);
    expect((await product(f)).texts.pt).toEqual({ name: 'PT Ebook', description: 'PT Descripción de Ebook', source: { name: 'Ebook', description: 'Descripción de Ebook' } });
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ description: 'PT Descripción de Ebook' });
  });

  // The dialog of a market just opened: the seller names and describes the main product there.
  describe('written while the market opens', () => {
    const setTexts = (f, texts, language = 'pt') => f.admin.mutation(api.products.setTexts, { id: f.main, language, ...texts });

    it('keeps what the seller wrote as theirs and leaves the untouched translation tied to its original', async () => {
      const f = await fixture();
      await publish(f);
      await open(f, 'pt');
      mockClaude();
      await translate(f);
      await setTexts(f, { name: 'Guia do vendedor', description: 'PT Descripción de Ebook' });
      expect((await product(f)).texts.pt).toEqual({ name: 'Guia do vendedor', description: 'PT Descripción de Ebook', source: { description: 'Descripción de Ebook' } });
      expect(await pendingProducts(f)).toEqual([]);
      expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ name: 'Guia do vendedor' });
    });

    it('is not replaced by a translation that ends after the seller saved', async () => {
      const f = await fixture();
      await publish(f);
      await open(f, 'pt');
      await setTexts(f, { name: 'Guia do vendedor', description: '' });
      // Only the description is left for the translator.
      expect(await pendingProducts(f)).toEqual([{ productId: f.main, description: 'Descripción de Ebook' }]);
      mockClaude();
      await translate(f);
      expect((await product(f)).texts.pt).toEqual({ name: 'Guia do vendedor', description: 'PT Descripción de Ebook', source: { description: 'Descripción de Ebook' } });
    });

    it('leaves the texts of the other languages as they were and refuses the language of the offer', async () => {
      const f = await fixture();
      await publish(f);
      await open(f, 'pt');
      await open(f, 'pl');
      mockClaude();
      await translate(f, 'pl');
      const polish = (await product(f)).texts.pl;
      await setTexts(f, { name: 'Guia', description: 'Descrição' });
      expect((await product(f)).texts).toEqual({ pl: polish, pt: { name: 'Guia', description: 'Descrição' } });
      await expect(setTexts(f, { name: 'Guía', description: '' }, 'es')).rejects.toThrow('idioma original');
    });
  });
});

describe('what reaches the translator', () => {
  it('never gets the step a jump goes to or the brief of an image', async () => {
    const f = await fixture();
    const quiz = createQuizTemplate('Guía');
    const PROMPT = 'Acuarela de un escritorio con una libreta', SCENE = 'Persona cansada frente a la pantalla';
    const goal = quiz.steps.find(step => step.id === 'goal');
    goal.jumps = [{ when: { mode: 'all', conditions: [{ ref: 'answer:goal', operator: 'eq', value: 'learn' }] }, target: 'social' }, { when: { mode: 'all', conditions: [{ ref: 'answer:goal', operator: 'eq', value: 'habit' }] }, target: '$result' }];
    const blocks = quiz.results[0].blocks;
    blocks.find(block => block.id === 'now_after').now.imageScene = SCENE;
    blocks.push({ id: 'picture', type: 'image', title: 'Conocé el material', imageUrl: '', imagePrompt: PROMPT });
    expect(validateQuiz(quiz, true)).toEqual([]);
    await f.admin.mutation(api.quizzes.save, { storeId: f.storeId, subdomain: 'tienda', quiz });
    await f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
    await open(f, 'pt');
    const sources = (await list(f)).texts.map(item => item.source);
    const calls = mockClaude();
    await translate(f);
    for (const texts of [sources, sentTexts(calls)]) {
      expect(texts).toContain('Conocé el material');
      for (const text of ['social', '$result', 'learn', PROMPT, SCENE]) expect(texts, text).not.toContain(text);
    }
    // The translated quiz jumps to the same steps and keeps the briefs as written.
    const shown = await f.t.query(api.quizzes.publicConfig, { subdomain: 'tienda-pt' });
    expect(validateQuiz(shown, true)).toEqual([]);
    expect(shown.steps.find(step => step.id === 'goal')).toMatchObject({ title: `PT ${goal.title}`, jumps: goal.jumps });
    expect(shown.results[0].blocks.find(block => block.id === 'now_after').now).toMatchObject({ label: 'PT Ahora', imageScene: SCENE });
    expect(shown.results[0].blocks.find(block => block.id === 'picture')).toMatchObject({ title: 'PT Conocé el material', imagePrompt: PROMPT });
  });

  it('is rejected for a language the offer has no store in', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    const calls = mockClaude();
    await expect(translate(f, 'pl')).rejects.toThrow('La oferta no tiene ningún mercado en ese idioma.');
    expect(calls).toHaveLength(0);
    expect(await f.t.run(ctx => ctx.db.query('translations').collect())).toEqual([]);
    expect((await product(f)).texts).toBeUndefined();
  });
});

describe('what a translation run saves', () => {
  it('drops the entry of a text that is no longer in the offer and keeps the rest, the manual ones too', async () => {
    const f = await fixture();
    await publish(f, { ...content, promotion: { ...content.promotion, message: PAY } });
    await open(f, 'pt');
    await saveText(f, sourceKey(PAY), 'Leve por {importe}');
    mockClaude();
    await translate(f);
    const before = await savedRow(f);
    const manual = { key: sourceKey(PAY), text: 'Leve por {importe}', manual: true };
    expect(before.texts).toContainEqual({ key: sourceKey('Aprendé a invertir'), text: 'PT Aprendé a invertir' });
    expect(before.texts).toContainEqual(manual);
    expect(before.texts).toHaveLength((await status(f)).texts);

    await publish(f, { ...content, hero: { ...content.hero, title: 'Aprendé a invertir desde cero' }, promotion: { ...content.promotion, message: PAY } });
    expect((await status(f)).pending).toBe(1);
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    const after = await savedRow(f);
    const old = sourceKey('Aprendé a invertir');
    expect(after.texts.map(entry => entry.key)).not.toContain(old);
    expect(after.texts).toContainEqual({ key: sourceKey('Aprendé a invertir desde cero'), text: 'PT Aprendé a invertir desde cero' });
    // Everything else is as it was.
    expect(after.texts.filter(entry => entry.key !== sourceKey('Aprendé a invertir desde cero'))).toEqual(before.texts.filter(entry => entry.key !== old));
    expect(after.texts).toContainEqual(manual);
    expect(after.texts).toHaveLength(before.texts.length);
  });

  it('leaves pending a text the translator left out of its answer, and asks only for it the next time', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    const { texts } = await status(f);
    const TITLE = 'Aprendé a invertir';
    mockClaude({ omit: text => text === TITLE });
    // Every text and the two of the product, but the one without an answer: neither translated nor kept.
    expect(await translate(f)).toEqual({ translated: texts + 2 - 1, kept: 0 });
    expect(await status(f)).toMatchObject({ pending: 1, pendingProducts: 0 });
    expect(await row(f, TITLE)).toEqual({ key: sourceKey(TITLE), source: TITLE, manual: false });
    expect((await home(f, 'tienda-pt')).content.hero).toMatchObject({ title: TITLE, subtitle: 'PT Una guía práctica' });

    const calls = mockClaude();
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: TITLE }]);
    expect((await status(f)).pending).toBe(0);
    expect((await home(f, 'tienda-pt')).content.hero.title).toBe(`PT ${TITLE}`);
  });

  it('keeps an incomplete product translation pending as a unit', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    mockClaude({ omit: text => text === 'Ebook' });
    await translate(f);
    expect((await product(f)).texts?.pt).toBeUndefined();
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, name: 'Ebook', description: DESCRIPTION }]);
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    const calls = mockClaude();
    expect(await translate(f)).toEqual({ translated: 2, kept: 0 });
    expect(sentTexts(calls)).toEqual(['Ebook', DESCRIPTION]);
    expect((await checkout(f, 'tienda-pt')).offer.main.name).toBe('PT Ebook');
  });

  it('keeps as written a text whose {marker} the translation changed, counts it and does not ask for it again', async () => {
    const f = await fixture();
    await publish(f, { ...content, promotion: { ...content.promotion, message: PAY } });
    await open(f, 'pt');
    const { texts } = await status(f);
    const calls = mockClaude({ translate: text => text === PAY ? 'Leve por {valor}' : `PT ${text}` });
    expect(await translate(f)).toEqual({ translated: texts + 2 - 1, kept: 1 });
    expect(await row(f, PAY)).toEqual({ key: sourceKey(PAY), source: PAY, text: PAY, manual: false });
    expect((await home(f, 'tienda-pt')).content.promotion.message).toBe(PAY);
    expect((await status(f)).pending).toBe(0);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe('the image and the video of a language', () => {
  it('take only an https link of their kind for a medium the offer has, and an empty one goes back to the original', async () => {
    const IMAGE = 'https://cdn.example.com/hero-es.png', VIDEO = 'https://cdn.example.com/oferta-es.mp4';
    const OWN = 'https://cdn.example.com/hero-pt.png';
    const f = await fixture({ downsell: { ...DOWNSELL_DEFAULTS, enabled: true, percent: 20, videoUrl: VIDEO } });
    await publish(f, { ...content, hero: { ...content.hero, imageUrl: IMAGE } });
    await open(f, 'pt');
    await f.admin.mutation(api.products.setTexts, { id: f.main, language: 'pt', name: 'Livro', description: 'Livro digital' });
    await expect(setMedia(f, sourceKey(IMAGE), 'http://cdn.example.com/hero-pt.png')).rejects.toThrow('Medio: usá un link que empiece con https://.');
    await expect(setMedia(f, sourceKey(VIDEO), OWN)).rejects.toThrow('Video: usá un link de YouTube, Vimeo o un video subido.');
    await expect(setMedia(f, sourceKey(OWN), OWN)).rejects.toThrow('Ese medio ya no está en la oferta. Recargá la página.');
    // Nothing was saved by the rejected ones.
    expect((await list(f)).media.map(item => item.url)).toEqual([undefined, undefined]);
    expect((await home(f, 'tienda-pt')).content.hero.imageUrl).toBe(IMAGE);

    await setMedia(f, sourceKey(IMAGE), OWN);
    expect((await savedRow(f)).media).toEqual([{ key: sourceKey(IMAGE), url: OWN }]);
    expect((await home(f, 'tienda-pt')).content.hero.imageUrl).toBe(OWN);
    expect((await home(f, 'tienda')).content.hero.imageUrl).toBe(IMAGE);
    expect((await checkout(f, 'tienda-pt')).downsell.videoUrl).toBe(VIDEO);

    await setMedia(f, sourceKey(IMAGE), '');
    expect((await savedRow(f)).media).toEqual([]);
    expect((await home(f, 'tienda-pt')).content.hero.imageUrl).toBe(IMAGE);
  });
});

describe('a product renamed in the landing editor', () => {
  it('is pending again in the other languages, except where the seller wrote its name by hand', async () => {
    const f = await fixture({ bonuses: [{ key: 'bonus', name: 'Cuaderno', texts: { pt: { name: 'Caderno do vendedor' } } }] });
    await publish(f);
    await open(f, 'pt');
    const calls = mockClaude();
    await translate(f);
    expect((await checkout(f, 'tienda-pt')).offer.main.name).toBe('PT Ebook');
    expect((await status(f)).pending).toBe(0);

    await edit(f, f.main, { name: 'Nuevo nombre' });
    await edit(f, f.ids.bonus, { name: 'Cuaderno nuevo' });
    // The name is the product's own: the offer is written in Spanish, so there are no texts in Spanish.
    const main = await product(f);
    expect(main.name).toBe('Nuevo nombre');
    expect(main.texts).toEqual({ pt: { name: 'PT Ebook', description: 'PT Descripción de Ebook', source: { name: 'Ebook', description: 'Descripción de Ebook' } } });
    expect((await product(f, f.ids.bonus)).name).toBe('Cuaderno nuevo');
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, name: 'Nuevo nombre' }]);
    expect(await status(f)).toMatchObject({ pending: 1, pendingProducts: 1 });
    expect((await checkout(f, 'tienda')).offer.main.name).toBe('Nuevo nombre');

    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 1, kept: 0 });
    expect(sent(calls)).toEqual([{ index: 0, text: 'Nuevo nombre', productTitle: true }]);
    const view = await checkout(f, 'tienda-pt');
    expect(view.offer.main).toMatchObject({ name: 'PT Nuevo nombre', description: 'PT Descripción de Ebook' });
    expect(view.offer.bonuses[0].name).toBe('Caderno do vendedor');
    expect((await product(f, f.ids.bonus)).texts.pt).toEqual({ name: 'Caderno do vendedor', description: 'PT Descripción de Cuaderno', source: { description: 'Descripción de Cuaderno' } });
    expect((await status(f)).pending).toBe(0);
  });
});

describe('the title of the extras', () => {
  it('always follows the market and ignores legacy write attempts', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    const calls = mockClaude();
    await translate(f);
    // The title is one of the checkout's texts, saved and published from the checkout's editor.
    const update = async upsellTitle => {
      await f.admin.mutation(api.landings.savePurchaseDraft, { storeId: f.storeId, content: { ...content, checkout: { upsellTitle } } });
      await f.admin.mutation(api.stores.publishCheckoutTexts, { id: f.storeId });
    };
    const shown = async subdomain => checkoutConfig(await checkout(f, subdomain)).upsellTitle;

    // The title every Spanish checkout starts with is nobody's: it is never sent to the translator.
    await update(LOCALES.es.checkout.upsellTitle);
    expect((await status(f)).pending).toBe(0);
    expect([await shown('tienda'), await shown('tienda-pt')]).toEqual([LOCALES.es.checkout.upsellTitle, LOCALES.pt.checkout.upsellTitle]);

    await update('Sumá estos extras');
    expect(await row(f, 'Sumá estos extras')).toBeUndefined();
    expect((await status(f)).pending).toBe(0);
    calls.length = 0;
    expect(await translate(f)).toEqual({ translated: 0, kept: 0 });
    expect(calls).toHaveLength(0);
    expect([await shown('tienda'), await shown('tienda-pt')]).toEqual([LOCALES.es.checkout.upsellTitle, LOCALES.pt.checkout.upsellTitle]);
  });
});


describe('automatic checkout translation', () => {
  const flush = f => f.t.finishAllScheduledFunctions(vi.runAllTimers);
  it('opens a market only with its whole bundle, then adds a new bonus and a priced extra together with their own translations', async () => {
    const f = await fixture({ bonuses: [{ key: 'bonus', name: 'Planilla' }] });
    await publish(f);
    const storeId = await open(f, 'pt');
    const calls = mockClaude();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    await flush(f);
    expect(sentTexts(calls).sort()).toEqual(['Ebook', DESCRIPTION, 'Planilla', 'Descripción de Planilla'].sort());
    const original = await checkout(f, 'tienda-pt');
    expect(original.offer.bonuses.map(item => item.name)).toEqual(['PT Planilla']);
    const add = (name, role) => f.admin.mutation(api.products.create, { offerId: f.offerId, ...newProduct(name, role, role, LANGUAGES) });
    await add('Calendario', 'bonus');
    const extra = await add('Recetas', 'upsell');
    const post = await add('Curso', 'post_purchase');
    await f.admin.mutation(api.offers.update, { id: f.offerId, postPurchase: { enabled: true, downsellPercent: 15 } });
    await f.admin.mutation(api.stores.setPrices, { id: storeId, prices: [
      { productId: f.main, price: 3200 }, { productId: extra, price: 530 }, { productId: post, price: 800 },
    ] });
    const preview = () => f.admin.query(api.landings.checkoutPreview, { offerId: f.offerId, storeId });
    expect((await preview()).sale.postPurchase.enabled).toBe(false);
    expect((await checkout(f, 'tienda-pt')).offer).toMatchObject({ bonuses: original.offer.bonuses, upsells: [] });
    await flush(f);
    expect(calls).toHaveLength(2);
    const live = await checkout(f, 'tienda-pt');
    expect(live.offer.main.price).toBe(3200);
    expect(live.offer.bonuses.map(item => item.name)).toEqual(['PT Planilla', 'PT Calendario']);
    expect(live.offer.upsells).toMatchObject([{ name: 'PT Recetas', price: 530, description: 'PT Descripción de Recetas' }]);
    expect((await preview()).sale.postPurchase).toMatchObject({ enabled: true, price: 800, downsellPercent: 15 });
    expect((await product(f, post)).texts.pt.name).toBe('PT Curso');
    expect((await checkout(f, 'tienda')).offer.upsells).toEqual([]);
    expect(await f.t.run(ctx => ctx.db.query('orders').collect())).toEqual([]);
  });

  it('holds the last complete copy and cover through a partial response and rejects a late response after two edits', async () => {
    const f = await fixture();
    await publish(f);
    await open(f, 'pt');
    mockClaude();
    await flush(f);
    const old = (await checkout(f, 'tienda-pt')).offer.main;
    const coverUrl = 'https://cdn.example.com/revision.jpg';
    await edit(f, f.main, { name: 'Segunda', description: 'Nuevo', coverUrl });
    const [stale] = await pendingProducts(f);
    await edit(f, f.main, { name: 'Tercera' });
    mockClaude({ omit: text => text === 'Nuevo' });
    await flush(f);
    expect((await checkout(f, 'tienda-pt')).offer.main).toEqual(old);
    expect(await pendingProducts(f)).toEqual([{ productId: f.main, name: 'Tercera', description: 'Nuevo' }]);
    mockClaude();
    await translate(f);
    await f.t.mutation(internal.translations.applyProductWork, { offerId: f.offerId, language: 'pt', products: [
      { productId: f.main, name: 'PT Segunda', description: 'Antiga', source: { name: stale.name, description: stale.description } },
    ] });
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ name: 'PT Tercera', description: 'PT Nuevo', coverUrl });
    expect((await product(f)).previousTexts).toBeUndefined();
  });
});


it('checks pre-existing markets before activation and translates only the checkout fields when publishing the checkout', async () => {
  const f = await fixture({ upsells: [{ key: 'extra', name: 'Sin precio', price: 1900 }] });
  await publish(f);
  await open(f, 'pt');
  const { offerId } = f;
  const prepare = schedule => f.t.mutation(internal.translations.prepareExisting, { offerId, schedule });
  expect(await prepare(false)).toEqual([{ language: 'pt', productIds: [f.main] }]);
  const calls = mockClaude();
  await prepare(true);
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await prepare(false)).toEqual([]);
  expect(sentTexts(calls)).not.toContain('Sin precio');
  await f.admin.mutation(api.landings.savePurchaseDraft, { offerId, content: {
    ...content, checkout: { showTimer: false, pay: 'Nunca enviar' },
    postPurchaseBenefits: { enabled: true, title: 'Beneficio especial', subtitle: '', items: [] },
  } });
  await expect(f.admin.mutation(api.stores.publishCheckoutTexts, { offerId })).rejects.toThrow('sin traducir');
  await f.admin.action(api.translations.translatePending, { offerId, language: 'pt', checkoutOnly: true });
  expect(sentTexts(calls)).toContain('Beneficio especial');
  expect(sentTexts(calls)).not.toContain(content.hero.title);
  expect(sentTexts(calls)).not.toContain('Nunca enviar');
  await f.admin.mutation(api.stores.publishCheckoutTexts, { offerId });
  expect((await checkout(f, 'tienda-pt')).content.postPurchaseBenefits.title).toBe('PT Beneficio especial');
});

it('retries invalid post-purchase copy when opening a market instead of showing the original', async () => {
  const f = await fixture();
  await publish(f);
  const offerId = f.offerId;
  const title = 'Beneficio para {nombre}';
  await f.admin.mutation(api.landings.savePurchaseDraft, { offerId, content: {
    ...content, postPurchaseBenefits: { enabled: true, title, subtitle: '', items: [] },
  } });
  await f.admin.mutation(api.stores.publishCheckoutTexts, { offerId });
  await open(f, 'pt');
  mockClaude({ translate: text => text === title ? 'Benefício' : 'PT ' + text });
  await translate(f);
  expect((await row(f, title)).text).toBeUndefined();
  expect((await checkout(f, 'tienda-pt')).content.postPurchaseBenefits?.title).not.toBe(title);
  const retry = mockClaude();
  await translate(f);
  expect(sentTexts(retry)).toEqual([title]);
  expect((await checkout(f, 'tienda-pt')).content.postPurchaseBenefits.title).toBe('PT ' + title);
});
