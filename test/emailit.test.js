import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mailboxResult, verifyMailbox, VERIFICATION_TIMEOUT_MS } from '../convex/lib/emailit';
import { MAX_ATTEMPTS, RETRY_BASE_MS } from '../convex/lib/email_delivery';
import { scheduleRecovery } from '../convex/recovery';
import { emailState } from '../src/panel/sales/recovery-status';
import { DAY_MS } from '../shared/analytics';
import { emailKey } from '../shared/limits';
import { api, internal } from './api';
import { campaignEnv, campaign, paidSession } from './campaign-fixture';
import { mockEmailit, mockResend, mockStripe, openCheckout, openStore, rows, sendWebhook, startCheckout } from './helpers';

campaignEnv();
const address = 'ana+cart@example.com';
const minute = 60_000;
const reply = (result = 'safe', checks = {}, email = address) => ({
  email, status: 'completed', mode: 'full', result,
  checks: {
    valid_syntax: true, has_mx_records: true, smtp_connect: true, disposable: false,
    disabled: result === 'disabled', deliverable: ['safe', 'role'].includes(result),
    inbox_full: false, catch_all: false, ...checks,
  },
});
beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test_only');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  vi.stubEnv('EMAILIT_API_KEY', undefined);
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
});
afterEach(() => vi.useRealTimers());

it('only accepts full, matching, coherent SMTP evidence', () => {
  expect(mailboxResult(reply('safe'), address)).toBe('confirmed');
  expect(mailboxResult(reply('role'), address)).toBe('confirmed');
  expect(mailboxResult(reply('disabled', { deliverable: null }), address)).toBe('emailit_disabled');
  expect(mailboxResult(reply('invalid', { catch_all: null }, address.toUpperCase()), address)).toBe('emailit_invalid');
  for (const value of [
    null, {}, { ...reply('invalid'), status: 'failed' }, { ...reply('invalid'), mode: 'fast' },
    reply('invalid', {}, 'ana@example.com'), reply('disabled', { disabled: null }),
    reply('disabled', { deliverable: true }), reply('disabled', { deliverable: undefined }),
    ...['unknown', 'inbox_full', 'disposable', 'catch_all', 'error'].map(result => reply(result)),
    ...[{ valid_syntax: false }, { has_mx_records: false }, { has_mx_records: null }, { smtp_connect: null },
      { deliverable: null }, { deliverable: true }, { disabled: true }, { inbox_full: true }, { catch_all: true },
      { disposable: true }, { catch_all: undefined }].map(checks => reply('invalid', checks)),
  ]) expect(['uncertain', 'unavailable']).toContain(mailboxResult(value, address));
});

it('aborts a stalled provider without retrying', async () => {
  vi.useFakeTimers();
  const requests = mockEmailit((email, signal) => new Promise((_, reject) => signal.addEventListener('abort', reject)));
  const pending = verifyMailbox(address);
  vi.advanceTimersByTime(VERIFICATION_TIMEOUT_MS);
  expect(await pending).toBe('unavailable');
  expect(requests).toHaveLength(1);
});

async function setup() {
  const main = await campaign();
  const { t, admin, storeId } = main;
  vi.useFakeTimers();
  const mail = mockResend();
  const get = id => t.run(ctx => ctx.db.get(id));
  const create = (email = address, market = main, age = 0) => t.run(async ctx => {
    const id = await ctx.db.insert('orders', {
      storeId: market.storeId, offerId: market.offerId, attemptId: crypto.randomUUID(),
      buyer: { name: 'Ana', email }, buyerEmailKey: emailKey(email), status: 'expired',
      checkoutStartedAt: Date.now() - age, currency: 'USD', total: 2700,
      items: [{ productId: market.ids.main, name: 'Libro', role: 'main', price: 2700 }],
    });
    await scheduleRecovery(ctx, await ctx.db.get(id));
    return id;
  });
  async function pass(ms) {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 4; i++) {
      await t.finishInProgressScheduledFunctions();
      vi.advanceTimersByTime(1);
    }
  }
  const detail = orderId => admin.query(api.recovery_report.detail, { flow: 'cart', storeId, orderId });
  return { ...main, mail, get, create, pass, detail };
}

