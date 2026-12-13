import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { backend, signedIn, openStore, claudeReply } from './helpers';
import { createAdvancedQuizTemplate, createQuizTemplate, newStep, validateQuiz } from '../shared/quiz.js';
import { STORE_LANGUAGES } from '../shared/languages.js';

vi.mock('../convex/lib/analytics_ip', async original => ({ ...await original(), requestIp: vi.fn(async () => '192.0.2.1') }));
const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// A fake translator: "PT " in front of every text, markers kept, like the model is told to.
// A text `translate` returns undefined for is left out of the answer; `broken` answers no JSON.
function mockClaude({ translate = text => `PT ${text}`, broken = false } = {}) {
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const items = JSON.parse(body.messages[0].content).flatMap(({ index, text }) => {
      const answer = translate(text);
      return answer === undefined ? [] : [{ index, text: answer }];
    });
    return claudeReply(broken ? 'not json' : JSON.stringify({ items }));
  });
  return calls;
}

// An offer written in Spanish and its Spanish store, the original market, at «tienda». Its
// products are ready in Portuguese too: a Portuguese store sells once its address shows something.
async function fixture(store = {}) {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const opened = await openStore(admin, { name: 'Tienda', language: 'es', languages: ['es', 'pt'], translated: true, subdomain: 'tienda', main: { key: 'main', name: 'Ebook', price: 2700 }, ...store });
  return { t, admin, ...opened };
}
// The Portuguese market of the offer, at «tienda-pt».
const openPortuguese = (f, market = {}) => f.admin.mutation(api.stores.create, { offerId: f.offerId, language: 'pt', status: 'active', subdomain: 'tienda-pt', prices: f.prices, ...market });

// A short quiz in Spanish: a choice that can jump ahead, a text, the contact and a result whose
// title carries two markers. `title` tells one version from another.
const RESULT = '{{contact:name}}, tu resultado: {{answer:choice}}';
function spanishQuiz(title = 'Elegí tu objetivo') {
  const quiz = createAdvancedQuizTemplate('Guía');
  const jumps = [{ target: 'contact', when: { mode: 'all', conditions: [{ ref: 'answer:choice', operator: 'eq', value: 'option1' }] } }];
  quiz.steps = [{ ...newStep('single', 'choice'), title, jumps }, newStep('text', 'extra'), { ...newStep('contact', 'contact'), required: true }];
  quiz.calculations = [];
  quiz.results = [{ id: 'general', default: true, title: RESULT, blocks: [{ id: 'offer', type: 'offer' }] }];
  return quiz;
}
// The same document with the translator's prefix taken off every text.
const unprefixed = document => JSON.parse(JSON.stringify(document, (key, value) => typeof value === 'string' ? value.replace(/^PT /, '') : value));

const save = (f, storeId, quiz) => f.admin.mutation(api.quizzes.save, { storeId, quiz });
const publish = async (f, storeId, quiz) => {
  if (quiz) await save(f, storeId, quiz);
  await f.admin.mutation(api.quizzes.publish, { storeId });
};
const unpublish = (f, storeId) => f.admin.mutation(api.landings.unpublish, { storeId, kind: 'quiz' });
const copy = (f, storeId, replace) => f.admin.action(api.quizzes.createFromOriginal, { storeId, ...(replace === undefined ? {} : { replace }) });
const editor = (f, storeId) => f.admin.query(api.quizzes.get, { storeId });
const rows = (f, storeId) => f.admin.query(api.landings.list, { storeId });
// What a store shows to its visitors, and where its address leads.
const quizOf = (f, subdomain) => f.t.query(api.quizzes.publicConfig, { subdomain });
const checkout = (f, subdomain) => f.t.query(api.storefront.getCheckout, { subdomain });
// Everything the panel and the visitors read of a market's quiz.
const market = async (f, storeId, subdomain) => {
  const { landing, quiz } = await editor(f, storeId);
  return { landing, quiz, live: await quizOf(f, subdomain), rows: await rows(f, storeId) };
};
const NOTHING = { created: false, published: false, kept: 0 };

