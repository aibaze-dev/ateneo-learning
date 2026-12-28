import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './api';
import { backend, signedIn, openStore, openCheckout, rows, startCheckout, mockStripe, mockResend, mockEmailit, claudeReply, paidSession, sendWebhook, stripeEvent, WEBHOOK_SECRET } from './helpers';
import { quizProfile } from '../convex/lib/recovery_profile';
import { checkRecoveryCopy } from '../convex/lib/recovery_ai';

const ADMIN = 'failed-owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function store(admin, subdomain, language = 'en') {
  const { offerId, storeId, ids } = await openStore(admin, { name: subdomain, language, main: { key: 'main', name: 'Libro principal', price: 1000 } });
  await openCheckout(admin, storeId, subdomain);
  return { offerId, storeId, productId: ids.main };
}

// An order of `storeId` with the given status and buyer, as the checkout and webhook leave it.
const order = (t, { offerId, storeId, productId }, status, buyer, extra = {}) => t.run(ctx => ctx.db.insert('orders', {
  storeId, offerId, attemptId: crypto.randomUUID(), status, currency: 'USD', total: 1000,
  items: [{ productId, name: 'Libro principal', role: 'main', price: 1000 }],
  ...(buyer ? { buyer, buyerEmailKey: buyer.email.trim().toLowerCase() } : {}), ...extra,
}));

// The first (or second) automatic email of an order, as the scheduler runs it.
const send = (t, orderId, step = 1) => t.mutation(internal.recovery.sendAutomatic, { orderId, step });
const recoveryRow = (t, id) => t.run(ctx => ctx.db.get(id));
const started = { recoveryStartedAt: 1 };

// The historic step keys 1, 2 and 3 still identify the same three messages.
const copy = { subject: 'Ana, tu plan te espera', title: 'Te falta un paso', intro: 'Hola Ana,\nNos contaste que querés bajar de peso.', focusTitle: 'Lo que querés lograr', focus: ['Bajar de peso'], ps: 'P.D.: volvé cuando quieras.' };
const simple = { ...copy, intro: 'Hola Ana,\nTu pedido sigue disponible.', focus: [], focusTitle: '' };
const copies = [simple, { ...simple, subject: 'Lo que querías lograr', title: 'Tu objetivo sigue en pie' }, { ...simple, subject: 'Una última nota', title: 'Por si seguís con la idea', ps: '' }];
const claudeEmails = (emails, language = 'en') => claudeReply(JSON.stringify({
  language, copiesByStep: Object.fromEntries(emails.map((entry, index) => [index + 1, entry])),
}));
function mockClaude(reply = data => data.language === 'es' ? claudeEmails([copy], 'es') : claudeEmails(copies)) {
  const realFetch = globalThis.fetch;
  const requests = [];
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return realFetch(url, init);
    requests.push(JSON.parse(init.body));
    return reply(JSON.parse(requests.at(-1).messages[0].content));
  });
  return requests;
}