it.each(['invalid', 'disabled'])('omits all five steps for %s, without Claude, a bell error or global suppression', async result => {
  const { t, admin, mail, create, pass, detail } = await setup();
  vi.stubEnv('ANTHROPIC_API_KEY', 'test_only');
  const previous = globalThis.fetch;
  const ai = vi.fn(() => new Response(null, { status: 400 }));
  vi.stubGlobal('fetch', (url, init) => String(url).includes('api.anthropic.com') ? ai() : previous(url, init));
  const requests = mockEmailit(() => Response.json(reply(result)));
  const id = await create();
  await pass(40 * minute);
  const report = await detail(id);
  const reason = 'emailit_' + result;
  expect(report.emails).toHaveLength(5);
  for (const email of report.emails) {
    expect(email).toMatchObject({ status: 'skipped', error: reason });
    expect(emailState(email, report, Date.now())).toMatchObject({ id: 'omitted', detail: expect.stringContaining('Emailit') });
  }
  expect((await admin.query(api.recovery.errorsByStore, {})).stores).toEqual([]);
  vi.stubEnv('EMAILIT_API_KEY', undefined);
  await pass(7 * DAY_MS);
  const emails = await rows(t, 'recoveryEmails');
  expect(emails).toHaveLength(5);
  for (const row of emails) expect(row.delivery).toMatchObject({ status: 'skipped', error: reason, attempts: 0 });
  expect(requests).toHaveLength(1);
  expect(ai).not.toHaveBeenCalled();
  expect(mail.emails).toHaveLength(0);
  expect(await rows(t, 'emailOptOuts')).toEqual([]);
  expect(await rows(t, 'resendSuppressions')).toEqual([]);
});

it('uses one full check across late webhooks, Resend retries and later steps', async () => {
  const { create, pass, t } = await setup();
  const mail = mockResend([503, 200]);
  const requests = mockEmailit(() => Response.json(reply()));
  await create(address, undefined, 7 * 60 * minute);
  await pass(1);
  await pass(2 * minute);
  for (const days of [1, 2, 4]) await pass(days * DAY_MS);
  expect(requests).toEqual([{
    url: 'https://api.emailit.com/v2/email-verifications', method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Bearer emailit_test_only' }), body: { email: address, mode: 'full' },
  }]);
  expect(mail.emails).toHaveLength(5);
  expect(mail.emails[0]).toEqual(mail.emails[1]);
  expect((await rows(t, 'recoveryEmails')).filter(row => row.delivery.status === 'sent')).toHaveLength(4);
});

it('ignores the negative cache on a preactivation sequence before its first send', async () => {
  const { t, create, pass, get, mail } = await setup();
  const old = await create();
  const checks = mockEmailit(() => Response.json(reply('invalid')));
  await t.run(async ctx => {
    await ctx.db.insert('emailVerifications', { emailKey: address, expiresAt: Date.now() + DAY_MS, waiting: [], verdict: 'emailit_invalid' });
    await scheduleRecovery(ctx, await ctx.db.get(old));
  });
  expect((await get(old)).recoveryVerification).toBeUndefined();
  await pass(40 * minute);
  await pass(6 * 60 * minute);
  expect(mail.emails).toHaveLength(2);
  expect(checks).toHaveLength(0);
});

it('never enrolls a sequence partway through after the key is removed and restored', async () => {
  const { create, pass, mail, get } = await setup();
  const checks = mockEmailit(() => Response.json(reply('invalid')));
  const id = await create();
  vi.stubEnv('EMAILIT_API_KEY', '');
  await pass(40 * minute);
  vi.stubEnv('EMAILIT_API_KEY', 'test_only');
  await pass(6 * 60 * minute);
  expect((await get(id)).recoveryVerification.state).toBe('unavailable');
  expect(checks).toHaveLength(0);
  expect(mail.emails).toHaveLength(2);
});