describe('each market has its own quiz', () => {
  it('saving and publishing the quiz of one market does not change the other market\'s', async () => {
    const f = await fixture();
    const spanish = spanishQuiz();
    await publish(f, f.storeId, spanish);
    const pt = await openPortuguese(f);
    const before = await market(f, f.storeId, 'tienda');
    expect(before).toMatchObject({ quiz: spanish, live: spanish, rows: [{ kind: 'quiz', language: 'es' }] });
    const portuguese = spanishQuiz('Escolha o seu objetivo');
    await save(f, pt, portuguese);
    expect(await market(f, f.storeId, 'tienda')).toEqual(before);
    // Saved only: the Portuguese address still shows nothing.
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    await publish(f, pt);
    expect(await market(f, f.storeId, 'tienda')).toEqual(before);
    const own = await market(f, pt, 'tienda-pt');
    expect(own).toMatchObject({ quiz: portuguese, live: portuguese, rows: [{ kind: 'quiz', language: 'pt' }] });
    expect(own.rows).toHaveLength(1);
    expect(own.landing._id).not.toBe(before.landing._id);
    expect(own.landing.publicationId).not.toBe(before.landing.publicationId);
    // And the other way round.
    await publish(f, f.storeId, spanishQuiz('Otra pregunta'));
    expect(await market(f, pt, 'tienda-pt')).toEqual(own);
    expect((await quizOf(f, 'tienda')).steps[0].title).toBe('Otra pregunta');
  });

  it('unpublishing the quiz of one market leaves the other live', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    const portuguese = spanishQuiz('Escolha o seu objetivo');
    await publish(f, pt, portuguese);
    await unpublish(f, pt);
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    // Its draft stays, to publish again.
    expect((await editor(f, pt)).quiz).toEqual(portuguese);
    expect((await quizOf(f, 'tienda')).steps[0].title).toBe('Elegí tu objetivo');
    expect((await checkout(f, 'tienda')).home).toBe('quiz');
    await publish(f, pt);
    await unpublish(f, f.storeId);
    expect(await quizOf(f, 'tienda')).toBeNull();
    expect((await quizOf(f, 'tienda-pt')).steps[0].title).toBe('Escolha o seu objetivo');
    expect((await checkout(f, 'tienda-pt')).home).toBe('quiz');
  });

  it('a market without a quiz shows none, even while the original market\'s is live', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    expect(await quizOf(f, 'tienda')).not.toBeNull();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    expect(await rows(f, pt)).toEqual([]);
    expect((await editor(f, pt)).landing).toBeNull();
    await expect(f.t.mutation(api.quizzes.start, { subdomain: 'tienda-pt', token: crypto.randomUUID() + crypto.randomUUID() })).rejects.toThrow(/not published/);
    await expect(publish(f, pt)).rejects.toThrow(/Guardá el quiz/);
  });
});

describe('a market without a quiz of its own', () => {
  it('a market without a quiz starts from the template named as that market reads the product', async () => {
    const f = await fixture();
    await f.admin.mutation(api.products.setTexts, { id: f.ids.main, language: 'pt', name: 'Guia de bolso', description: 'Um guia para começar' });
    const pt = await openPortuguese(f);
    const portuguese = await editor(f, pt);
    expect(portuguese.landing).toBeNull();
    expect(portuguese.quiz).toEqual(createQuizTemplate('Guia de bolso'));
    expect(portuguese.quiz.steps[0].title).toBe('Tu plan personalizado con Guia de bolso');
    expect(JSON.stringify(portuguese.quiz)).not.toContain('Ebook');
    // The original market reads the product as the offer wrote it.
    expect((await editor(f, f.storeId)).quiz).toEqual(createQuizTemplate('Ebook'));
    // Nothing is saved by opening the editor, and the template follows the name as it changes.
    expect(await rows(f, pt)).toEqual([]);
    await f.admin.mutation(api.products.setTexts, { id: f.ids.main, language: 'pt', name: 'Guia completo', description: 'Um guia para começar' });
    expect((await editor(f, pt)).quiz.steps[0].title).toBe('Tu plan personalizado con Guia completo');
  });
});