describe('failed checkouts', () => {
  it('is admin-only', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const mine = await store(admin, 'privada');
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(stranger.query(api.recovery.automation, { storeId: mine.storeId })).rejects.toThrow();
    await expect(stranger.query(api.recovery.errorsByStore, {})).rejects.toThrow();
    // Nothing is sent by hand.
    await expect(admin.mutation(api.recovery.send, { storeId: mine.storeId, email: 'ana@example.com' })).rejects.toThrow();
  });

  it('emails a recovery link to the checkout in the store language', async () => {
    vi.stubEnv('EMAIL_MARKETING_FROM', undefined);
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const mine = await store(admin, 'recupero', 'pt');
    const orderId = await order(t, mine, 'expired', { email: 'ana@example.com', name: 'Ana' });
    vi.useFakeTimers();
    const resend = mockResend();
    const recoveryId = await send(t, orderId);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(resend.emails).toHaveLength(1);
    const { body } = resend.emails[0];
    expect(body.from).toBe('Tienda <ventas@example.com>');
    expect(body.to).toEqual(['ana@example.com']);
    expect(body.subject).toBe('Sua compra na Libro principal está esperando por você');
    expect(body.html).toContain('<html lang="pt">');
    expect(body.html).toContain('https://shop.example.com/l/recupero/checkout?utm_source=email&amp;utm_medium=recovery');
    expect(body.html).toContain('Libro principal');
    expect(body.text).toContain('Olá Ana,');
    expect(await recoveryRow(t, recoveryId)).toMatchObject({ delivery: { status: 'sent' }, sequence: { orderId, step: 1 } });
  });

  it('skips the email if the person buys while it is on its way', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const mine = await store(admin, 'compro');
    const orderId = await order(t, mine, 'expired', { email: 'eva@example.com', name: 'Eva' });
    vi.useFakeTimers();
    const resend = mockResend();
    const recoveryId = await send(t, orderId);
    // The same email never runs twice.
    expect(await send(t, orderId)).toBeNull();
    await order(t, mine, 'paid', { email: 'eva@example.com', name: 'Eva' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(resend.emails).toHaveLength(0);
    expect((await recoveryRow(t, recoveryId)).delivery).toMatchObject({ status: 'skipped', error: 'status_changed' });
  });

  describe('personal texts written by Claude', () => {
    // A failed order that came from a finished quiz of the store's market (`language`), with the
    // publication the person saw.
    async function quizOrder(t, mine, language, buyer) {
      const quiz = {
        steps: [
          { id: 'goal', type: 'single', title: '¿Cuál es tu <b>objetivo</b>?', options: [{ id: 'o1', label: 'Bajar de peso' }, { id: 'o2', label: 'Ganar fuerza' }] },
          { id: 'tip', type: 'info', title: 'Dato útil' },
          { id: 'weight', type: 'number', title: '¿Cuánto pesás?', suffix: 'kg' },
          { id: 'contact', type: 'contact', title: 'Tus datos' },
        ],
        calculations: [], results: [{ id: 'general', default: true, title: 'Tu plan está listo' }],
      };
      return t.run(async ctx => {
        const landingId = await ctx.db.insert('landings', { offerId: mine.offerId, language, kind: 'quiz' });
        const publicationId = await ctx.db.insert('quizPublications', { offerId: mine.offerId, landingId, content: quiz });
        const sessionId = await ctx.db.insert('quizSessions', {
          storeId: mine.storeId, landingId, publicationId, tokenHash: 'hash', revision: 4, lastCommand: 'c', currentStep: null,
          history: ['goal', 'tip', 'weight', 'contact'], answers: { goal: 'o1', weight: 80, contact: { name: buyer.name, email: buyer.email, consent: true } },
          calculations: {}, resultId: 'general', completedAt: Date.now(), updatedAt: Date.now(),
        });
        return ctx.db.insert('orders', {
          storeId: mine.storeId, offerId: mine.offerId, attemptId: crypto.randomUUID(), status: 'expired', recoveryStartedAt: 1, currency: 'USD', total: 1000, origin: 'quiz', quizSessionId: sessionId,
          items: [{ productId: mine.productId, name: 'Libro principal', role: 'main', price: 1000 }], buyer, buyerEmailKey: buyer.email,
        });
      });
    }
    beforeEach(() => {
      vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
      vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-only');
    });

    it('writes the email from the quiz answers, without the buyer email, and keeps the fixed layout', async () => {
      const t = backend();
      const admin = await signedIn(t, ADMIN);
      const mine = await store(admin, 'quizrecupero', 'es');
      const orderId = await quizOrder(t, mine, 'es', { email: 'ana@example.com', name: 'Ana' });
      vi.useFakeTimers();
      const requests = mockClaude();
      const resend = mockResend();
      await send(t, orderId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      expect(requests).toHaveLength(1);
      const sent = JSON.parse(requests[0].messages[0].content);
      expect(sent.profile).toEqual({ kind: 'quiz', result: 'Tu plan está listo', answers: [{ question: '¿Cuál es tu objetivo?', answer: 'Bajar de peso' }, { question: '¿Cuánto pesás?', answer: '80 kg' }] });
      expect(sent).toMatchObject({ name: 'Ana', status: 'expired', language: 'es', product: { name: 'Libro principal' } });
      expect(JSON.stringify(requests[0])).not.toContain('ana@example.com');
      expect(requests[0].system).toContain('Español');

      const { body } = resend.emails[0];
      expect(body.subject).toBe(copy.subject);
      expect(body.html).toContain('Te falta un paso');
      expect(body.html).toContain('Nos contaste que querés bajar de peso');
      expect(body.html).toMatch(/font-weight:800[^>]*>Hola Ana,<\/p>/);
      expect(body.text).toContain('Hola Ana,\n\nNos contaste');
      expect(body.html).toContain('Bajar de peso');
      expect(body.html).toContain('P.D.: volvé cuando quieras.');
      expect(body.html).toContain('https://shop.example.com/l/quizrecupero/checkout?utm_source=email&amp;utm_medium=recovery');
      expect(body.text).toContain('LO QUE QUERÉS LOGRAR');
      const { rows: [row] } = await admin.query(api.recovery.automation, { storeId: mine.storeId });
      expect(row.emails[0]).toMatchObject({ status: 'sent', personalized: true, updatedAt: expect.any(Number) });
    });

    it('sends the fixed texts when Claude fails or writes something the template must not show', async () => {
      const t = backend();
      const admin = await signedIn(t, ADMIN);
      const mine = await store(admin, 'fijo');
      const anaOrder = await order(t, mine, 'expired', { email: 'ana@example.com', name: 'Ana' }, started);
      const leoOrder = await order(t, mine, 'failed', { email: 'leo@example.com', name: 'Leo' }, started);
      vi.useFakeTimers();
      const replies = [() => claudeEmails([{ ...copy, intro: 'Mirá https://otra.example y volvé.' }]), () => { throw new Error('offline'); }];
      const requests = mockClaude(() => replies.shift()());
      const resend = mockResend();
      await send(t, anaOrder);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      await send(t, leoOrder);
      await t.finishAllScheduledFunctions(vi.runAllTimers);

      // The SDK retries a network error itself, so the second email may ask more than once.
      expect([...new Set(requests.map(request => JSON.parse(request.messages[0].content).status))]).toEqual(['expired', 'failed']);
      expect(resend.emails).toHaveLength(2);
      for (const { body } of resend.emails) {
        expect(body.html).not.toContain('otra.example');
        expect(body.text).toContain('Finish my purchase');
      }
      const { rows } = await admin.query(api.recovery.automation, { storeId: mine.storeId });
      expect(rows.map(row => row.emails[0].personalized)).toEqual([false, false]);
      const saved = await t.run(ctx => ctx.db.query('recoveryEmails').collect());
      expect(saved.map(row => row.copy)).toEqual(['fixed', 'fixed']);
      // Nothing usable was written, so the next email of each person asks again.
      expect(saved.map(row => row.copiesByStep)).toEqual([undefined, undefined]);
    });

    it('asks Claude once: a Resend retry sends the same texts', async () => {
      const t = backend();
      const admin = await signedIn(t, ADMIN);
      const mine = await store(admin, 'reintento');
      const orderId = await order(t, mine, 'expired', { email: 'ana@example.com', name: 'Ana' }, { origin: 'direct' });
      vi.useFakeTimers();
      const requests = mockClaude();
      const resend = mockResend([500, 200]);
      const recoveryId = await send(t, orderId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await recoveryRow(t, recoveryId)).delivery).toMatchObject({ status: 'sent', attempts: 2 });
      expect(requests).toHaveLength(1);
      expect(resend.emails).toHaveLength(2);
      expect(resend.emails.map(email => email.body.subject)).toEqual([copy.subject, copy.subject]);
      expect(resend.emails[1]).toEqual(resend.emails[0]);
      // The checkout on its own has no answers: only the product is known.
      expect(JSON.parse(requests[0].messages[0].content).profile).toEqual({ kind: 'product' });
    });

    it('checks the generated texts and reads quiz answers as text', () => {
      expect(checkRecoveryCopy(copy, 'es')).toEqual(copy);
      for (const bad of [{ intro: 'Ahora a 49,90 zł' }, { title: '50% menos' }, { ps: 'Escribinos a hola@tienda.com' }, { subject: '' }, { intro: '<b>Hola</b>' }]) expect(checkRecoveryCopy({ ...copy, ...bad }, 'es')).toBeNull();
      expect(checkRecoveryCopy({ ...copy, intro: 'No te enojes: bajar de 73 a 63 kg lleva su tiempo.' }, 'es')).not.toBeNull();
      expect(checkRecoveryCopy({ ...copy, focusTitle: '' }, 'es')).toMatchObject({ focusTitle: '', focus: [] });
      const content = { steps: [{ id: 'areas', type: 'multiple', title: 'Zonas', options: [{ id: 'a', label: 'Brazos' }, { id: 'b', label: 'Piernas' }] }, { id: 'c', type: 'contact', title: 'Datos' }], calculations: [], results: [{ id: 'r', default: true, title: 'Perfil' }] };
      expect(quizProfile(content, { history: ['areas', 'c'], answers: { areas: ['a', 'b'], c: { email: 'x@example.com' } }, resultId: 'r' })).toEqual({ kind: 'quiz', result: 'Perfil', answers: [{ question: 'Zonas', answer: 'Brazos, Piernas' }] });
    });
  });
});