it.each(['purchase', 'unsubscribe', 'bounce', 'address'])('rechecks %s while awaiting the verification', async change => {
  const { create, pass, mail, t } = await setup();
  const requests = mockEmailit(async () => {
    await t.run(async ctx => {
      if (change === 'purchase') await ctx.db.patch(id, { status: 'paid' });
      if (change === 'unsubscribe') await ctx.db.insert('emailOptOuts', { emailKey: address });
      if (change === 'bounce') await ctx.db.insert('resendSuppressions', { emailKey: address, state: 'resend_bounce', changedAt: Date.now() });
      if (change === 'address') await ctx.db.patch(id, { buyerEmailKey: 'new@example.com', buyer: { email: 'new@example.com', name: '' } });
    });
    return Response.json(reply());
  });
  const id = await create();
  await pass(40 * minute);
  expect(requests).toHaveLength(1);
  expect(mail.emails).toHaveLength(0);
  expect((await rows(t, 'recoveryEmails'))[0].delivery.status).toBe('skipped');
});

it('shares one in-flight lookup across offers and ignores a second completion', async () => {
  const { t, admin, create, get, mail, pass } = await setup();
  const second = await openStore(admin, { name: 'Otra campaña' });
  await openCheckout(admin, second.storeId, 'segunda');
  const delayed = Promise.withResolvers();
  const requests = mockEmailit(email => delayed.promise.then(() => Response.json(reply('safe', {}, email))));
  const firstId = await create();
  const secondId = await create(address.toUpperCase(), second);
  vi.advanceTimersByTime(40 * minute);
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(1);
  let check;
  try {
    await vi.waitFor(async () => {
      [check] = await rows(t, 'emailVerifications');
      expect(check?.waiting).toHaveLength(2);
    });
  } finally {
    delayed.resolve();
    await t.finishInProgressScheduledFunctions();
  }
  await t.mutation(internal.recovery.finishVerification, { verificationId: check._id, result: 'emailit_invalid' });
  await pass(2 * minute);
  expect(requests).toHaveLength(1);
  expect(mail.emails).toHaveLength(2);
  expect((await get(check._id)).verdict).toBe('confirmed');
  for (const id of [firstId, secondId]) expect((await get(id)).recoveryVerification.state).toBe('confirmed');
});

it('recovers an interrupted call without retrying or accepting a stale result', async () => {
  const { t, get, create, mail, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply()));
  const orderId = await create(address, undefined, 40 * minute);
  const recoveryId = await t.mutation(internal.recovery.sendAutomatic, { orderId, step: 1 });
  const { verificationId } = await t.mutation(internal.recovery.prepare, { recoveryId });
  await pass(1);
  expect(mail.emails).toHaveLength(0);
  await pass((await get(verificationId)).expiresAt - Date.now() + 1);
  expect(mail.emails).toHaveLength(1);
  expect((await get(orderId)).recoveryVerification.state).toBe('unavailable');
  await t.mutation(internal.recovery.finishVerification, { verificationId, result: 'emailit_invalid' });
  await pass(6 * 60 * minute);
  expect(mail.emails).toHaveLength(2);
  expect(requests).toHaveLength(0);
  expect(await rows(t, 'emailVerifications')).toEqual([]);
});

