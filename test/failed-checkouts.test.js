import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './api';
import { backend, signedIn, content, openStore, mockResend, claudeReply, sendWebhook, stripeEvent, WEBHOOK_SECRET } from './helpers';
import { quizProfile } from '../convex/lib/recovery_profile';
import { checkRecoveryCopy } from '../convex/lib/recovery_ai';

// The store's classic landing, saved at `subdomain` and published.
const publishLanding = async (admin, storeId, subdomain) => {
  await admin.mutation(api.landings.saveDraft, { storeId, subdomain, template: 'classic', draft: content });
  await admin.mutation(api.landings.publish, { storeId });
};

const ADMIN = 'failed-owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function store(admin, subdomain, language = 'en') {
  const { offerId, storeId, ids } = await openStore(admin, { name: subdomain, language, main: { key: 'main', name: 'Libro principal', price: 1000 } });
  await publishLanding(admin, storeId, subdomain);
  return { offerId, storeId, productId: ids.main };
}

// An order of `storeId` with the given status and buyer, as the checkout and webhook leave it.
const order = (t, { offerId, storeId, productId }, status, buyer, extra = {}) => t.run(async ctx => {
  const landing = await ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offerId)).first();
  return ctx.db.insert('orders', {
    storeId, offerId, landingId: landing._id, attemptId: crypto.randomUUID(), status, currency: 'USD', total: 1000,
    items: [{ productId, name: 'Libro principal', role: 'main', price: 1000 }],
    ...(buyer ? { buyer, buyerEmailKey: buyer.email.trim().toLowerCase() } : {}), ...extra,
  });
});

// The first (or second) automatic email of an order, as the scheduler runs it.
const send = (t, orderId, step = 1) => t.mutation(internal.recovery.sendAutomatic, { orderId, step });
const recoveryRow = (t, id) => t.run(ctx => ctx.db.get(id));
const started = { recoveryStartedAt: 1 };