describe('automatic recovery emails', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const ana = { email: 'ana@example.com', name: 'Ana' };
  let t, admin, mine, resend, sessions;
  beforeEach(async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
    t = backend();
    admin = await signedIn(t, ADMIN);
    mine = await store(admin, 'automatica');
    vi.useFakeTimers();
    resend = mockResend();
    sessions = 0;
  });
  // An open checkout that Stripe then reports as ended.
  async function abandon(buyer = ana, { type = 'checkout.session.expired', extra } = {}) {
    const orderId = await order(t, mine, 'pending', buyer, { checkoutStartedAt: Date.now(), ...extra });
    const id = `cs_test_auto${++sessions}`;
    await t.run(ctx => ctx.db.insert('transactions', { orderId, status: 'pending', amount: 1000, currency: 'USD', stripeCheckoutSessionId: id, deliveries: [] }));
    const event = stripeEvent(type, { id, payment_status: 'unpaid' });
    expect((await sendWebhook(t, event)).status).toBe(200);
    return { orderId, event };
  }
  // Lets time pass, then runs whatever became due (the email itself is queued by the automatic send).
  async function pass(ms) {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 4; i++) { await t.finishInProgressScheduledFunctions(); vi.advanceTimersByTime(1); }
  }
  const planned = () => t.run(async ctx => (await ctx.db.system.query('_scheduled_functions').collect()).filter(job => job.name.includes('sendAutomatic')));
  const list = async () => (await admin.query(api.recovery.automation, { storeId: mine.storeId })).rows;

  const mail = () => t.run(ctx => ctx.db.query('recoveryEmails').collect());
  async function cardAttempt() {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    const stripe = mockStripe();
    const { sessionId, orderId } = await startCheckout(t, { subdomain: 'automatica', elements: true });
    expect(stripe.requests[0].body['payment_intent_data[metadata][orderId]']).toBe(orderId);
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, ...ana });
    const intent = {
      id: 'pi_test_1', metadata: { orderId }, amount: 1000, currency: 'usd',
      status: 'requires_payment_method', last_payment_error: { code: 'card_declined' },
    };
    const session = { id: sessionId, status: 'open', payment_status: 'unpaid', client_reference_id: orderId, payment_intent: intent.id };
    const previous = globalThis.fetch;
    vi.stubGlobal('fetch', async (url, init) => {
      if (url === 'https://api.stripe.com/v1/payment_intents/' + intent.id) return Response.json(intent);
      if (url === 'https://api.stripe.com/v1/checkout/sessions/' + sessionId) return Response.json(session);
      return previous(url, init);
    });
    const decline = stripeEvent('payment_intent.payment_failed', intent);
    return { sessionId, orderId, intent, session, decline };
  }

  it('checks Stripe again when the buyer pays during verification before the payment webhook arrives', async () => {
    const { decline, session } = await cardAttempt();
    const checks = mockEmailit(() => {
      session.payment_status = 'paid';
      return new Response(null, { status: 503 });
    });
    await sendWebhook(t, decline);
    await pass(10 * MINUTE);
    expect(checks).toHaveLength(1);
    expect((await mail())[0].delivery).toMatchObject({ status: 'skipped', error: 'active_checkout' });
    expect(resend.emails).toHaveLength(0);
  });

  it('replaces only the first cart email, supports a retry before expiry and deduplicates webhooks', async () => {
    const { sessionId, orderId, decline } = await cardAttempt();
    await pass(4 * MINUTE);
    await sendWebhook(t, decline);
    await sendWebhook(t, decline);
    await sendWebhook(t, { ...decline, id: 'evt_repeated_attempt' });
    expect(await planned()).toHaveLength(5);
    expect((await rows(t, 'transactions'))[0].status).toBe('pending');
    expect((await list())[0].emails[0]).toMatchObject({ label: 'Ayuda de pago · 10 min', dueAt: Date.now() + 10 * MINUTE });
    await pass(9 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    await pass(MINUTE);
    expect(resend.emails).toHaveLength(1);
    const { body } = resend.emails[0];
    expect(body.subject).toBe('Your payment wasn’t completed');
    for (const content of [body.text, body.html]) {
      expect(content).toContain('Try another card or a different payment method.');
      expect(content).toContain('/l/automatica/soporte');
      expect(content).not.toContain('card_declined');
    }
    const [email] = await mail();
    expect(email).toMatchObject({ orderId, copy: 'fixed', sequence: { step: 1 }, delivery: { status: 'sent' } });
    const args = { subdomain: 'automatica', token: email.returnToken, flow: 'cart' };
    expect(await t.query(api.email_returns.resolve, args)).toMatchObject({ buyer: ana, destination: 'checkout' });
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: sessionId }));
    await pass(30 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    await pass(6 * HOUR);
    expect(resend.emails).toHaveLength(2);
    expect((await mail()).map(row => row.sequence.step)).toEqual([1, 4]);
  });

  it('blocks an existing help link while a new deferred payment is processing', async () => {
    const { sessionId, decline } = await cardAttempt();
    await sendWebhook(t, decline);
    await pass(11 * MINUTE);
    const [email] = await mail();
    const args = { subdomain: 'automatica', token: email.returnToken, flow: 'cart' };
    expect(await t.query(api.email_returns.resolve, args)).toMatchObject({ buyer: ana });
    await sendWebhook(t, paidSession(sessionId, 1000, { payment_status: 'unpaid', customer_details: ana }));
    expect(await t.query(api.email_returns.resolve, args)).toBeNull();
    await expect(startCheckout(t, { subdomain: args.subdomain, returnToken: args.token })).rejects.toThrow();
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: sessionId }));
    expect(await t.query(api.email_returns.resolve, args)).toMatchObject({ buyer: ana });
    await pass(31 * MINUTE);
    expect(resend.emails).toHaveLength(1);
  });

  it.each([5, 15])('moves unsent help to ten minutes after a deferred rejection at minute %i', async minute => {
    const { sessionId, decline } = await cardAttempt();
    await sendWebhook(t, decline);
    const [original] = await list();
    await sendWebhook(t, paidSession(sessionId, 1000, { payment_status: 'unpaid', customer_details: ana }));
    await pass(minute * MINUTE);
    const [skipped] = await mail();
    if (minute > 10) expect(skipped.delivery).toMatchObject({ status: 'skipped', error: 'active_checkout' });
    const failed = stripeEvent('checkout.session.async_payment_failed', { id: sessionId });
    const dueAt = Date.now() + 10 * MINUTE;
    await sendWebhook(t, failed);
    await pass(6 * MINUTE);
    await sendWebhook(t, { ...failed, id: 'evt_delayed_again' });
    const [updated] = await list();
    expect(updated.startedAt).toBe(original.startedAt);
    expect(updated.emails[0].dueAt).toBe(dueAt);
    expect(updated.emails.slice(1)).toEqual(original.emails.slice(1));
    await pass(3 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    await pass(MINUTE);
    expect(resend.emails.map(row => row.body.subject)).toEqual(['Your payment wasn’t completed']);
    const [help] = await mail();
    if (skipped) expect(help._id).toBe(skipped._id);
    expect(await t.query(api.email_returns.resolve, { subdomain: 'automatica', token: help.returnToken, flow: 'cart' })).toMatchObject({ buyer: ana });
    await pass(6 * HOUR);
    expect((await mail()).map(row => [row.sequence.step, row.delivery.status])).toEqual([[1, 'sent'], [4, 'sent']]);
  });

  it('keeps the rescheduled help ahead of a nearby commercial step', async () => {
    const { sessionId, decline } = await cardAttempt();
    await sendWebhook(t, decline);
    await sendWebhook(t, paidSession(sessionId, 1000, { payment_status: 'unpaid' }));
    await pass(6 * HOUR - 5 * MINUTE);
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: sessionId }));
    await pass(5 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    await pass(5 * MINUTE);
    expect(resend.emails.map(row => row.body.subject)).toEqual(['Your payment wasn’t completed']);
    expect((await mail()).find(row => row.sequence.step === 4).delivery.status).toBe('skipped');
  });

  it('keeps the same message and idempotency key when a deferred payment interrupts a Resend retry', async () => {
    const { sessionId, decline } = await cardAttempt();
    const provider = mockResend([500, 200]);
    await sendWebhook(t, decline);
    await pass(10 * MINUTE);
    expect(provider.emails).toHaveLength(1);
    // Enabling Emailit between the original attempt and a reschedule must not enroll it.
    const checks = mockEmailit(() => new Response(null, { status: 503 }));
    await sendWebhook(t, paidSession(sessionId, 1000, { payment_status: 'unpaid' }));
    await pass(2 * MINUTE);
    expect((await mail())[0].delivery.error).toBe('active_checkout');
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: sessionId }));
    await pass(10 * MINUTE);
    expect(provider.emails).toHaveLength(2);
    expect(provider.emails[1]).toEqual(provider.emails[0]);
    expect(checks).toHaveLength(0);
    expect(await mail()).toMatchObject([{ delivery: { status: 'sent', attempts: 2 } }]);
  });

  it('rechecks for another purchase before sending the rescheduled help', async () => {
    const { sessionId, decline } = await cardAttempt();
    await sendWebhook(t, decline);
    await sendWebhook(t, paidSession(sessionId, 1000, { payment_status: 'unpaid' }));
    await pass(20 * MINUTE);
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: sessionId }));
    await order(t, mine, 'paid', ana);
    await pass(11 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    expect((await mail())[0].delivery.error).toBe('status_changed');
  });

  it('waits for Stripe on a verification failure and checks again before retrying', async () => {
    const { decline, intent } = await cardAttempt();
    await sendWebhook(t, decline);
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    await pass(10 * MINUTE);
    expect((await mail())[0].delivery).toMatchObject({ status: 'pending', error: 'stripe_unavailable' });
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    intent.status = 'succeeded';
    await pass(2 * MINUTE);
    expect((await mail())[0].delivery.status).toBe('skipped');
    expect(resend.emails).toHaveLength(0);
  });

  it('allows the same session to succeed after a decline and suppresses help', async () => {
    const { sessionId, decline } = await cardAttempt();
    await sendWebhook(t, decline);
    await sendWebhook(t, paidSession(sessionId, 1000, { customer_details: ana }));
    await pass(11 * MINUTE);
    expect((await rows(t, 'transactions'))[0].status).toBe('paid');
    expect((await mail())[0].delivery.status).toBe('skipped');
    expect(resend.emails.some(email => email.body.subject.includes('wasn’t completed'))).toBe(false);
  });

  it.each(['succeeded', 'processing', 'requires_action', 'new_email', 'new_checkout', 'complete'])('withholds payment help after %s', async change => {
    const { decline, sessionId, intent, session } = await cardAttempt();
    await sendWebhook(t, decline);
    if (change === 'new_email') await t.mutation(api.checkout.saveBuyerDraft, { sessionId, ...ana, email: 'other@example.com' });
    else if (change === 'new_checkout') await order(t, mine, 'pending', ana, { checkoutStartedAt: Date.now() });
    else if (change === 'complete') session.status = 'complete';
    else intent.status = change;
    await pass(11 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    expect((await mail())[0].delivery.status).toBe('skipped');
  });

  it('ignores non-declines, invalid signatures and unrelated intents', async () => {
    const { intent, decline } = await cardAttempt();
    expect((await sendWebhook(t, decline, { secret: 'wrong' })).status).toBe(400);
    for (const changes of [{ metadata: {} }, { amount: 1 }, { status: 'processing' }, { last_payment_error: { code: 'processing_error' } }]) {
      await sendWebhook(t, stripeEvent('payment_intent.payment_failed', { ...intent, ...changes }));
    }
    expect(await planned()).toHaveLength(0);
  });

  it('uses payment help for a confirmed delayed failure as well', async () => {
    await abandon(ana, { type: 'checkout.session.async_payment_failed', extra: { checkoutStartedAt: Date.now() - 8 * HOUR } });
    await pass(9 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    await pass(MINUTE);
    expect(resend.emails.map(row => row.body.subject)).toEqual(['Your payment wasn’t completed']);
    await pass(31 * MINUTE);
    expect(resend.emails).toHaveLength(1);
  });

  it('sends five emails from the start of the checkout, only after a confirmed failure', async () => {
    vi.stubEnv('EMAIL_MARKETING_FROM', 'Tienda <hello@news.example.com>');
    const checkoutStartedAt = Date.now() - 31 * MINUTE;
    const { event, orderId } = await abandon(ana, { extra: { checkoutStartedAt } });
    await sendWebhook(t, event);
    expect(await planned()).toHaveLength(5);
    const [waiting] = await list();
    expect(waiting).toMatchObject({ email: ana.email, bought: false });
    const times = [40 * MINUTE, 6 * HOUR, 24 * HOUR, 72 * HOUR, 7 * 24 * HOUR];
    expect(waiting.emails.map(email => email.dueAt - checkoutStartedAt)).toEqual(times);
    expect(waiting.emails.every(email => email.status === null)).toBe(true);
    for (const [index, delay] of times.entries()) {
      await pass(checkoutStartedAt + delay - Date.now() - MINUTE);
      expect(resend.emails).toHaveLength(index);
      await pass(MINUTE);
      expect(resend.emails).toHaveLength(index + 1);
      expect(resend.emails[index].body.from).toBe('Tienda <hello@news.example.com>');
    }
    expect(await send(t, orderId)).toBeNull();
    const saved = await mail();
    expect(saved.map(row => row.sequence.step)).toEqual([1, 4, 2, 5, 3]);
    expect(new Set(saved.map(row => row.returnToken)).size).toBe(5);
    expect(saved.every(row => row.sentAt && row.messageId)).toBe(true);
    expect(saved.map(row => row.destination)).toEqual(['checkout', 'checkout', 'checkout', 'offer', 'offer']);
    for (const email of resend.emails.slice(-2)) expect(email.body.text).toContain('25%');
    expect(resend.emails.every(email => email.body.to[0] === ana.email && email.body.headers['List-Unsubscribe'])).toBe(true);
    admin = await signedIn(t, ADMIN);
    expect((await list())[0].emails.map(email => email.status)).toEqual(Array(5).fill('sent'));
  });

  it('asks Claude once for five keyed emails and adapts to promotion changes before each send', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-only');
    const motivation = { ...simple, subject: 'Tu motivación' };
    const discount = { ...simple, subject: 'Tu oportunidad' };
    const requests = mockClaude(() => claudeReply(JSON.stringify({
      language: 'en', copiesByStep: { 1: copies[0], 4: motivation, 2: { ...copies[1], intro: 'Ahora con 50% menos.' }, 3: copies[2] },
      promoCopiesByStep: { 5: discount },
    })));
    await abandon();
    await pass(41 * MINUTE);
    await pass(6 * HOUR);
    await pass(18 * HOUR);
    const promo = enabled => t.run(ctx => ctx.db.patch(mine.offerId, { downsell: { enabled, percent: 20 } }));
    await promo(true);
    await pass(48 * HOUR);
    await promo(false);
    await pass(96 * HOUR);
    expect(requests).toHaveLength(1);
    expect(requests[0].system).toContain('5 emails');
    expect(resend.emails.map(email => email.body.subject)).toEqual([copies[0].subject, motivation.subject, 'Any questions before you buy?', discount.subject, copies[2].subject]);
    const saved = await mail();
    expect(saved.map(row => row.copy)).toEqual([copies[0], motivation, 'fixed', discount, copies[2]]);
    expect(saved.filter(row => row.copiesByStep)).toHaveLength(1);
    expect(saved.map(row => row.destination)).toEqual(['checkout', 'checkout', 'checkout', 'offer', 'checkout']);
    expect(resend.emails[3].body.text).toContain('/oferta?');
    expect(resend.emails[3].body.text).toContain('20%');
    expect(resend.emails[4].body.text).not.toContain('20%');
    expect(await t.query(api.email_returns.resolve, { flow: 'cart', subdomain: 'automatica', token: saved[3].returnToken })).toMatchObject({ destination: 'checkout', ended: true });
    admin = await signedIn(t, ADMIN);
    expect((await list())[0].emails.map(email => email.personalized)).toEqual([true, true, false, true, true]);
  });

  it('writes new texts when the person leaves another checkout meanwhile', async () => {
    await admin.mutation(api.offers.update, { id: mine.offerId, downsell: { enabled: false, percent: 25 } });
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-only');
    const requests = mockClaude();
    await abandon();
    await pass(41 * MINUTE);
    // The second email is about this later attempt, a rejected payment.
    await abandon(ana, { type: 'checkout.session.async_payment_failed' });
    await pass(24 * HOUR);
    await pass(7 * 24 * HOUR);
    expect(requests.map(request => JSON.parse(request.messages[0].content).status)).toEqual(['expired', 'failed']);
    expect(resend.emails.map(email => email.body.subject)).toEqual(copies.map(text => text.subject));
  });

  it('does not expect a third email from a checkout that failed when there were two', async () => {
    await order(t, mine, 'expired', ana, started);
    expect((await list())[0].emails.map(email => email.error)).toEqual(['', 'not_planned', '', 'not_planned', 'not_planned']);
  });

  it('stops as soon as the person buys', async () => {
    await abandon();
    await pass(41 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    await order(t, mine, 'paid', { email: ' ANA@example.com', name: 'Ana' });
    await pass(25 * HOUR);
    expect(resend.emails).toHaveLength(1);
    expect((await list())[0]).toMatchObject({ bought: true, emails: [{ status: 'sent' }, { status: 'skipped', error: 'status_changed' }, { status: 'skipped', error: 'status_changed' }, { status: null }, { status: null }] });

    await abandon({ email: 'eva@example.com', name: 'Eva' });
    await order(t, mine, 'paid', { email: 'eva@example.com', name: 'Eva' });
    await pass(25 * HOUR);
    expect(resend.emails).toHaveLength(1);
  });

  it('also starts on a rejected payment, but not without an email or on a post-purchase offer', async () => {
    await abandon(null);
    const parentOrderId = await order(t, mine, 'paid', { email: 'otra@example.com', name: '' });
    await abandon({ email: 'post@example.com', name: '' }, { extra: { parentOrderId } });
    expect(await planned()).toHaveLength(0);
    await abandon(ana, { type: 'checkout.session.async_payment_failed' });
    expect(await planned()).toHaveLength(5);
  });

  it('starts once per person in 14 days, however many checkouts they leave', async () => {
    await abandon();
    await pass(31 * MINUTE);
    await abandon();
    expect(await planned()).toHaveLength(5);
    await pass(10 * MINUTE);
    await pass(25 * HOUR);
    await abandon();
    await pass(25 * HOUR);
    expect(resend.emails).toHaveLength(2);
    // The email of the 7 days brings the person back to a checkout: leaving it starts nothing.
    await pass(6 * 24 * HOUR);
    expect(resend.emails).toHaveLength(3);
    await abandon();
    expect(await planned()).toHaveLength(5);
    await pass(6 * 24 * HOUR);
    await abandon();
    expect(await planned()).toHaveLength(10);
  });

  it('only schedules the latest overdue step and future steps after a late webhook', async () => {
    const checkoutStartedAt = Date.now() - 71 * HOUR - 55 * MINUTE;
    const { orderId } = await abandon(ana, { extra: { checkoutStartedAt } });
    expect(await planned()).toHaveLength(3);
    await pass(0);
    expect(resend.emails).toHaveLength(1);
    await pass(6 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    expect((await list())[0].emails.map(e => e.error)).toEqual(['superseded', 'superseded', '', 'recent_email', '']);
    expect(await send(t, orderId, 4)).toBeNull();
    expect(await t.mutation(internal.recovery.sendAutomatic, { orderId })).toBeNull();
  });

  it('works out which historic email a send scheduled without a step is', async () => {
    const orderId = await order(t, mine, 'expired', ana, { recoveryStartedAt: Date.now() - HOUR });
    const id = await t.mutation(internal.recovery.sendAutomatic, { orderId });
    expect((await recoveryRow(t, id)).sequence.step).toBe(1);
  });

  it('saves why an email did not go out, and alerts only about the failed ones', async () => {
    const errors = async () => (await admin.query(api.recovery.errorsByStore, {})).stores.map(row => row.name);
    await abandon();
    await t.run(ctx => ctx.db.patch(mine.storeId, { status: 'draft' }));
    await pass(41 * MINUTE);
    expect((await list())[0].emails[0]).toMatchObject({ status: 'skipped', error: 'store_inactive' });
    expect(await errors()).toEqual([]);
    await t.run(ctx => ctx.db.patch(mine.storeId, { status: 'active' }));
    vi.stubEnv('RESEND_API_KEY', '');
    await pass(6 * HOUR);
    expect((await list())[0].emails[1]).toMatchObject({ status: 'skipped', error: 'not_configured' });
    expect((await admin.query(api.recovery.automation, { storeId: mine.storeId })).configured).toBe(false);
    expect(await errors()).toEqual(['automatica · EN']);
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    mockResend([422]);
    await abandon({ email: 'eva@example.com', name: 'Eva' });
    await pass(41 * MINUTE);
    expect((await list())[0].emails[0]).toMatchObject({ status: 'failed', error: 'application_error' });
    expect(await errors()).toEqual(['automatica · EN']);
    vi.advanceTimersByTime(8 * 24 * HOUR);
    admin = await signedIn(t, ADMIN);
    expect(await errors()).toEqual([]);
  });

  it('rechecks purchases after generation', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-only');
    const requests = mockClaude(async () => {
      await order(t, mine, 'paid', ana);
      return claudeEmails(copies);
    });
    await abandon();
    await pass(41 * MINUTE);
    expect(requests).toHaveLength(1);
    expect(resend.emails).toHaveLength(0);
    expect((await mail())[0].delivery).toMatchObject({ status: 'skipped', error: 'status_changed' });
  });

  it.each(['opted_out', 'store_inactive', 'active_checkout', 'promotions_paused'])('stops after a temporary failure when %s', async error => {
    resend = mockResend([500]);
    await abandon();
    await pass(41 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    if (error === 'promotions_paused') vi.stubEnv('PROMOTIONAL_EMAILS_PAUSED', 'cart');
    if (error === 'opted_out') await t.run(ctx => ctx.db.insert('emailOptOuts', { emailKey: ana.email }));
    if (error === 'store_inactive') await t.run(ctx => ctx.db.patch(mine.storeId, { status: 'draft' }));
    if (error === 'active_checkout') await order(t, mine, 'pending', ana, { checkoutStartedAt: Date.now() });
    await pass(2 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    expect((await mail())[0].delivery).toMatchObject({ status: 'skipped', attempts: 1, error });
  });

  it('suppresses a whole sequence if the first webhook arrives beyond its seven-day window', async () => {
    await abandon(ana, { extra: { checkoutStartedAt: Date.now() - 8 * 24 * HOUR } });
    await pass(0);
    expect(await planned()).toHaveLength(0);
    expect((await mail()).map(row => row.delivery.error)).toEqual(Array(5).fill('superseded'));
    expect(resend.emails).toHaveLength(0);
  });

  it('recognizes an earlier pending Stripe transaction without checkoutStartedAt', async () => {
    const orderId = await order(t, mine, 'pending', ana);
    await t.run(ctx => ctx.db.insert('transactions', { orderId, stripeCheckoutSessionId: 'cs_test_legacy',
      status: 'pending', amount: 1000, currency: 'USD', deliveries: [] }));
    await abandon();
    await pass(41 * MINUTE);
    expect((await mail())[0].delivery.error).toBe('active_checkout');
    expect(resend.emails).toHaveLength(0);
  });

  it('never retries a promotion that ended after the first Resend attempt', async () => {
    resend = mockResend([500]);
    await t.run(ctx => ctx.db.patch(mine.offerId, { downsell: { enabled: true, percent: 20 } }));
    await abandon(ana, { extra: { checkoutStartedAt: Date.now() - 72 * HOUR } });
    await pass(0);
    await t.run(ctx => ctx.db.patch(mine.offerId, { downsell: { enabled: false, percent: 20 } }));
    await pass(2 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    expect((await mail()).at(-1).delivery).toMatchObject({ status: 'skipped', error: 'content_changed' });
  });

  it('restores an original quiz in another browser without a quiz token or the email UTM', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    const stripe = mockStripe();
    const attribution = { source: 'facebook', campaign: 'Norte', content: 'Aprender' };
    const quizSessionId = await t.run(async ctx => {
      const landingId = await ctx.db.insert('landings', { offerId: mine.offerId, language: 'en', kind: 'quiz' });
      const publicationId = await ctx.db.insert('quizPublications', { offerId: mine.offerId, landingId, content: {} });
      return ctx.db.insert('quizSessions', { storeId: mine.storeId, landingId, publicationId, tokenHash: 'hash',
        revision: 1, lastCommand: 'c', currentStep: null, history: [], answers: {}, calculations: {}, completedAt: Date.now(), updatedAt: Date.now() });
    });
    const { orderId } = await abandon(ana, { extra: { origin: 'quiz', attribution, quizSessionId } });
    await pass(41 * MINUTE);
    const [sent] = await mail();
    const args = { subdomain: 'automatica', attemptId: crypto.randomUUID(), elements: true, returnToken: sent.returnToken, attribution: { source: 'email' } };
    await expect(startCheckout(t, { ...args, returnToken: 'wrong' })).rejects.toThrow();
    await expect(startCheckout(t, { ...args, upsellProductIds: [mine.productId] })).rejects.toThrow();
    await t.run(ctx => ctx.db.patch(mine.storeId, { prices: [{ productId: mine.productId, price: 1500 }] }));
    expect(await t.query(api.email_returns.resolve, { subdomain: args.subdomain, flow: 'cart', token: sent.returnToken })).toMatchObject({ changed: true });
    const payment = await startCheckout(t, args);
    expect(payment.total).toBe(1500);
    expect((await startCheckout(t, args)).sessionId).toBe(payment.sessionId);
    expect(await rows(t, 'orders')).toMatchObject([{}, {
      restoredFromOrderId: orderId, returnEmailId: sent._id, attribution, buyer: ana, quizSessionId, origin: 'quiz', checkoutStartedAt: expect.any(Number),
    }]);
    expect((await rows(t, 'transactions'))[1].storeId).toBe(mine.storeId);
    expect(JSON.stringify(stripe.requests)).not.toContain(sent.returnToken);
    await t.run(ctx => ctx.db.patch(mine.storeId, { prices: [{ productId: mine.productId, price: 1650 }] }));
    await expect(startCheckout(t, args)).rejects.toThrow(/return_attempt_ended/);
    expect((await startCheckout(t, { ...args, attemptId: crypto.randomUUID() })).total).toBe(1650);
    await order(t, mine, 'paid', ana);
    await expect(startCheckout(t, args)).rejects.toThrow();
  });

  it('warns when the initial discount advertised by an email has changed since acceptance', async () => {
    const discount = percent => t.run(ctx => ctx.db.patch(mine.offerId, { downsell: { enabled: true, percent } }));
    await discount(20);
    await abandon();
    await pass(72 * HOUR);
    const promo = (await mail()).find(row => row.sequence.step === 5);
    const resolve = () => t.query(api.email_returns.resolve, { subdomain: 'automatica', flow: 'cart', token: promo.returnToken });
    expect((await resolve()).changed).toBeUndefined();
    await discount(10);
    expect(await resolve()).toMatchObject({ destination: 'offer', changed: true, finalDownsell: false });
  });

  it('advertises only the initial discount even when the link restores the best accepted price', async () => {
    await t.run(ctx => ctx.db.patch(mine.offerId, { downsell: { enabled: true, percent: 20 } }));
    await abandon(ana, { extra: { downsell: true, finalDownsell: true } });
    await pass(72 * HOUR);
    const promo = (await mail()).find(row => row.sequence.step === 5);
    expect(resend.emails.at(-1).body.text).toContain('20%');
    expect(resend.emails.at(-1).body.text).not.toContain('30%');
    expect(await t.query(api.email_returns.resolve, { subdomain: 'automatica', flow: 'cart', token: promo.returnToken }))
      .toMatchObject({ destination: 'offer', finalDownsell: true });
  });

  it('preserves the accepted discount and original published brief over a browser hint', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    mockStripe();
    const landingBriefId = await t.run(async ctx => {
      await ctx.db.patch(mine.offerId, { downsell: { enabled: true, percent: 20 } });
      const landingId = await ctx.db.insert('landings', { offerId: mine.offerId, language: 'en', kind: 'custom' });
      const publicationId = await ctx.db.insert('customLandingHtml', { offerId: mine.offerId, landingId, html: 'published' });
      return ctx.db.insert('landingBriefs', { storeId: mine.storeId, language: 'en', publicationId, status: 'pending', fingerprint: 'first' });
    });
    const subdomain = 'automatica';
    const initial = await startCheckout(t, { subdomain, downsell: true, finalDownsell: true, origin: 'custom', landingBriefId });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId: initial.sessionId, ...ana });
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: initial.sessionId, payment_status: 'unpaid' }));
    await pass(41 * MINUTE);
    const [{ returnToken }] = await mail();
    const args = { subdomain, returnToken, landingBriefId: 'foreign', downsell: true };
    await expect(startCheckout(t, args)).rejects.toThrow();
    await expect(startCheckout(t, { ...args, finalDownsell: true, upsellProductIds: [mine.productId] })).rejects.toThrow();
    expect((await startCheckout(t, { ...args, finalDownsell: true })).total).toBe(700);
    expect((await rows(t, 'orders'))[1]).toMatchObject({ landingBriefId, origin: 'custom', downsell: true, finalDownsell: true, buyer: ana });
  });

  it('counts apart the people who failed before the emails were automatic', async () => {
    await order(t, mine, 'expired', { email: 'vieja@example.com', name: '' });
    await order(t, mine, 'failed', { email: 'VIEJA@example.com', name: '' });
    await order(t, mine, 'expired', { email: 'compro@example.com', name: '' });
    await order(t, mine, 'paid', { email: 'compro@example.com', name: '' });
    await abandon();
    const data = await admin.query(api.recovery.automation, { storeId: mine.storeId });
    expect(data).toMatchObject({ untracked: 1, configured: true });
    expect(data.rows.map(row => row.email)).toEqual(['ana@example.com']);
  });
});