it('reuses a verdict for 30 days without rewriting the original decision when it expires', async () => {
  const { t, get, create, mail, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply(requests.length === 1 ? 'invalid' : 'safe')));
  const old = await create();
  await pass(40 * minute);
  await pass(15 * DAY_MS);
  const cached = await create(address.toUpperCase());
  await pass(40 * minute);
  expect(requests).toHaveLength(1);
  expect((await get(cached)).recoveryVerification.state).toBe('emailit_invalid');
  const [entry] = await rows(t, 'emailVerifications');
  const cleanup = await t.run(async ctx => (await ctx.db.system.query('_scheduled_functions').collect())
    .find(job => job.args[0].verificationId === entry._id && job.scheduledTime === entry.expiresAt));
  expect(cleanup.name).toContain('finishVerification');
  // convex-test uses setTimeout, whose maximum delay is shorter than 30 days.
  await pass(16 * DAY_MS);
  await t.mutation(internal.recovery.finishVerification, cleanup.args[0]);
  expect(await rows(t, 'emailVerifications')).toEqual([]);
  await create();
  await pass(40 * minute);
  expect(requests).toHaveLength(2);
  expect(mail.emails).toHaveLength(1);
  expect((await get(old)).recoveryVerification.state).toBe('emailit_invalid');
});

it('pauses only the provider on 402 until the next month in UTC', async () => {
  // convex-test keeps creation times increasing, even if the clock moves back.
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 31, 22) });
  const { create, pass, mail, t } = await setup();
  const requests = mockEmailit(email => requests.length === 1 ? new Response(null, { status: 402 }) : Response.json(reply('safe', {}, email)));
  await create();
  await pass(40 * minute);
  await create('second@example.com');
  await pass(40 * minute);
  expect(requests).toHaveLength(1);
  expect(mail.emails).toHaveLength(2);
  expect(await rows(t, 'emailVerifications')).toEqual([]);
  expect((await rows(t, 'emailVerificationQuota'))[0].resumeAt).toBe(Date.UTC(2027, 0, 1));
  await create('third@example.com');
  await pass(41 * minute);
  expect(requests).toHaveLength(2);
  expect(mail.emails).toHaveLength(3);
});

it.each(['network', 'unknown', 'malformed', 'rate_limit'])('continues after %s without caching or checking again', async failure => {
  const { create, pass, mail, t } = await setup();
  const checks = mockEmailit(() => {
    if (failure === 'network') throw new Error('network');
    if (failure === 'malformed') return new Response('{');
    if (failure === 'rate_limit') return new Response(null, { status: 429 });
    return Response.json(reply('unknown'));
  });
  await create();
  await pass(40 * minute);
  await pass(6 * 60 * minute);
  expect(checks).toHaveLength(1);
  expect(mail.emails).toHaveLength(2);
  expect(await rows(t, 'emailVerifications')).toEqual([]);
});

it('leaves checkout, preview, purchase delivery and post-purchase offers outside Emailit', async () => {
  const { t, admin, offerId, storeId, mail, pass } = await setup();
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 30 } });
  mockStripe();
  const checks = mockEmailit(() => Response.json(reply('invalid')));
  const { sessionId, total } = await startCheckout(t);
  await sendWebhook(t, paidSession(sessionId, total));
  await pass(1);
  await pass(12 * 60 * minute);
  await t.action(internal.recovery.preview, { email: address, storeId });
  expect(mail.emails).toHaveLength(2);
  expect(checks).toHaveLength(0);
});

it('never spends credits on buyers, opt-outs, Resend blocks or previews of eligible carts', async () => {
  const { t, storeId, create, mail, pass } = await setup();
  const checks = mockEmailit(() => Response.json(reply()));
  const paid = await create();
  await create('unsubscribe@example.com');
  await create('bounce@example.com');
  await t.action(internal.recovery.preview, { storeId, email: address });
  await t.run(async ctx => {
    await ctx.db.patch(paid, { status: 'paid' });
    await ctx.db.insert('emailOptOuts', { emailKey: 'unsubscribe@example.com' });
    await ctx.db.insert('resendSuppressions', { emailKey: 'bounce@example.com', state: 'resend_bounce', changedAt: Date.now() });
  });
  await pass(40 * minute);
  expect(checks).toHaveLength(0);
  expect(mail.emails).toHaveLength(0);
  expect((await rows(t, 'recoveryEmails')).map(row => row.delivery.error).sort()).toEqual(['opted_out', 'resend_bounce', 'status_changed']);
});

