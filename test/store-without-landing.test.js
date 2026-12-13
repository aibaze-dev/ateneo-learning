import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { api } from './api';
import { backend, signedIn, openStore, content, mockStripe, claudeReply, WEBHOOK_SECRET } from './helpers';
import { createAdvancedQuizTemplate, createQuizTemplate, initialSession, validateAnswer } from '../shared/quiz.js';
import { QUIZ_COPY, quizCopy, quizError, quizLanguage } from '../shared/quiz-copy.js';
import { EMPTY_CONTENT } from '../src/templates/content.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { QuizPlayer } from '../src/storefront/Quiz.jsx';
import { checkoutDefaults, checkoutConfig } from '../shared/checkout-copy.js';

vi.mock('../convex/lib/analytics_ip', async original => ({ ...await original(), requestIp: vi.fn(async () => '192.0.2.1') }));
const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only'); vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function fixture(store = {}) {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const opened = await openStore(admin, { translated: true, name: 'Tienda', main: { key: 'guide', name: 'Guía', price: 2700 }, ...store });
  return { t, admin, ...opened };
}
const saveQuiz = (f, quiz = createQuizTemplate('Guía')) => f.admin.mutation(api.quizzes.save, { storeId: f.storeId, subdomain: 'guide', quiz });
const publishQuiz = f => f.admin.mutation(api.quizzes.publish, { storeId: f.storeId });
const saveLanding = (f, draft = content) => f.admin.mutation(api.landings.saveDraft, { storeId: f.storeId, subdomain: 'guide', template: 'classic', draft });
const checkoutView = f => f.t.query(api.storefront.getCheckout, { subdomain: 'guide' });
// A text of the saved content that the checkout view carries, to tell which version is live.
const withMark = text => ({ ...content, guarantee: { ...content.guarantee, text } });
const buy = f => f.t.action(api.checkout.start, { subdomain: 'guide', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path' });
// The checkout texts belong to the offer.
const savedOffer = f => f.admin.query(api.offers.get, { id: f.offerId });
// A second store of the same offer, in Portuguese (the fixture needs languages: ['es', 'pt']).
const openPortuguese = f => f.admin.mutation(api.stores.create, { offerId: f.offerId, language: 'pt', status: 'active', subdomain: 'guide-pt', prices: f.prices });
// Claude answering every text it is sent with "PT " in front.
const mockTranslator = () => vi.stubGlobal('fetch', async (url, init) => claudeReply(JSON.stringify({ items: JSON.parse(JSON.parse(init.body).messages[0].content).map(({ index, text }) => ({ index, text: `PT ${text}` })) })));

describe('a store that sells only through its quiz', () => {
  it('provides the public language before an offer exists and hides draft stores', async () => {
    const f = await fixture({ language: 'lt' });
    await saveQuiz(f);
    const language = () => f.t.query(api.storefront.getLanguage, { subdomain: 'guide' });
    expect(await checkoutView(f)).toBeNull();
    expect(await language()).toBe('lt');
    await f.t.run(ctx => ctx.db.patch(f.storeId, { status: 'draft' }));
    expect(await language()).toBeNull();
    expect(await f.t.query(api.storefront.getLanguage, { subdomain: 'missing' })).toBeNull();
  });

  it('opens the checkout and says that the store address leads to the quiz', async () => {
    const f = await fixture();
    await saveQuiz(f);
    expect(await checkoutView(f)).toBeNull();
    await publishQuiz(f);
    expect(await f.t.query(api.storefront.getLanding, { subdomain: 'guide' })).toBeNull();
    expect(await checkoutView(f)).toMatchObject({ home: 'quiz', offer: { main: { price: 2700 } } });
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(true);
  });

  it('never publishes a checkout draft with the quiz, even on first publication', async () => {
    const f = await fixture();
    await saveQuiz(f);
    const save = text => f.admin.mutation(api.landings.savePurchaseDraft, { offerId: f.offerId, content: withMark(text) });
    await save('Primera');
    await publishQuiz(f);
    expect((await checkoutView(f)).content.guarantee.text).toBe('');
    await f.admin.mutation(api.stores.publishCheckoutTexts, { offerId: f.offerId });
    await save('Segunda');
    expect((await checkoutView(f)).content.guarantee.text).toBe('Primera');
    await publishQuiz(f);
    expect((await checkoutView(f)).content.guarantee.text).toBe('Primera');
  });

  it('leaves the checkout texts to the landing once the landing is published', async () => {
    const f = await fixture();
    await saveQuiz(f);
    await saveLanding(f, withMark('Publicada'));
    await f.admin.mutation(api.landings.publish, { storeId: f.storeId });
    await saveLanding(f, withMark('Borrador'));
    await publishQuiz(f);
    expect(await checkoutView(f)).toMatchObject({ home: 'landing', content: { guarantee: { text: 'Publicada' } } });
  });

  it('paints the checkout and its popups with the quiz color until a landing is published', async () => {
    const f = await fixture();
    const quiz = createQuizTemplate('Guía');
    await saveQuiz(f, { ...quiz, identity: { ...quiz.identity, color: '#e83e8c' } });
    await saveLanding(f, { ...content, style: { accentColor: '#f56b20', buttonColor: '#112233' } });
    await publishQuiz(f);
    expect((await checkoutView(f)).content.style).toEqual({ accentColor: '#e83e8c', buttonColor: '' });
    // The saved texts keep the landing's own color for the day it is published.
    expect((await savedOffer(f)).purchasePublished).toBeUndefined();
    await f.admin.mutation(api.landings.publish, { storeId: f.storeId });
    expect((await checkoutView(f)).content.style.accentColor).toBe('#f56b20');
  });

  it('publishes the checkout texts on their own, for admins only', async () => {
    const f = await fixture();
    await saveQuiz(f);
    await publishQuiz(f);
    await f.admin.mutation(api.landings.savePurchaseDraft, { offerId: f.offerId, content: withMark('Nueva') });
    await expect(f.t.mutation(api.stores.publishCheckoutTexts, { id: f.storeId })).rejects.toThrow();
    const other = await signedIn(f.t, 'buyer@example.com');
    await expect(other.mutation(api.stores.publishCheckoutTexts, { id: f.storeId })).rejects.toThrow();
    expect((await checkoutView(f)).content.guarantee.text).not.toBe('Nueva');
    await f.admin.mutation(api.stores.publishCheckoutTexts, { id: f.storeId });
    expect((await checkoutView(f)).content.guarantee.text).toBe('Nueva');
    // The landing itself stays unpublished.
    expect(await f.t.query(api.storefront.getLanding, { subdomain: 'guide' })).toBeNull();
  });

  it('keeps the published checkout texts when there is no saved draft to publish', async () => {
    const f = await fixture();
    await saveQuiz(f);
    await publishQuiz(f);
    const live = { ...content, guarantee: { ...content.guarantee, text: 'En vivo' } };
    await f.t.run(ctx => ctx.db.patch(f.offerId, { purchasePublished: live, purchaseDraft: undefined }));
    await publishQuiz(f);
    await f.admin.mutation(api.stores.publishCheckoutTexts, { id: f.storeId });
    expect((await savedOffer(f)).purchasePublished.guarantee.text).toBe('En vivo');
  });

  it('shows the saved checkout texts translated in a store of another language that has no landing', async () => {
    const f = await fixture({ language: 'es', languages: ['es', 'pt'] });
    await saveQuiz(f);
    await f.admin.mutation(api.landings.savePurchaseDraft, { storeId: f.storeId, content: { ...EMPTY_CONTENT, checkout: { pay: 'Pagar {importe} ahora' } } });
    await publishQuiz(f);
    await openPortuguese(f);
    mockTranslator();
    await f.admin.action(api.translations.translatePending, { offerId: f.offerId, language: 'pt' });
    const view = await f.t.query(api.storefront.getCheckout, { subdomain: 'guide-pt' });
    expect(view.home).toBe('quiz');
    // The store sells in Portuguese, and Stripe's form follows the store.
    expect(view.store.language).toBe('pt');
    expect(checkoutConfig(view).paymentLocale).toBe('pt');
    expect(view.content.hero.title).toBe('');
    expect(checkoutConfig(view).pay).toBe(checkoutDefaults('pt').pay);
    expect(JSON.stringify(view.content.checkout)).not.toContain('PT ');
    // The store in the offer's language shows them as written.
    const original = await checkoutView(f);
    expect(original.store.language).toBe('es');
    expect(checkoutConfig(original).paymentLocale).toBe('es');
    expect(checkoutConfig(original).pay).toBe(checkoutDefaults('es').pay);
  });
});

describe('a store that sells only through its checkout', () => {
  it('stays closed until the seller opens it, then takes orders without a landing or a quiz', async () => {
    const f = await fixture({ subdomain: 'guide' });
    expect(await checkoutView(f)).toBeNull();
    await expect(f.t.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true })).rejects.toThrow();
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect(await checkoutView(f)).toMatchObject({ home: 'checkout', subdomain: 'guide', offer: { main: { price: 2700 } } });
    expect(await f.t.query(api.storefront.getLanding, { subdomain: 'guide' })).toBeNull();
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(true);
    mockStripe();
    await buy(f);
    const orders = await f.t.run(ctx => ctx.db.query('orders').collect());
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ origin: 'direct', total: 2700 });
    // Opening it twice does not create a second draft landing.
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect(await f.admin.query(api.landings.list, { storeId: f.storeId })).toHaveLength(1);
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: false });
    expect(await checkoutView(f)).toBeNull();
    await expect(buy(f)).rejects.toThrow();
  });

  it('needs the store address', async () => {
    const f = await fixture();
    await expect(f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true })).rejects.toThrow(/subdominio/i);
  });

  it('shows the saved texts and never opens for a draft store', async () => {
    const f = await fixture();
    await saveLanding(f);
    await f.admin.mutation(api.landings.savePurchaseDraft, { offerId: f.offerId, content: withMark('Mi marca') });
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect((await checkoutView(f)).content.guarantee.text).toBe('');
    await f.admin.mutation(api.stores.publishCheckoutTexts, { offerId: f.offerId });
    expect(await checkoutView(f)).toMatchObject({ home: 'checkout', content: { guarantee: { text: 'Mi marca' } } });
    await f.admin.mutation(api.stores.setStatus, { id: f.storeId, status: 'draft' });
    expect((await f.admin.query(api.stores.get, { id: f.storeId })).directCheckout).toBe(true);
    expect(await checkoutView(f)).toBeNull();
  });

  it('gives way to the landing and the quiz when they are published', async () => {
    const f = await fixture({ subdomain: 'guide' });
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    await saveQuiz(f);
    await publishQuiz(f);
    expect((await checkoutView(f)).home).toBe('quiz');
    await saveLanding(f);
    await f.admin.mutation(api.landings.publish, { storeId: f.storeId });
    expect((await checkoutView(f)).home).toBe('landing');
  });
});

