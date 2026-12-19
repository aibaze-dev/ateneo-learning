import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { campaign, campaignEnv, paidSession } from './campaign-fixture';
import { claudeReply, mockResend, mockStripe, rows, sendWebhook, startCheckout, stripeEvent } from './helpers';
import { createQuizTemplate, newStep } from '../shared/quiz.js';
import { recoveryReport } from '../shared/recovery-report.js';
import { emailRedirect } from '../src/storefront/useEmailReturn.js';

vi.mock('../convex/lib/analytics_ip', async original => ({ ...await original(), requestIp: async () => '192.0.2.1' }));
campaignEnv();
afterEach(() => vi.useRealTimers());

const subdomain = 'inversion';
const buyer = { name: 'Compradora', email: 'buyer@example.com' };
const attribution = { source: 'instagram', content: 'Organizar el ahorro' };

async function advance(t, minutes) {
  vi.advanceTimersByTime(minutes * 60_000);
  // A due step reserves the message and enqueues its delivery in a separate job.
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
}

async function abandon(t, sessionId) {
  await advance(t, 31);
  const event = stripeEvent('checkout.session.expired', { id: sessionId, payment_status: 'unpaid' });
  expect((await sendWebhook(t, event)).status).toBe(200);
  await advance(t, 9);
}

async function confirm(t, sessionId, amount) {
  // A locally signed fixture with the live flag exercises the revenue path.
  const event = { ...paidSession(sessionId, amount), livemode: true };
  expect((await sendWebhook(t, event)).status).toBe(200);
  expect((await sendWebhook(t, event)).status).toBe(200);
  await advance(t, 0);
}

function mockClaude() {
  const calls = [];
  const previous = globalThis.fetch;
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-only');
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return previous(url, init);
    const input = JSON.parse(JSON.parse(init.body).messages[0].content);
    if (input.text) return claudeReply(JSON.stringify({
      language: 'es', goal: input.text.includes('Ahorrar') ? 'Ahorrar' : 'Invertir', audience: '', tone: '',
      benefits: [], problems: [], objections: [], differentiators: [],
    }));
    calls.push(input);
    // Exercise the localized fallback when generation is refused.
    return claudeReply(null, { stopReason: 'refusal' });
  });
  return calls;
}

async function publish(admin, storeId, title) {
  await admin.mutation(api.custom_landings.save, { storeId, html: '<p>' + title + '</p><a href="/checkout">Comprar {{price}}</a>' });
  await admin.mutation(api.custom_landings.publish, { storeId });
}

async function visit({ t, admin, storeId }, origin) {
  if (origin === 'custom') {
    await publish(admin, storeId, 'Ahorrar');
    await advance(t, 0);
    const { landingBriefId } = await t.query(api.storefront.getHome, { subdomain });
    return { origin, landingBriefId, attribution };
  }
  if (origin !== 'quiz') return { origin, attribution };
  const quiz = createQuizTemplate('Ebook');
  quiz.steps = [newStep('single', 'choice')];
  quiz.calculations = [];
  quiz.results = [{ id: 'general', default: true, title: 'Resultado', blocks: [{ id: 'offer', type: 'offer' }] }];
  await admin.mutation(api.quizzes.save, { storeId, quiz });
  await admin.mutation(api.quizzes.publish, { storeId });
  const token = crypto.randomUUID() + crypto.randomUUID();
  const data = await t.mutation(api.quizzes.start, { subdomain, token, attribution });
  await t.mutation(api.quizzes.saveAnswer, {
    token, revision: data.session.revision, commandId: crypto.randomUUID(), direction: 'next', value: data.quiz.steps[0].options[0].id,
  });
  return { origin, quizToken: token };
}

