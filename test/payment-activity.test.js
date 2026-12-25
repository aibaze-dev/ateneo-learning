import { expect, it } from 'vitest';
import { api } from './api';
import { campaign, campaignEnv, paidSession } from './campaign-fixture';
import { mockStripe, sendWebhook, startCheckout, stripeEvent } from './helpers';

campaignEnv();

async function checkout() {
  const { t, admin } = await campaign();
  mockStripe();
  const { orderId, sessionId } = await startCheckout(t, { elements: true });
  const record = (kind, id = crypto.randomUUID(), session = sessionId) =>
    t.mutation(api.checkout.recordPaymentActivity, { sessionId: session, kind, id });
  const read = async () => (await admin.query(api.orders.list, {}))[0];
  const failure = (error, extra = {}) => stripeEvent('payment_intent.payment_failed', {
    id: 'pi_test', metadata: { orderId }, amount: 2700, currency: 'usd', status: 'requires_payment_method',
    last_payment_error: error, ...extra,
  });
  return { t, read, record, failure, sessionId };
}

it('keeps one result per tap, even if a provisional observation arrives late', async () => {
  const { t, read, record, sessionId } = await checkout();
  const id = crypto.randomUUID();
  await record('email');
  await record('confirm', id);
  await record('payment_data', id);
  await record('confirm', id);
  await record('confirm');
  const order = await read();
  expect(order.status).toBe('pending');
  expect(order.buyer).toBeNull();
  expect(order.activity.attempts.map(item => item.kind)).toEqual(['email', 'payment_data', 'confirm']);
  expect(JSON.stringify(order.activity)).not.toContain(id);
  expect(JSON.stringify(await t.query(api.storefront.getDelivery, { sessionId }))).not.toContain('payment_data');
  await sendWebhook(t, stripeEvent('checkout.session.expired', { id: sessionId }));
  await record('name');
  expect(await read()).toMatchObject({ status: 'expired', activity: order.activity });
});

it('replaces the provisional tap with a wallet left without paying', async () => {
  const { read, record } = await checkout();
  for (const provisional of ['confirm', 'incomplete']) {
    const id = crypto.randomUUID();
    await record(provisional, id);
    await record('wallet_unfinished', id);
    await record('confirm', id);
  }
  expect((await read()).activity.attempts.map(item => item.kind)).toEqual(['wallet_unfinished', 'wallet_unfinished']);
});

it('bounds observations and prevents forged Stripe results, foreign sessions and free text', async () => {
  const { record, read } = await checkout();
  await record('email', 'private@example.com');
  await record('email', crypto.randomUUID(), 'cs_test_unknown');
  await expect(record('card_declined')).rejects.toThrow();
  expect((await read()).activity).toEqual({ attempts: [], failures: [] });
  for (let i = 0; i < 15; i++) await record('name');
  await record('decline_reported');
  const { activity, status } = await read();
  expect(activity.attempts).toHaveLength(12);
  expect(activity.failures).toEqual([]);
  expect(status).toBe('pending');
});

it('only a matching signed event confirms a decline and a successful retry keeps the history', async () => {
  const { t, sessionId, failure, record, read } = await checkout();
  const error = { code: 'card_declined', message: 'private' };
  const event = failure(error);
  await record('decline_reported');
  await sendWebhook(t, event, { secret: 'wrong' });
  await sendWebhook(t, failure(error, { amount: 1 }));
  await sendWebhook(t, failure(error, { currency: 'eur' }));
  await sendWebhook(t, { ...failure(error), livemode: true });
  expect((await read()).activity.failures).toEqual([]);
  await sendWebhook(t, event);
  await sendWebhook(t, event);
  expect((await read()).activity.failures).toEqual([{ kind: 'card_declined', at: expect.any(Number) }]);
  await record('confirm');
  await sendWebhook(t, paidSession(sessionId, 2700));
  await record('email');
  const order = await read();
  expect(order.status).toBe('paid');
  expect(order.activity.attempts.map(item => item.kind)).toEqual(['decline_reported', 'confirm']);
  expect(order.activity.failures).toHaveLength(1);
});

it('keeps delayed events in Stripe order and separates failures without a decline code', async () => {
  const { t, failure, read, sessionId } = await checkout();
  await sendWebhook(t, paidSession(sessionId, 2700));
  await sendWebhook(t, { ...failure({ code: 'processing_error' }), created: 102 });
  await sendWebhook(t, { ...failure({ decline_code: 'generic_decline' }), created: 101 });
  expect(await read()).toMatchObject({ status: 'paid', activity: { failures: [
    { at: 101000, kind: 'declined' }, { at: 102000, kind: 'failed' },
  ] } });
});