it('keeps the decision on the original sequence when a newer checkout supplies the cart', async () => {
  const { t, create, get, pass, mail } = await setup();
  const checks = mockEmailit(() => Response.json(reply('invalid')));
  const first = await create();
  await pass(2 * minute);
  const latest = await create();
  await pass(38 * minute);
  expect((await rows(t, 'recoveryEmails'))[0]).toMatchObject({
    orderId: latest, sequence: { orderId: first }, delivery: { error: 'emailit_invalid' },
  });
  expect((await get(first)).recoveryVerification.state).toBe('emailit_invalid');
  expect((await get(latest)).recoveryVerification).toBeUndefined();
  expect(checks).toHaveLength(1);
  expect(mail.emails).toHaveLength(0);
});

it('resumes instead of waiting on an already expired reservation', async () => {
  const { t, create, pass, mail } = await setup();
  const checks = mockEmailit(() => Response.json(reply()));
  await create();
  const id = await t.run(ctx => ctx.db.insert('emailVerifications', { emailKey: address, waiting: [], expiresAt: Date.now() }));
  await pass(40 * minute);
  await t.mutation(internal.recovery.finishVerification, { verificationId: id, result: 'emailit_disabled' });
  await pass(minute);
  expect(await rows(t, 'emailVerifications')).toEqual([]);
  expect(checks).toHaveLength(0);
  expect(mail.emails).toHaveLength(1);
});

it.each([
  [6 * 60 * minute, 1, 4],
  [7 * DAY_MS, 5, 3],
])('sends the latest step once when verification crosses the slot at %i ms', async (slot, previous, latest) => {
  const { t, create, mail, pass } = await setup();
  const delayed = Promise.withResolvers();
  const requests = mockEmailit(() => delayed.promise.then(() => Response.json(reply())));
  await create(address, undefined, slot - 15_000);
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(1);
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    vi.advanceTimersByTime(20_000);
    await vi.waitFor(async () => expect((await rows(t, 'recoveryEmails')).some(row => row.sequence.step === latest)).toBe(true));
    vi.advanceTimersByTime(1);
  } finally {
    delayed.resolve();
    await t.finishInProgressScheduledFunctions();
  }
  await pass(2 * minute);
  const emails = await rows(t, 'recoveryEmails');
  expect(emails.find(row => row.sequence.step === previous).delivery).toMatchObject({ status: 'skipped', error: 'superseded' });
  expect(emails.find(row => row.sequence.step === latest).delivery.status).toBe('sent');
  expect(requests).toHaveLength(1);
  expect(mail.emails).toHaveLength(1);
});

async function finishLookup(t, delay = 40 * minute) {
  // Stop after the provider reply commits, before the next action starts.
  vi.advanceTimersByTime(delay);
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  return t.run(async ctx => (await ctx.db.system.query('_scheduled_functions').collect())
    .find(job => job.name.endsWith('recovery:deliver') && job.state.kind === 'pending'));
}

it.each(['invalid', 'disabled'])('persists %s in the same mutation without a follow-up action', async result => {
  const { t, admin, create, detail, mail, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply(result)));
  const id = await create();
  const job = await finishLookup(t);
  expect((await rows(t, 'recoveryEmails'))[0].delivery).toMatchObject({ status: 'skipped', error: 'emailit_' + result });
  expect(job).toBeNull();
  await pass(61 * minute);
  expect((await detail(id)).emails.every(row => row.status === 'skipped')).toBe(true);
  expect((await admin.query(api.recovery.errorsByStore, {})).stores).toEqual([]);
  expect(mail.emails).toHaveLength(0);
  expect(requests).toHaveLength(1);
});

