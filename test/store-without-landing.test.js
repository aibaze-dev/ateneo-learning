import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { api } from './api';
import { backend, signedIn, openStore, content, mockStripe, claudeReply, WEBHOOK_SECRET } from './helpers';
import { createAdvancedQuizTemplate, createQuizTemplate, initialSession, validateAnswer } from '../shared/quiz.js';
import { QUIZ_COPY, quizCopy, quizError, quizLanguage } from '../shared/quiz-copy.js';
import { EMPTY_CHECKOUT } from '../shared/checkout-content.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { QuizPlayer } from '../src/storefront/Quiz.jsx';
import { checkoutDefaults, checkoutConfig } from '../shared/checkout-copy.js';

vi.mock('../convex/lib/analytics_ip', async original => ({ ...await original(), requestIp: vi.fn(async () => '192.0.2.1') }));
const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only'); vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// The store opens at «guide»; `subdomain: undefined` opens it without an address.
async function fixture(store = {}) {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const opened = await openStore(admin, { translated: true, name: 'Tienda', subdomain: 'guide', main: { key: 'guide', name: 'Guía', price: 2700 }, ...store });
  return { t, admin, ...opened };
}
// Each store has its own quiz: `storeId` names another store of the offer.
const saveQuiz = (f, quiz = createQuizTemplate('Guía'), storeId = f.storeId) => f.admin.mutation(api.quizzes.save, { storeId, quiz });
const publishQuiz = (f, storeId = f.storeId) => f.admin.mutation(api.quizzes.publish, { storeId });
const checkoutView = f => f.t.query(api.storefront.getCheckout, { subdomain: 'guide' });
// A text of the saved checkout that its view carries, to tell which version is live.
const withMark = text => ({ ...content, guarantee: { ...content.guarantee, text } });
// The checkout belongs to the offer: it is saved and published there, apart from the quiz.
const saveCheckout = (f, value) => f.admin.mutation(api.offer_checkout.saveDraft, { offerId: f.offerId, content: value });
const publishCheckout = (f, as = f.admin) => as.mutation(api.offer_checkout.publish, { offerId: f.offerId });
const buy = f => f.t.action(api.checkout.start, { subdomain: 'guide', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path' });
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
    // No custom landing holds the address.
    expect(await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).toBeNull();
    expect(await checkoutView(f)).toMatchObject({ home: 'quiz', offer: { main: { price: 2700 } } });
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(true);
  });

  it('never publishes a checkout draft with the quiz, even on first publication', async () => {
    const f = await fixture();
    await saveQuiz(f);
    await saveCheckout(f, withMark('Primera'));
    await publishQuiz(f);
    expect((await checkoutView(f)).content.guarantee.text).toBe('');
    await publishCheckout(f);
    await saveCheckout(f, withMark('Segunda'));
    expect((await checkoutView(f)).content.guarantee.text).toBe('Primera');
    await publishQuiz(f);
    expect((await checkoutView(f)).content.guarantee.text).toBe('Primera');
  });

  it('publishes the checkout on its own, for admins only', async () => {
    const f = await fixture();
    await saveQuiz(f);
    await publishQuiz(f);
    await saveCheckout(f, withMark('Nueva'));
    await expect(publishCheckout(f, f.t)).rejects.toThrow();
    const other = await signedIn(f.t, 'buyer@example.com');
    await expect(publishCheckout(f, other)).rejects.toThrow();
    expect((await checkoutView(f)).content.guarantee.text).not.toBe('Nueva');
    await publishCheckout(f);
    expect((await checkoutView(f)).content.guarantee.text).toBe('Nueva');
    // The quiz keeps the address.
    expect((await checkoutView(f)).home).toBe('quiz');
  });

  it('keeps the published checkout when there is no saved draft to publish', async () => {
    const f = await fixture();
    await saveQuiz(f);
    await publishQuiz(f);
    const live = { ...content, guarantee: { ...content.guarantee, text: 'En vivo' } };
    await f.t.run(ctx => ctx.db.patch(f.offerId, { purchasePublished: live, purchaseDraft: undefined }));
    await publishQuiz(f);
    await publishCheckout(f);
    expect((await savedOffer(f)).purchasePublished.guarantee.text).toBe('En vivo');
  });

  it('shows the saved checkout translated in a store of another language, with its fixed texts in that language', async () => {
    const f = await fixture({ language: 'es', languages: ['es', 'pt'] });
    await saveQuiz(f);
    const benefits = { enabled: true, title: 'Lo que te llevás', subtitle: '', items: [{ title: 'Plan semanal', description: '', icon: 'check' }] };
    await saveCheckout(f, { ...EMPTY_CHECKOUT, postPurchaseBenefits: benefits });
    await publishQuiz(f);
    // The Portuguese store sells through a quiz of its own.
    const portuguese = await openPortuguese(f);
    await saveQuiz(f, createQuizTemplate('Guia'), portuguese);
    await publishQuiz(f, portuguese);
    // A text the Portuguese store cannot read yet stops the publication.
    await expect(publishCheckout(f)).rejects.toThrow('sin traducir');
    mockTranslator();
    await f.admin.action(api.translations.translatePending, { offerId: f.offerId, language: 'pt' });
    await publishCheckout(f);
    const view = await f.t.query(api.storefront.getCheckout, { subdomain: 'guide-pt' });
    expect(view.home).toBe('quiz');
    // The store sells in Portuguese, and Stripe's form follows the store.
    expect(view.store.language).toBe('pt');
    expect(checkoutConfig(view).paymentLocale).toBe('pt');
    expect(view.content.postPurchaseBenefits).toMatchObject({ title: 'PT Lo que te llevás', items: [{ title: 'PT Plan semanal' }] });
    // The fixed texts of the checkout are never translated: they are the ones of the language.
    expect(checkoutConfig(view).pay).toBe(checkoutDefaults('pt').pay);
    expect(JSON.stringify(view.content.checkout)).not.toContain('PT ');
    // The store in the offer's language shows them as written.
    const original = await checkoutView(f);
    expect(original.store.language).toBe('es');
    expect(checkoutConfig(original).paymentLocale).toBe('es');
    expect(checkoutConfig(original).pay).toBe(checkoutDefaults('es').pay);
    expect(original.content.postPurchaseBenefits).toMatchObject({ title: 'Lo que te llevás', items: [{ title: 'Plan semanal' }] });
  });
});