// Follow the URL Resend actually received. No quiz token, browser storage or private
// database IDs from the first device are available to the returning visitor.
async function follow(t, message) {
  const url = new URL(message.body.text.match(/https:[^\s]+#return=[^\s]+/)[0]);
  const { state: { emailReturn, purchaseSession }, to } = emailRedirect(url);
  expect(to.hash).toBe('');
  const { flow, token, navigationId } = emailReturn;
  const [, prefix, market, destination] = to.pathname.split('/');
  expect([prefix, market]).toEqual(['l', subdomain]);
  const link = { subdomain: market, flow, token, ...(purchaseSession && { sessionId: purchaseSession }) };
  const view = await t.query(api.email_returns.resolve, link);
  expect(destination).toBe({ post: 'post-purchase', checkout: 'checkout', offer: 'oferta' }[view.destination]);
  expect(await t.mutation(api.email_returns.click, { ...link, navigationId, destination: view.destination })).toBe(true);
  return { link, view };
}

async function checkReport({ admin, storeId }, from, flow, payment) {
  const report = recoveryReport(flow);
  const scope = { storeId, flow, from, through: Date.now() };
  for (const series of ['sequence', 'email', 'click', 'payment', ...(flow === 'cart' ? ['checkout'] : [])]) {
    const result = await admin.query(api.recovery_report.page, { ...scope, series, cursor: null });
    expect(result.isDone).toBe(true);
    report.addPage(result.page);
  }
  const data = report.finish();
  expect(data.rows).toHaveLength(1);
  expect(data.rows[0].key).toBe(buyer.email);
  expect(data.total).toMatchObject({ recipients: 1, buyers: 1, clicks: 1, conversion: 1, attributed: payment.amount, assisted: 0 });
  expect(data.total.payments).toMatchObject([{ id: payment._id, emailId: payment.emailCredit.emailId, at: payment.paidAt }]);
  const credited = data.steps.find(step => step.step === payment.emailCredit.step);
  expect(credited).toMatchObject({ sent: 1, clicks: 1, conversion: 1, attributed: payment.amount });
  const detail = await admin.query(api.recovery_report.detail, { storeId, flow, orderId: data.total.payments[0].orderId });
  expect(detail.bought).toBe(true);
  expect(detail.emails.find(email => email.emailId === payment.emailCredit.emailId)).toMatchObject({ status: 'sent', personalized: false });
}

it.each([
  ['custom', true, 1], ['quiz', true, 1], ['direct', true, 1], ['direct', false, 5], ['direct', true, 5],
])('recovers both purchases from %s (promotion enabled: %s, cart step %i)', async (origin, promotion, step) => {
  const setup = await campaign({ language: 'es' });
  const { t, admin, storeId, offerId, ids } = setup;
  await admin.mutation(api.offers.update, { id: offerId, downsell: { enabled: promotion, percent: 20 } });
  vi.stubEnv('RESEND_API_KEY', 're_test_only');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  mockStripe();
  const { emails } = mockResend();
  const copies = mockClaude();
  vi.useFakeTimers();
  const from = Date.now();
  const entry = await visit(setup, origin);
  const upsellProductIds = [ids.upsellA];
  const initial = await startCheckout(t, { ...entry, upsellProductIds, elements: true });
  await t.mutation(api.checkout.saveBuyerDraft, { sessionId: initial.sessionId, ...buyer });
  if (origin === 'custom') await publish(admin, storeId, 'Invertir');
  await abandon(t, initial.sessionId);
  if (step === 5) {
    // The 72 h email offers the main product alone only with an active promotion.
    for (const minutes of [320, 18 * 60, 48 * 60]) await advance(t, minutes);
    expect(emails).toHaveLength(4);
  }
  const message = emails.at(-1);
  if (origin === 'custom') {
    for (let index = 0; index < 2; index++) {
      await follow(t, message);
      await advance(t, 1);
    }
  }
  const lastClick = Date.now();
  const cart = await follow(t, message);
  const discounted = step === 5 && promotion;
  expect(cart.view).toMatchObject({
    destination: discounted ? 'offer' : 'checkout', upsellProductIds: discounted ? [] : upsellProductIds, buyer,
  });
  const resumed = await startCheckout(t, {
    returnToken: cart.link.token, upsellProductIds: cart.view.upsellProductIds, downsell: cart.view.downsell, elements: true,
  });
  expect(resumed.total).toBe(discounted ? 2160 : 3600);
  await confirm(t, resumed.sessionId, resumed.total);
  expect(await t.query(api.email_returns.resolve, cart.link)).toBeNull();

  const parentSessionId = resumed.sessionId;
  const additional = fromEmail => t.action(api.checkout.startPostPurchase, {
    parentSessionId, via: 'path', attemptId: crypto.randomUUID(), elements: true, fromEmail,
  });
  await t.mutation(api.post_purchase.viewed, { sessionId: parentSessionId });
  const child = await additional(false);
  await abandon(t, child.sessionId);
  const help = await follow(t, emails.at(-1));
  expect(help.link).toMatchObject({ flow: 'post', sessionId: parentSessionId });
  const delivery = () => t.query(api.storefront.getDelivery, { sessionId: help.link.sessionId });
  expect((await delivery()).postPurchaseOffer).toMatchObject({ resumePayment: true, buyer });
  const retry = await additional(true);
  expect(retry.sessionId).not.toBe(child.sessionId);
  expect(retry.total).toBe(4700);
  await confirm(t, retry.sessionId, retry.total);
  const receipt = await delivery();
  expect(receipt).toMatchObject({ status: 'paid', postPurchaseOffer: null });
  expect(receipt.deliveries).toHaveLength(discounted ? 3 : 4);

  const [first, mother, failed, paid] = await rows(t, 'orders');
  expect(mother).toMatchObject({ origin, attribution, restoredFromOrderId: first._id, buyer });
  for (const order of [failed, paid]) expect(order).toMatchObject({ parentOrderId: mother._id, attribution });
  expect(copies[0]).toMatchObject({ status: 'expired' });
  for (const input of copies) {
    expect(input.ad).toBe(attribution.content);
    if (origin === 'custom') expect(input.landing.goal).toBe('Ahorrar');
    if (origin === 'quiz') expect(input.profile).toMatchObject({ kind: 'quiz', result: 'Resultado' });
  }
  expect(copies.at(-1)).toMatchObject({ post: { name: 'Curso avanzado' }, behavior: { viewed: true, startedPayment: true } });
  expect(JSON.stringify(copies)).not.toContain(buyer.email);
  expect(await rows(t, 'emailClicks')).toHaveLength(origin === 'custom' ? 4 : 2);
  const payments = (await rows(t, 'transactions')).filter(row => row.status === 'paid');
  expect(payments).toMatchObject([
    { orderId: mother._id, emailCredit: { flow: 'cart', kind: 'attributed', at: lastClick, step } },
    { orderId: paid._id, emailCredit: { flow: 'post', kind: 'attributed', step: 5 } },
  ]);
  await checkReport(setup, from, 'cart', payments[0]);
  await checkReport(setup, from, 'post', payments[1]);
});

it('pauses both promotional flows without blocking delivery or replaying skipped steps', async () => {
  const { t } = await campaign();
  vi.stubEnv('RESEND_API_KEY', 're_test_only');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  vi.stubEnv('PROMOTIONAL_EMAILS_PAUSED', 'all');
  mockStripe();
  const { emails } = mockResend();
  vi.useFakeTimers();
  const cart = await startCheckout(t);
  await t.mutation(api.checkout.saveBuyerDraft, { sessionId: cart.sessionId, ...buyer });
  await abandon(t, cart.sessionId);
  const paused = { delivery: { status: 'skipped', error: 'promotions_paused' } };
  expect(await rows(t, 'recoveryEmails')).toMatchObject([paused]);

  const paid = await startCheckout(t);
  await confirm(t, paid.sessionId, paid.total);
  await advance(t, 12 * 60);
  expect(await rows(t, 'postPurchaseEmails')).toMatchObject([{ step: 3, ...paused }]);
  expect(emails).toHaveLength(1);
  expect((await t.query(api.storefront.getDelivery, { sessionId: paid.sessionId })).deliveries).toHaveLength(2);
  vi.stubEnv('PROMOTIONAL_EMAILS_PAUSED', '');
  await advance(t, 12 * 60);
  expect(await rows(t, 'postPurchaseEmails')).toMatchObject([{ step: 3, ...paused }, { step: 1, delivery: { status: 'sent' } }]);
  expect(emails).toHaveLength(2);
});