describe('the fixed texts of the public quiz', () => {
  it('translate every answer error the quiz can raise', () => {
    const quiz = createAdvancedQuizTemplate('Guía');
    const raised = new Set();
    const attempt = (step, value) => { try { validateAnswer(step, value); } catch (error) { raised.add(error.message); } };
    for (const step of quiz.steps) for (const value of [null, 'x', ['x'], ['x', 'x'], -1e9, { value: 1, unit: 'x' }, { value: -1e9, unit: step.units?.[0]?.id }, 'a'.repeat(2001), '2026-02-30', { name: 'Ana', email: 'no' }]) attempt({ ...step, required: true }, value);
    attempt({ type: 'contact', nameRequired: true }, 'x');
    expect(raised.size).toBeGreaterThan(6);
    for (const language of STORE_LANGUAGE_CODES.filter(code => code !== 'en')) for (const message of raised) expect(quizError(QUIZ_COPY[language], message), `${language}: ${message}`).not.toBe(message);
    expect(quizError(QUIZ_COPY.es, 'Algo que escribió el servidor')).toBe('Algo que escribió el servidor');
  });

  it('follow the language written in the quiz, then the store, then English', () => {
    expect(quizLanguage({ identity: { language: 'pt' } }, 'es')).toBe('pt');
    expect(quizLanguage({ identity: {} }, 'es')).toBe('es');
    expect(quizLanguage({ identity: { language: 'xx' } }, undefined)).toBe('en');
    expect(quizCopy(undefined, 'lt').continue).toBe('Tęsti');
  });

  it('show on the screen in the store language, with nothing left in English', () => {
    const quiz = createQuizTemplate('Guía');
    quiz.steps = [{ id: 'contacto', type: 'contact', title: 'Tus datos', emailRequired: true }];
    const render = language => renderToStaticMarkup(createElement(QuizPlayer, { quiz, session: initialSession(quiz), language, preview: true, onCommand() {}, onCheckout() {} }));
    const spanish = render('es');
    expect(spanish).toContain('Nombre (opcional)');
    expect(spanish).toContain('Tu nombre');
    expect(spanish).toContain('Continuar');
    expect(spanish).toContain('Progreso del quiz');
    for (const english of ['Name', 'Your name', 'Continue', 'Quiz progress', 'you@email.com']) expect(spanish).not.toContain(english);
    expect(render(undefined)).toContain('Name (optional)');
    expect(render('pt')).toContain('Seu nome');
  });
});

describe('a quiz in the stores of its offer', () => {
  it('names no language of its own: its fixed texts follow the language of each store', async () => {
    const f = await fixture({ language: 'es', languages: ['es', 'pt'] });
    const quiz = createQuizTemplate('Guía');
    await saveQuiz(f, { ...quiz, identity: { ...quiz.identity, language: 'pt' } });
    // A language written in the quiz is not kept, and publishing it never moves the store.
    expect((await f.admin.query(api.quizzes.get, { storeId: f.storeId })).quiz.identity.language).toBeUndefined();
    await publishQuiz(f);
    expect((await f.t.run(ctx => ctx.db.get(f.storeId))).language).toBe('es');
    await openPortuguese(f);
    const start = subdomain => f.t.mutation(api.quizzes.start, { subdomain, token: crypto.randomUUID() + crypto.randomUUID() });
    const spanish = await start('guide');
    expect(spanish.language).toBe('es');
    expect(spanish.quiz.identity.language).toBeUndefined();
    expect(quizLanguage(spanish.quiz, spanish.language)).toBe('es');
    const portuguese = await start('guide-pt');
    expect(portuguese.language).toBe('pt');
    expect(quizLanguage(portuguese.quiz, portuguese.language)).toBe('pt');
  });
});