describe('a market starts from the quiz of the original market', () => {
  it('copies the live quiz translated, keeps ids, rules and markers, and publishes it', async () => {
    const f = await fixture();
    const spanish = spanishQuiz();
    await publish(f, f.storeId, spanish);
    const pt = await openPortuguese(f);
    const calls = mockClaude();
    expect(await copy(f, pt)).toEqual({ created: true, published: true, kept: 0 });
    // Translated into the language of the market that asked.
    expect(calls).toHaveLength(1);
    expect(calls[0].system).toContain(STORE_LANGUAGES.find(({ code }) => code === 'pt').variant);
    const { quiz, landing } = await editor(f, pt);
    expect(quiz.identity).toMatchObject({ name: 'PT Tu guía', backText: 'PT Atrás', skipText: 'PT Omitir', color: spanish.identity.color });
    expect(quiz.steps[0]).toMatchObject({
      id: 'choice', type: 'single', layout: 'list', title: 'PT Elegí tu objetivo', buttonText: 'PT Continuar',
      options: [{ id: 'option1', label: 'PT Primera opción', score: 1 }, { id: 'option2', label: 'PT Segunda opción', score: 2 }],
      jumps: spanish.steps[0].jumps,
    });
    expect(quiz.steps[2]).toMatchObject({ id: 'contact', type: 'contact', consentText: 'PT Quiero recibir novedades por email.' });
    expect(quiz.results[0]).toMatchObject({ id: 'general', title: `PT ${RESULT}`, blocks: [{ id: 'offer', type: 'offer' }] });
    // Nothing but the texts changed.
    expect(unprefixed(quiz)).toEqual(spanish);
    expect(validateQuiz(quiz, true)).toEqual([]);
    // It is this market's own row, and it is live at its address.
    expect(landing).toMatchObject({ kind: 'quiz', language: 'pt' });
    expect(landing.publicationId).toBeTruthy();
    expect(await rows(f, pt)).toHaveLength(1);
    expect(await quizOf(f, 'tienda-pt')).toEqual(quiz);
    expect((await checkout(f, 'tienda-pt')).home).toBe('quiz');
    const started = await f.t.mutation(api.quizzes.start, { subdomain: 'tienda-pt', token: crypto.randomUUID() + crypto.randomUUID() });
    expect(started).toMatchObject({ language: 'pt', quiz: { steps: [{ title: 'PT Elegí tu objetivo' }, {}, {}] } });
    // The original is as it was.
    expect(await quizOf(f, 'tienda')).toEqual(spanish);
  });

  it('copies and publishes the whole default funnel', async () => {
    const f = await fixture();
    const funnel = createQuizTemplate('Ebook');
    await publish(f, f.storeId, funnel);
    const pt = await openPortuguese(f);
    mockClaude();
    expect(await copy(f, pt)).toEqual({ created: true, published: true, kept: 0 });
    const live = await quizOf(f, 'tienda-pt');
    expect(validateQuiz(live, true)).toEqual([]);
    expect(unprefixed(live)).toEqual(funnel);
    expect(live.results[0].blocks.find(block => block.type === 'planSummary').title).toBe('PT {{contact:name}}, tu plan está *listo*');
  });

  it('copies what the original market shows, not its unpublished changes', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz('En vivo'));
    await save(f, f.storeId, spanishQuiz('Sin publicar'));
    const pt = await openPortuguese(f);
    mockClaude();
    expect(await copy(f, pt)).toEqual({ created: true, published: true, kept: 0 });
    expect((await editor(f, pt)).quiz.steps[0].title).toBe('PT En vivo');
    expect((await quizOf(f, 'tienda-pt')).steps[0].title).toBe('PT En vivo');
  });

  it('goes live at once and the address shows it once the store can sell', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    // Opened without a price: the market cannot sell yet.
    const pt = await openPortuguese(f, { prices: [] });
    mockClaude();
    expect(await copy(f, pt)).toEqual({ created: true, published: true, kept: 0 });
    expect((await editor(f, pt)).landing.publicationId).toBeTruthy();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    await f.admin.mutation(api.stores.setPrices, { id: pt, prices: f.prices });
    expect((await checkout(f, 'tienda-pt')).home).toBe('quiz');
    expect((await quizOf(f, 'tienda-pt')).steps[0].title).toBe('PT Elegí tu objetivo');
  });

  it('stays a draft while the original market has only a draft', async () => {
    const f = await fixture();
    const spanish = spanishQuiz();
    await save(f, f.storeId, spanish);
    const pt = await openPortuguese(f);
    mockClaude();
    expect(await copy(f, pt)).toEqual({ created: true, published: false, kept: 0 });
    const { quiz, landing } = await editor(f, pt);
    expect(quiz.steps[0].title).toBe('PT Elegí tu objetivo');
    expect(unprefixed(quiz)).toEqual(spanish);
    expect(landing).toMatchObject({ kind: 'quiz', language: 'pt' });
    expect(landing.publicationId).toBeUndefined();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    // Publishing the original later does not publish the copy.
    await publish(f, f.storeId);
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
  });

  it('stays a draft when the original market took its quiz off its address', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    await unpublish(f, f.storeId);
    const pt = await openPortuguese(f);
    mockClaude();
    expect(await copy(f, pt)).toEqual({ created: true, published: false, kept: 0 });
    expect((await editor(f, pt)).quiz.steps[0].title).toBe('PT Elegí tu objetivo');
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
  });

  it.each([
    ['leaves it out', () => undefined],
    ['answers it empty', () => '  '],
    ['changes a marker', text => `PT ${text.replace('{{answer:choice}}', '{{resposta:choice}}')}`],
    ['drops a marker', text => `PT ${text.replace('{{contact:name}}, ', '')}`],
    ['adds a marker', text => `PT ${text} {{answer:extra}}`],
  ])('keeps a text as written and does not publish when the translator %s', async (name, answer) => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    mockClaude({ translate: text => text === RESULT ? answer(text) : `PT ${text}` });
    const result = await copy(f, pt);
    expect(result).toMatchObject({ created: true, published: false });
    // One text was left as written.
    expect(result.kept).toBe(1);
    // The copy is saved for the seller to finish: that text in Spanish, the rest translated.
    const { quiz, landing } = await editor(f, pt);
    expect(quiz.results[0].title).toBe(RESULT);
    expect(quiz.steps[0].title).toBe('PT Elegí tu objetivo');
    expect(quiz.steps[0].options.map(option => option.label)).toEqual(['PT Primera opción', 'PT Segunda opción']);
    expect(landing.publicationId).toBeUndefined();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
  });

  it('keeps a text whose translation no longer fits where it goes, and saves the copy as a draft', async () => {
    const f = await fixture();
    const spanish = spanishQuiz();
    // Badges of the result: each one takes up to 80 characters.
    spanish.results[0].trust = ['Pago seguro', 'Acceso inmediato'];
    await publish(f, f.storeId, spanish);
    const pt = await openPortuguese(f);
    const long = `PT ${'pagamento protegido '.repeat(5)}`.trim();
    expect(long.length).toBeGreaterThan(80);
    mockClaude({ translate: text => text === 'Pago seguro' ? long : `PT ${text}` });
    expect(await copy(f, pt)).toEqual({ created: true, published: false, kept: 1 });
    // Only that badge stays as written: the copy is a quiz that can be saved and published.
    const { quiz, landing } = await editor(f, pt);
    expect(quiz.results[0].trust).toEqual(['Pago seguro', 'PT Acceso inmediato']);
    expect(quiz.results[0].title).toBe(`PT ${RESULT}`);
    expect(quiz.steps[0].title).toBe('PT Elegí tu objetivo');
    expect(validateQuiz(quiz, true)).toEqual([]);
    expect(unprefixed(quiz)).toEqual(spanish);
    expect(landing).toMatchObject({ kind: 'quiz', language: 'pt' });
    expect(landing.publicationId).toBeUndefined();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await checkout(f, 'tienda-pt')).toBeNull();
    // The seller finishes it and publishes it.
    await publish(f, pt, { ...quiz, results: [{ ...quiz.results[0], trust: ['Pagamento seguro', 'PT Acceso inmediato'] }] });
    expect((await quizOf(f, 'tienda-pt')).results[0].trust[0]).toBe('Pagamento seguro');
  });

  it('counts every text that does not fit, and one that lost its markers, together', async () => {
    const f = await fixture();
    const spanish = spanishQuiz();
    spanish.results[0].trust = ['Pago seguro', 'Acceso inmediato'];
    await publish(f, f.storeId, spanish);
    const pt = await openPortuguese(f);
    const long = text => `PT ${`${text} `.repeat(8)}`.trim();
    mockClaude({ translate: text => spanish.results[0].trust.includes(text) ? long(text) : text === RESULT ? 'PT sem marcadores' : `PT ${text}` });
    expect(await copy(f, pt)).toEqual({ created: true, published: false, kept: 3 });
    const { quiz } = await editor(f, pt);
    expect(quiz.results[0]).toMatchObject({ title: RESULT, trust: ['Pago seguro', 'Acceso inmediato'] });
    expect(quiz.steps[0].title).toBe('PT Elegí tu objetivo');
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
  });

  it('creates nothing when the translation fails', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    mockClaude({ broken: true });
    await expect(copy(f, pt)).rejects.toThrow(/No se pudo traducir/);
    expect(await rows(f, pt)).toEqual([]);
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    await expect(copy(f, pt)).rejects.toThrow(/ANTHROPIC_API_KEY/);
    expect(await rows(f, pt)).toEqual([]);
  });
});

