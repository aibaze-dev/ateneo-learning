import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { campaign, campaignEnv, paidSession } from './campaign-fixture';
import { advance, backend, mockResend, mockStripe, rows, sendWebhook, startCheckout, stripeEvent } from './helpers';

campaignEnv();
const key = randomBytes(32);
const path = '/api/resend/webhook';
const email = 'Buyer@Example.com';
const bounce = { type: 'email.bounced', data: { to: [email], bounce: { type: 'Permanent' } } };
const complaint = { type: 'email.complained', data: { to: [email] } };
const removal = { type: 'suppression.removed', data: { email } };
const suppressed = { type: 'email.suppressed', data: { to: [email], suppressed: { type: 'OnAccountSuppressionList' } } };

beforeEach(() => {
  vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_' + key.toString('base64'));
  vi.stubEnv('RESEND_API_KEY', 're_test_only');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  vi.stubEnv('SITE_URL', 'https://shop.example.com');
});
afterEach(() => vi.useRealTimers());

function post(t, event, { at = Date.now(), age = 0, tamper = false } = {}) {
  const body = JSON.stringify({ created_at: new Date(at).toISOString(), ...event }, null, 2);
  const timestamp = Math.floor(Date.now() / 1000) - age;
  const id = 'msg_' + crypto.randomUUID();
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return t.fetch(path, { method: 'POST', body: tamper ? body + ' ' : body, headers: {
    'svix-id': id, 'svix-timestamp': String(timestamp), 'svix-signature': 'v1,' + signature,
  } });
}

it('requires a configured endpoint, a fresh signature over the original body and a valid recipient', async () => {
  const t = backend();
  expect((await t.fetch(path, { method: 'POST', body: JSON.stringify(bounce) })).status).toBe(400);
  expect((await post(t, bounce, { tamper: true })).status).toBe(400);
  expect((await post(t, bounce, { age: 301 })).status).toBe(400);
  expect((await post(t, { type: 'email.complained', data: { to: ['invalid'] } })).status).toBe(400);
  vi.stubEnv('RESEND_WEBHOOK_SECRET', undefined);
  expect((await post(t, bounce)).status).toBe(503);
  expect(await rows(t, 'resendSuppressions')).toEqual([]);
});

it('ignores transient and ambiguous bounces, multiple recipients and unrelated events', async () => {
  const t = backend();
  for (const event of [
    ...['Transient', 'Undetermined'].map(type => ({ ...bounce, data: { to: [email], bounce: { type } } })),
    { ...bounce, data: { ...bounce.data, to: [email, 'other@example.com'] } },
    { type: 'email.delivered', data: { to: [email] } },
  ]) expect((await post(t, event)).status).toBe(200);
  expect(await rows(t, 'resendSuppressions')).toEqual([]);
});

it('handles duplicates, old events and account suppressions without changing voluntary opt-outs', async () => {
  const t = backend();
  const at = Date.now();
  const added = { type: 'suppression.added', data: { email, origin: 'bounce' } };
  await post(t, suppressed, { at: at - 5 });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([{ state: 'resend_suppressed' }]);
  await post(t, added, { at: at - 4 });
  await post(t, added, { at: at - 4 });
  await post(t, suppressed, { at: at - 3 });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([{ emailKey: email.toLowerCase(), state: 'resend_bounce' }]);
  await t.run(ctx => ctx.db.insert('emailOptOuts', { emailKey: email.toLowerCase() }));
  await post(t, removal, { at });
  await post(t, added, { at: at - 4 });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([{ state: 'removed', changedAt: at }]);
  expect(await rows(t, 'emailOptOuts')).toMatchObject([{ emailKey: email.toLowerCase() }]);
});