describe('a store that sells only through its checkout', () => {
  it('stays closed until the seller opens it, then takes orders without a landing or a quiz', async () => {
    const f = await fixture({ subdomain: 'guide' });
    expect(await checkoutView(f)).toBeNull();
    await expect(f.t.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true })).rejects.toThrow();
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect(await checkoutView(f)).toMatchObject({ home: 'checkout', subdomain: 'guide', offer: { main: { price: 2700 } } });
    expect(await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).toBeNull();
    expect((await f.admin.query(api.stores.list, {}))[0].published).toBe(true);
    mockStripe();
    await buy(f);
    const orders = await f.t.run(ctx => ctx.db.query('orders').collect());
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ origin: 'direct', total: 2700 });
    // The checkout on its own has no landing row: its orders name none, however often it is opened.
    expect(orders[0].landingId).toBeUndefined();
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect(await f.admin.query(api.landings.list, { storeId: f.storeId })).toHaveLength(0);
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: false });
    expect(await checkoutView(f)).toBeNull();
    await expect(buy(f)).rejects.toThrow();
  });

  it('needs the store address', async () => {
    const f = await fixture({ subdomain: undefined });
    await expect(f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true })).rejects.toThrow(/subdominio/i);
  });

  it('shows the published checkout and never opens for a draft store', async () => {
    const f = await fixture({ subdomain: 'guide' });
    await saveCheckout(f, withMark('Mi marca'));
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    expect((await checkoutView(f)).content.guarantee.text).toBe('');
    await publishCheckout(f);
    expect(await checkoutView(f)).toMatchObject({ home: 'checkout', content: { guarantee: { text: 'Mi marca' } } });
    await f.admin.mutation(api.stores.setStatus, { id: f.storeId, status: 'draft' });
    expect((await f.admin.query(api.stores.get, { id: f.storeId })).directCheckout).toBe(true);
    expect(await checkoutView(f)).toBeNull();
  });

  it('gives way to the quiz when it is published', async () => {
    const f = await fixture({ subdomain: 'guide' });
    await f.admin.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
    await saveQuiz(f);
    expect((await checkoutView(f)).home).toBe('checkout');
    await publishQuiz(f);
    expect((await checkoutView(f)).home).toBe('quiz');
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

describe('the quiz of each store of an offer', () => {
  it('names no language of its own: its fixed texts follow the language of its store', async () => {
    const f = await fixture({ language: 'es', languages: ['es', 'pt'] });
    const quiz = createQuizTemplate('Guía');
    await saveQuiz(f, { ...quiz, identity: { ...quiz.identity, language: 'pt' } });
    // A language written in the quiz is not kept, and publishing it never moves the store.
    expect((await f.admin.query(api.quizzes.get, { storeId: f.storeId })).quiz.identity.language).toBeUndefined();
    await publishQuiz(f);
    expect((await f.t.run(ctx => ctx.db.get(f.storeId))).language).toBe('es');
    // The same quiz saved from the Portuguese store is that store's own, and reads in its language.
    const other = await openPortuguese(f);
    await saveQuiz(f, { ...quiz, identity: { ...quiz.identity, language: 'es' } }, other);
    expect((await f.admin.query(api.quizzes.get, { storeId: other })).quiz.identity.language).toBeUndefined();
    await publishQuiz(f, other);
    const start = subdomain => f.t.mutation(api.quizzes.start, { subdomain, token: crypto.randomUUID() + crypto.randomUUID() });
    const spanish = await start('guide');
    expect(spanish.language).toBe('es');
    expect(spanish.quiz.identity.language).toBeUndefined();
    expect(quizLanguage(spanish.quiz, spanish.language)).toBe('es');
    const portuguese = await start('guide-pt');
    expect(portuguese.language).toBe('pt');
    expect(portuguese.quiz.identity.language).toBeUndefined();
    expect(quizLanguage(portuguese.quiz, portuguese.language)).toBe('pt');
  });
});