describe('the copy never overwrites a quiz of the market', () => {
  it('leaves the edits of the market on a second call, and replaces them only when asked', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    const calls = mockClaude();
    await copy(f, pt);
    const copied = (await editor(f, pt)).quiz;
    const edited = { ...copied, steps: copied.steps.map((step, index) => index ? step : { ...step, title: 'Escolha o seu objetivo' }) };
    await save(f, pt, edited);
    const asked = calls.length;
    expect(await copy(f, pt)).toEqual(NOTHING);
    expect(await copy(f, pt, false)).toEqual(NOTHING);
    // Nothing was sent to translate, and the draft and what is live are as the market left them.
    expect(calls).toHaveLength(asked);
    expect((await editor(f, pt)).quiz).toEqual(edited);
    expect(await quizOf(f, 'tienda-pt')).toEqual(copied);
    expect(await copy(f, pt, true)).toEqual({ created: true, published: true, kept: 0 });
    expect((await editor(f, pt)).quiz).toEqual(copied);
    expect(await quizOf(f, 'tienda-pt')).toEqual(copied);
    expect(await rows(f, pt)).toHaveLength(1);
  });

  it('leaves a quiz written in the market from scratch', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    const portuguese = spanishQuiz('Escolha o seu objetivo');
    await save(f, pt, portuguese);
    const calls = mockClaude();
    expect(await copy(f, pt)).toEqual(NOTHING);
    expect(calls).toHaveLength(0);
    expect((await editor(f, pt)).quiz).toEqual(portuguese);
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    // Replacing a quiz the market had not published leaves the copy a draft: it is never put on
    // the air for the seller.
    expect(await copy(f, pt, true)).toEqual({ created: true, published: false, kept: 0 });
    expect((await editor(f, pt)).quiz.steps[0].title).toBe('PT Elegí tu objetivo');
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    // Once the market shows its quiz, a new copy replaces what is live.
    await publish(f, pt, portuguese);
    expect(await copy(f, pt, true)).toEqual({ created: true, published: true, kept: 0 });
    expect((await quizOf(f, 'tienda-pt')).steps[0].title).toBe('PT Elegí tu objetivo');
  });

  it('leaves a quiz the market got while the copy was being translated', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    const portuguese = spanishQuiz('Escolha o seu objetivo');
    // The market had no quiz when the copy started; its seller saves one before the translation is back.
    const calls = mockClaude();
    const translator = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, init) => { await save(f, pt, portuguese); return translator(url, init); });
    expect(await copy(f, pt)).toEqual(NOTHING);
    expect(calls).toHaveLength(1);
    expect((await editor(f, pt)).quiz).toEqual(portuguese);
    expect((await editor(f, pt)).landing.publicationId).toBeUndefined();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    expect(await rows(f, pt)).toHaveLength(1);
  });

  it('saves a translated copy over a quiz of the market only when told to replace it', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    const portuguese = spanishQuiz('Escolha o seu objetivo');
    await save(f, pt, portuguese);
    const translated = spanishQuiz('PT Elegí tu objetivo');
    const saveCopy = (as, args) => as.mutation(internal.quizzes.saveCopy, { storeId: pt, quiz: translated, publish: true, replace: false, ...args });
    expect(await saveCopy(f.admin)).toEqual({ created: false, published: false });
    expect(await saveCopy(f.admin, { publish: false })).toEqual({ created: false, published: false });
    expect((await editor(f, pt)).quiz).toEqual(portuguese);
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    // A live quiz of the market is not overwritten either, nor taken off its address.
    await publish(f, pt);
    expect(await saveCopy(f.admin)).toEqual({ created: false, published: false });
    expect(await market(f, pt, 'tienda-pt')).toMatchObject({ quiz: portuguese, live: portuguese });
    await expect(saveCopy(f.t, { replace: true })).rejects.toThrow();
    expect((await editor(f, pt)).quiz).toEqual(portuguese);
    // Told to replace, the copy is saved; it goes live only when asked to.
    expect(await saveCopy(f.admin, { replace: true, publish: false })).toEqual({ created: true, published: false });
    expect(await market(f, pt, 'tienda-pt')).toMatchObject({ quiz: translated, live: portuguese });
    expect(await saveCopy(f.admin, { replace: true })).toEqual({ created: true, published: true });
    expect(await quizOf(f, 'tienda-pt')).toEqual(translated);
    expect(await rows(f, pt)).toHaveLength(1);
  });
});