it('preserves the cause when a skipped send arrives first and isolates later blocks from old causes', async () => {
  const t = backend();
  const at = Date.now();
  await post(t, suppressed, { at });
  await post(t, bounce, { at: at - 3 });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([{ state: 'resend_bounce', changedAt: at, reasonAt: at - 3 }]);
  await post(t, removal, { at: at - 2 });
  await post(t, bounce, { at: at - 3 });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([{ state: 'resend_suppressed', changedAt: at, reasonAt: at - 2 }]);
  await post(t, complaint, { at: at - 1 });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([{ state: 'resend_complaint' }]);
});

it('uses one row per normalized address and resolves simultaneous changes consistently', async () => {
  const t = backend();
  const at = Date.now();
  const other = { type: 'suppression.added', data: { email: 'buyer+other@example.com', origin: 'manual' } };
  await post(t, bounce, { at });
  await post(t, { ...complaint, data: { to: [email.toLowerCase()] } }, { at });
  await post(t, other, { at });
  expect(await rows(t, 'resendSuppressions')).toMatchObject([
    { state: 'resend_complaint', emailKey: email.toLowerCase() },
    { state: 'resend_suppressed', emailKey: other.data.email },
  ]);
  await post(t, removal, { at });
  await post(t, complaint, { at });
  expect((await rows(t, 'resendSuppressions')).map(row => row.state)).toEqual(['removed', 'resend_suppressed']);
});

it.each([200, 503])('stops the remaining cart steps and retries after a hard bounce (first response %s)', async status => {
  const { t, admin, storeId } = await campaign();
  mockStripe();
  const { emails } = mockResend([status]);
  vi.useFakeTimers();
  const { orderId, sessionId } = await startCheckout(t, { elements: true });
  await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: email.toLowerCase(), name: 'Buyer' });
  await advance(t, 31);
  await sendWebhook(t, stripeEvent('checkout.session.expired', { id: sessionId, payment_status: 'unpaid' }));
  await advance(t, 9);
  expect(emails).toHaveLength(1);
  expect((await post(t, bounce)).status).toBe(200);
  if (status === 503) {
    // Even with another open checkout, the stored reason must match the panel.
    const next = await startCheckout(t, { elements: true });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId: next.sessionId, email, name: 'Buyer' });
  }
  const detail = await admin.query(api.recovery_report.detail, { flow: 'cart', storeId, orderId });
  expect(detail.emails[0].status).toBe(status === 200 ? 'sent' : 'skipped');
  expect(detail.emails.slice(1)).toHaveLength(4);
  for (const step of detail.emails.slice(1)) expect(step).toMatchObject({ status: 'skipped', error: 'resend_bounce' });
  await advance(t, 1);
  await advance(t, 319);
  expect(emails).toHaveLength(1);
  const [first, second] = await rows(t, 'recoveryEmails');
  expect(first.delivery.status).toBe(status === 200 ? 'sent' : 'skipped');
  if (status === 503) expect(first.delivery.error).toBe('resend_bounce');
  expect(second.delivery).toMatchObject({ status: 'skipped', error: 'resend_bounce', attempts: 0 });
});

it('keeps purchase delivery and the final offer price while suppressing post-purchase promotions', async () => {
  const { t, admin, offerId } = await campaign();
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 30 } });
  mockStripe();
  const { emails } = mockResend();
  vi.useFakeTimers();
  await post(t, complaint);
  const { sessionId, total } = await startCheckout(t);
  await sendWebhook(t, paidSession(sessionId, total));
  await advance(t, 0);
  expect(emails[0].headers['Idempotency-Key']).toMatch(/^paid-/);
  await advance(t, 48 * 60);
  expect(emails).toHaveLength(1);
  expect((await rows(t, 'postPurchaseEmails')).map(row => row.delivery.error)).toEqual(Array(3).fill('resend_complaint'));
  expect((await t.query(api.storefront.getDelivery, { sessionId })).postPurchaseOffer.stage).toBe('final');
  expect(await rows(t, 'emailOptOuts')).toEqual([]);
  await post(t, removal);
  await advance(t, 72 * 60);
  expect(emails).toHaveLength(2);
});