// What Claude writes in its one call: the texts of the first, the second and the third email.
const copy = { subject: 'Ana, tu plan te espera', title: 'Te falta un paso', intro: 'Hola Ana,\nNos contaste que querés bajar de 80 a 70 kg y tener más energía.', focusTitle: 'Lo que querés lograr', focus: ['Bajar de peso', 'Más energía'], ps: 'P.D.: volvé cuando quieras.' };
const copies = [copy, { ...copy, subject: 'Lo que querías lograr', title: 'Tu objetivo sigue en pie' }, { ...copy, subject: 'Una última nota', title: 'Por si seguís con la idea', ps: '' }];
const claudeEmails = emails => claudeReply(JSON.stringify({ emails }));
function mockClaude(reply = () => claudeEmails(copies)) {
  const realFetch = globalThis.fetch;
  const requests = [];
  vi.stubGlobal('fetch', async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return realFetch(url, init);
    requests.push(JSON.parse(init.body));
    return reply();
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
    // A failed order that came from a finished quiz, with the publication the person saw.
    async function quizOrder(t, mine, buyer) {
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
        const landing = await ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', mine.offerId)).first();
        const publicationId = await ctx.db.insert('quizPublications', { offerId: mine.offerId, landingId: landing._id, content: quiz });
        const sessionId = await ctx.db.insert('quizSessions', {
          storeId: mine.storeId, landingId: landing._id, publicationId, tokenHash: 'hash', revision: 4, lastCommand: 'c', currentStep: null,
          history: ['goal', 'tip', 'weight', 'contact'], answers: { goal: 'o1', weight: 80, contact: { name: buyer.name, email: buyer.email, consent: true } },
          calculations: {}, resultId: 'general', completedAt: Date.now(), updatedAt: Date.now(),
        });
        return ctx.db.insert('orders', {
          storeId: mine.storeId, offerId: mine.offerId, landingId: landing._id, attemptId: crypto.randomUUID(), status: 'expired', recoveryStartedAt: 1, currency: 'USD', total: 1000, origin: 'quiz', quizSessionId: sessionId,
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
      const orderId = await quizOrder(t, mine, { email: 'ana@example.com', name: 'Ana' });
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
      expect(body.html).toContain('Nos contaste que querés bajar de 80 a 70 kg');
      expect(body.html).toMatch(/font-weight:800[^>]*>Hola Ana,<\/p>/);
      expect(body.text).toContain('Hola Ana,\n\nNos contaste');
      expect(body.html).toContain('Más energía');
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
      expect(saved.map(row => row.copies)).toEqual([undefined, undefined]);
    });

    it('asks Claude once: a Resend retry sends the same texts', async () => {
      const t = backend();
      const admin = await signedIn(t, ADMIN);
      const mine = await store(admin, 'reintento');
      const orderId = await order(t, mine, 'expired', { email: 'ana@example.com', name: 'Ana' }, { origin: 'classic' });
      vi.useFakeTimers();
      const requests = mockClaude();
      const resend = mockResend([500, 200]);
      const recoveryId = await send(t, orderId);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await recoveryRow(t, recoveryId)).delivery).toMatchObject({ status: 'sent', attempts: 2 });
      expect(requests).toHaveLength(1);
      expect(resend.emails).toHaveLength(2);
      expect(resend.emails.map(email => email.body.subject)).toEqual([copy.subject, copy.subject]);
      // The classic landing sends its pitch instead of answers.
      expect(JSON.parse(requests[0].messages[0].content).profile.kind).toBe('landing');
    });

    it('checks the generated texts and reads quiz answers as text', () => {
      expect(checkRecoveryCopy(copy)).toEqual(copy);
      for (const bad of [{ intro: 'Ahora a 49,90 zł' }, { title: '50% menos' }, { ps: 'Escribinos a hola@tienda.com' }, { subject: '' }, { intro: '<b>Hola</b>' }]) expect(checkRecoveryCopy({ ...copy, ...bad })).toBeNull();
      expect(checkRecoveryCopy({ ...copy, intro: 'No te enojes: bajar de 73 a 63 kg lleva su tiempo.' })).not.toBeNull();
      expect(checkRecoveryCopy({ ...copy, focusTitle: '' })).toMatchObject({ focusTitle: '', focus: [] });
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
    const orderId = await order(t, mine, 'pending', buyer, extra);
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

  it('emails 40 minutes after the checkout expires, again at 24 hours and a last time at 7 days', async () => {
    const { event } = await abandon();
    // Stripe may deliver the same event twice.
    await sendWebhook(t, event);
    expect(await planned()).toHaveLength(3);
    const [waiting] = await list();
    expect(waiting).toMatchObject({ email: 'ana@example.com', bought: false, emails: [{ status: null }, { status: null }, { status: null }] });
    expect(waiting.emails.map(email => email.dueAt - waiting.startedAt)).toEqual([40 * MINUTE, 24 * HOUR, 7 * 24 * HOUR]);

    await pass(39 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    await pass(2 * MINUTE);
    expect(resend.emails.map(email => email.body.to)).toEqual([['ana@example.com']]);
    expect((await list())[0].emails).toMatchObject([{ status: 'sent' }, { status: null }, { status: null }]);

    await pass(23 * HOUR);
    expect(resend.emails).toHaveLength(1);
    await pass(HOUR);
    expect(resend.emails).toHaveLength(2);
    expect((await list())[0].emails).toMatchObject([{ status: 'sent' }, { status: 'sent' }, { status: null }]);

    await pass(6 * 24 * HOUR - HOUR);
    expect(resend.emails).toHaveLength(2);
    await pass(HOUR);
    expect(resend.emails.map(email => email.body.to)).toEqual([['ana@example.com'], ['ana@example.com'], ['ana@example.com']]);
    admin = await signedIn(t, ADMIN); // The session expires in that time.
    expect((await list())[0].emails).toMatchObject([{ status: 'sent' }, { status: 'sent' }, { status: 'sent' }]);
  });

  it('asks Claude once for the three emails and sends each its own text', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test-only');
    // The second text breaks a rule of the template: only that email falls back to the fixed one.
    const requests = mockClaude(() => claudeEmails([copies[0], { ...copies[1], intro: 'Ahora con 50% menos.' }, copies[2]]));
    await abandon();
    await pass(41 * MINUTE);
    await pass(24 * HOUR);
    await pass(7 * 24 * HOUR);
    expect(requests).toHaveLength(1);
    expect(requests[0].system).toContain('3 emails');
    expect(resend.emails.map(email => email.body.subject)).toEqual([copies[0].subject, 'Your order at Libro principal is still waiting', copies[2].subject]);
    expect(resend.emails[2].body.html).toContain('Por si seguís con la idea');
    const saved = await t.run(ctx => ctx.db.query('recoveryEmails').collect());
    expect(saved.map(row => row.copy)).toEqual([copies[0], 'fixed', copies[2]]);
    expect(saved.map(row => row.copies)).toEqual([[copies[0], null, copies[2]], undefined, undefined]);
    admin = await signedIn(t, ADMIN);
    expect((await list())[0].emails.map(email => email.personalized)).toEqual([true, false, true]);
  });

  it('writes new texts when the person leaves another checkout meanwhile', async () => {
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
    expect((await list())[0].emails).toMatchObject([{ status: null }, { status: null }, { status: 'skipped', error: 'not_planned' }]);
  });

  it('stops as soon as the person buys', async () => {
    await abandon();
    await pass(41 * MINUTE);
    expect(resend.emails).toHaveLength(1);
    await order(t, mine, 'paid', { email: ' ANA@example.com', name: 'Ana' });
    await pass(25 * HOUR);
    expect(resend.emails).toHaveLength(1);
    expect((await list())[0]).toMatchObject({ bought: true, emails: [{ status: 'sent' }, { status: 'skipped', error: 'status_changed' }, { status: null }] });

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
    expect(await planned()).toHaveLength(3);
  });

  it('starts once per person in 14 days, however many checkouts they leave', async () => {
    await abandon();
    await pass(31 * MINUTE);
    await abandon();
    expect(await planned()).toHaveLength(3);
    await pass(10 * MINUTE);
    await pass(25 * HOUR);
    await abandon();
    await pass(25 * HOUR);
    expect(resend.emails).toHaveLength(2);
    // The email of the 7 days brings the person back to a checkout: leaving it starts nothing.
    await pass(6 * 24 * HOUR);
    expect(resend.emails).toHaveLength(3);
    await abandon();
    expect(await planned()).toHaveLength(3);
    await pass(6 * 24 * HOUR);
    await abandon();
    expect(await planned()).toHaveLength(6);
  });

  it('does not repeat an email when both run late together', async () => {
    const { orderId } = await abandon();
    await send(t, orderId, 1);
    await send(t, orderId, 2);
    await pass(0);
    expect(resend.emails).toHaveLength(1);
    expect((await list())[0].emails).toMatchObject([{ status: 'sent' }, { status: 'skipped', error: 'recent_email' }, { status: null }]);
  });

  it('works out which email a send scheduled without a step is', async () => {
    const { orderId } = await abandon();
    const id = await t.mutation(internal.recovery.sendAutomatic, { orderId });
    expect((await recoveryRow(t, id)).sequence.step).toBe(1);
  });

  it('saves why an email did not go out, and alerts only about the failed ones', async () => {
    const errors = async () => (await admin.query(api.recovery.errorsByStore, {})).stores.map(row => row.name);
    const { orderId } = await abandon();
    await t.run(ctx => ctx.db.patch(mine.storeId, { status: 'draft' }));
    await send(t, orderId, 1);
    expect((await list())[0].emails[0]).toMatchObject({ status: 'skipped', error: 'store_inactive' });
    expect(await errors()).toEqual([]);

    await t.run(ctx => ctx.db.patch(mine.storeId, { status: 'active' }));
    vi.stubEnv('RESEND_API_KEY', '');
    await send(t, orderId, 2);
    expect(await admin.query(api.recovery.automation, { storeId: mine.storeId })).toMatchObject({ configured: false, rows: [{ emails: [{}, { status: 'skipped', error: 'not_configured' }, {}] }] });
    expect(await errors()).toEqual(['automatica · EN']);

    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    mockResend([422]);
    const eva = await abandon({ email: 'eva@example.com', name: 'Eva' });
    await send(t, eva.orderId, 1);
    await pass(0);
    expect((await list())[0].emails[0]).toMatchObject({ status: 'failed', error: 'application_error' });
    expect(await errors()).toEqual(['automatica · EN']);
    // Nothing to do by hand about them: they leave the notifications on their own.
    vi.advanceTimersByTime(8 * 24 * HOUR);
    admin = await signedIn(t, ADMIN); // The session expires in that time.
    expect(await errors()).toEqual([]);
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