describe('nothing to copy', () => {
  it('in the original market itself, nor while the original market has no quiz', async () => {
    const f = await fixture();
    const pt = await openPortuguese(f);
    const calls = mockClaude();
    // The original market has no quiz yet.
    expect((await editor(f, pt)).original).toBeNull();
    expect((await editor(f, f.storeId)).original).toBeNull();
    expect(await copy(f, pt)).toEqual(NOTHING);
    expect(await copy(f, pt, true)).toEqual(NOTHING);
    expect(await rows(f, pt)).toEqual([]);
    // A draft in the original market is enough to start from.
    const spanish = spanishQuiz();
    await save(f, f.storeId, spanish);
    expect((await editor(f, pt)).original).toBe('es');
    // The original market copies from nobody.
    expect((await editor(f, f.storeId)).original).toBeNull();
    expect(await copy(f, f.storeId)).toEqual(NOTHING);
    expect(await copy(f, f.storeId, true)).toEqual(NOTHING);
    expect((await editor(f, f.storeId)).quiz).toEqual(spanish);
    expect(await rows(f, f.storeId)).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it('the quiz of another market is not an original: replacing keeps what the market has', async () => {
    const f = await fixture();
    const pt = await openPortuguese(f);
    const portuguese = spanishQuiz('Escolha o seu objetivo');
    await publish(f, pt, portuguese);
    const calls = mockClaude();
    // Only the Portuguese market has a quiz: neither market has an original to copy.
    expect((await editor(f, f.storeId)).original).toBeNull();
    expect((await editor(f, pt)).original).toBeNull();
    expect(await copy(f, f.storeId)).toEqual(NOTHING);
    expect(await copy(f, pt, true)).toEqual(NOTHING);
    expect(calls).toHaveLength(0);
    expect(await rows(f, f.storeId)).toEqual([]);
    expect((await editor(f, pt)).quiz).toEqual(portuguese);
    expect(await quizOf(f, 'tienda-pt')).toEqual(portuguese);
  });
});

describe('who copies, and what the copy is afterwards', () => {
  it('only an admin copies the quiz', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    const visitor = await signedIn(f.t, 'buyer@example.com');
    const calls = mockClaude();
    await expect(f.t.action(api.quizzes.createFromOriginal, { storeId: pt })).rejects.toThrow();
    await expect(f.t.action(api.quizzes.createFromOriginal, { storeId: pt, replace: true })).rejects.toThrow();
    await expect(visitor.action(api.quizzes.createFromOriginal, { storeId: pt })).rejects.toThrow(/no tiene acceso/);
    await expect(visitor.action(api.quizzes.createFromOriginal, { storeId: pt, replace: true })).rejects.toThrow(/no tiene acceso/);
    expect(calls).toHaveLength(0);
    expect(await rows(f, pt)).toEqual([]);
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
  });

  it('the two quizzes are independent: editing the original does not change the copy', async () => {
    const f = await fixture();
    await publish(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    mockClaude();
    await copy(f, pt);
    const copied = await market(f, pt, 'tienda-pt');
    await save(f, f.storeId, spanishQuiz('Otra pregunta'));
    expect(await market(f, pt, 'tienda-pt')).toEqual(copied);
    await publish(f, f.storeId);
    expect(await market(f, pt, 'tienda-pt')).toEqual(copied);
    await unpublish(f, f.storeId);
    expect(await market(f, pt, 'tienda-pt')).toEqual(copied);
    expect(copied.live.steps[0].title).toBe('PT Elegí tu objetivo');
    // Nor does editing the copy reach the original.
    await publish(f, f.storeId);
    await publish(f, pt, spanishQuiz('Escolha o seu objetivo'));
    expect((await quizOf(f, 'tienda')).steps[0].title).toBe('Otra pregunta');
    expect((await editor(f, f.storeId)).quiz.steps[0].title).toBe('Otra pregunta');
  });
});

describe('removing a market', () => {
  it('deletes its quiz and its publications, and leaves the other market\'s quiz', async () => {
    const f = await fixture();
    const spanish = spanishQuiz();
    await publish(f, f.storeId, spanish);
    const pt = await openPortuguese(f);
    mockClaude();
    await copy(f, pt);
    // A second publication of the Portuguese quiz.
    await publish(f, pt, spanishQuiz('Escolha o seu objetivo'));
    const stored = () => f.t.run(async ctx => ({ landings: await ctx.db.query('landings').collect(), publications: await ctx.db.query('quizPublications').collect() }));
    const before = await stored();
    expect(before.landings.map(row => row.language).sort()).toEqual(['es', 'pt']);
    expect(before.publications).toHaveLength(3);
    const original = await market(f, f.storeId, 'tienda');
    await f.admin.mutation(api.stores.remove, { id: pt });
    const after = await stored();
    expect(after.landings).toHaveLength(1);
    expect(after.landings[0]).toMatchObject({ _id: original.landing._id, kind: 'quiz', language: 'es' });
    expect(after.publications.map(publication => publication._id)).toEqual([original.landing.publicationId]);
    expect(await market(f, f.storeId, 'tienda')).toEqual(original);
    expect(original.live).toEqual(spanish);
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
    // The market opened again starts without a quiz.
    const again = await openPortuguese(f);
    expect(await rows(f, again)).toEqual([]);
    expect((await editor(f, again)).landing).toBeNull();
    expect(await quizOf(f, 'tienda-pt')).toBeNull();
  });

  it('deletes a quiz that was only a draft', async () => {
    const f = await fixture();
    await save(f, f.storeId, spanishQuiz());
    const pt = await openPortuguese(f);
    await save(f, pt, spanishQuiz('Escolha o seu objetivo'));
    await f.admin.mutation(api.stores.remove, { id: pt });
    const left = await f.t.run(ctx => ctx.db.query('landings').collect());
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ language: 'es', quizDraft: { steps: [{ title: 'Elegí tu objetivo' }, {}, {}] } });
  });
});