it.each(['safe', 'unknown'])('recovers a canceled continuation for %s exactly once', async result => {
  const { t, admin, create, mail, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply(result)));
  await create();
  const job = await finishLookup(t);
  await t.run(ctx => ctx.scheduler.cancel(job._id));
  await pass(2 * minute);
  const [row] = await rows(t, 'recoveryEmails');
  expect(row.delivery.status).toBe('sent');
  expect(mail.emails[0].headers['Idempotency-Key']).toBe('recovery-' + row._id);
  await pass(61 * minute);
  expect(mail.emails).toHaveLength(1);
  expect(requests).toHaveLength(1);
  expect((await admin.query(api.recovery.errorsByStore, {})).stores).toEqual([]);
});

it('never replaces a slow Resend request when the next slot and the continuation check become due', async () => {
  const { t, create, mail, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply()));
  const previous = globalThis.fetch;
  const delayed = Promise.withResolvers();
  const send = vi.fn(async (url, init) => {
    await delayed.promise;
    return previous(url, init);
  });
  vi.stubGlobal('fetch', (url, init) => String(url).startsWith('https://api.resend.com/') ? send(url, init) : previous(url, init));
  await create(address, undefined, 6 * 60 * minute - 15_000);
  const job = await finishLookup(t, 1);
  vi.advanceTimersByTime(1);
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    vi.advanceTimersByTime(RETRY_BASE_MS);
    await vi.waitFor(async () => {
      const jobs = await t.run(ctx => ctx.db.system.query('_scheduled_functions').collect());
      expect(jobs.some(item => item.name.endsWith('recovery:checkContinuation') &&
        item.state.kind === 'pending' && item.args[0].jobId === job._id && item.scheduledTime > Date.now())).toBe(true);
    });
  } finally {
    delayed.resolve();
    await t.finishInProgressScheduledFunctions();
  }
  await pass(2 * minute);
  expect(send).toHaveBeenCalledOnce();
  expect(mail.emails).toHaveLength(1);
  expect(requests).toHaveLength(1);
  const [sent, skipped] = await rows(t, 'recoveryEmails');
  expect(sent.continuationJob).toBeUndefined();
  expect(sent.delivery.status).toBe('sent');
  expect(skipped.delivery).toMatchObject({ status: 'skipped', error: 'recent_email' });
});

it('checks for a purchase again before recovering a lost continuation', async () => {
  const { t, create, mail, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply()));
  const orderId = await create();
  const job = await finishLookup(t);
  await t.run(async ctx => {
    await ctx.scheduler.cancel(job._id);
    await ctx.db.patch(orderId, { status: 'paid' });
  });
  await pass(2 * minute);
  expect((await rows(t, 'recoveryEmails'))[0].delivery).toMatchObject({ status: 'skipped', error: 'status_changed' });
  expect(mail.emails).toHaveLength(0);
  expect(requests).toHaveLength(1);
});

it('limits interrupted continuations and reports a terminal error instead of leaving the email pending', async () => {
  const { t, create, mail, admin, pass } = await setup();
  const requests = mockEmailit(() => Response.json(reply()));
  await create();
  await finishLookup(t);
  for (let run = 0; run < MAX_ATTEMPTS; run++) {
    const [row] = await rows(t, 'recoveryEmails');
    await t.run(ctx => ctx.scheduler.cancel(row.continuationJob));
    vi.advanceTimersByTime(RETRY_BASE_MS);
    await t.finishInProgressScheduledFunctions();
  }
  await pass(2 * minute);
  const [row] = await rows(t, 'recoveryEmails');
  expect(row.delivery).toMatchObject({ status: 'failed', error: 'delivery_interrupted', attempts: 0 });
  expect(row.continuationJob).toBeUndefined();
  expect((await admin.query(api.recovery.errorsByStore, {})).stores).toHaveLength(1);
  expect(mail.emails).toHaveLength(0);
  expect(requests).toHaveLength(1);
});