describe('the address of a store has one writer', () => {
  const HTML = '<a href="/checkout">Comprar</a>';

  it('quiz and custom landing saves take no address; stores.setSubdomain changes it', async () => {
    const f = await fixture();
    await expect(f.admin.mutation(api.quizzes.save, { storeId: f.storeId, subdomain: 'otro', quiz: spanishQuiz() })).rejects.toThrow(/subdomain/);
    await expect(f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, subdomain: 'otro', html: HTML })).rejects.toThrow(/subdomain/);
    // Not even the address the store already has.
    await expect(f.admin.mutation(api.quizzes.save, { storeId: f.storeId, subdomain: 'tienda', quiz: spanishQuiz() })).rejects.toThrow(/subdomain/);
    await expect(f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, subdomain: 'tienda', html: HTML })).rejects.toThrow(/subdomain/);
    expect(await rows(f, f.storeId)).toEqual([]);
    // The same saves without it go through and leave the address alone.
    await save(f, f.storeId, spanishQuiz());
    await f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, html: HTML });
    expect((await f.admin.query(api.stores.get, { id: f.storeId })).subdomain).toBe('tienda');
    await f.admin.mutation(api.stores.setSubdomain, { id: f.storeId, subdomain: 'nuevo' });
    expect((await f.admin.query(api.stores.get, { id: f.storeId })).subdomain).toBe('nuevo');
    expect((await editor(f, f.storeId)).subdomain).toBe('nuevo');
    expect((await f.admin.query(api.custom_landings.get, { storeId: f.storeId })).subdomain).toBe('nuevo');
    await expect(f.t.mutation(api.stores.setSubdomain, { id: f.storeId, subdomain: 'hack' })).rejects.toThrow();
  });

  it('a store without an address saves and publishes its quiz, and stays without one', async () => {
    const f = await fixture({ subdomain: undefined });
    const spanish = spanishQuiz();
    await save(f, f.storeId, spanish);
    const saved = await editor(f, f.storeId);
    expect(saved.landing.quizDraft.steps).toHaveLength(spanish.steps.length);
    expect(saved.subdomain).toBe('');
    await publish(f, f.storeId);
    await f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, html: HTML });
    expect((await editor(f, f.storeId)).subdomain).toBe('');
    expect((await f.t.run(ctx => ctx.db.get(f.storeId))).subdomain).toBeUndefined();
    // The copy of the original's quiz gives no address either.
    const pt = await openPortuguese(f, { subdomain: undefined });
    mockClaude();
    expect(await copy(f, pt)).toMatchObject({ created: true, published: true });
    expect((await f.t.run(ctx => ctx.db.get(pt))).subdomain).toBeUndefined();
  });
});
