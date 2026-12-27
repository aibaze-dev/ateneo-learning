import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { mockStripe, mockResend, stripeEvent, sendWebhook, rows } from './helpers';
import { campaign, campaignEnv, start, paidSession } from './campaign-fixture';

campaignEnv();

// The delivery email sent again by hand from "Cobros y entregas" (convex/redelivery.ts). It runs
// apart from the payment flow: every test checks that `transactions.email` stays as it was.
describe('redelivery of the purchase email from the panel', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  });
  afterEach(() => { vi.useRealTimers(); });
  const settle = t => t.finishAllScheduledFunctions(vi.runAllTimers);
  const BUYER = 'dev+redelivery@aibaze.agency';
  const keys = resend => resend.emails.map(email => email.headers['Idempotency-Key']);
  const payment = async t => (await rows(t, 'transactions'))[0];
  const listed = async admin => (await admin.query(api.orders.list, {}))[0];

  // A campaign with a checkout started; `pay` reports its payment. The emails of the
  // post-purchase offer are off, so the only emails are the purchase one and its redeliveries.
  async function checkout(responses) {
    const { t, admin, offerId } = await campaign();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend(responses);
    await start(t);
    const pay = () => sendWebhook(t, paidSession('cs_test_1', 2700, { customer_details: { email: BUYER, name: 'Compradora' } }));
    const orderId = (await listed(admin))._id;
    return { t, admin, resend, pay, orderId, request: () => admin.mutation(api.redelivery.request, { orderId }) };
  }
  // The same, already paid and with the purchase email sent.
  async function purchase(responses) {
    const sale = await checkout(responses);
    await sale.pay();
    await settle(sale.t);
    return { ...sale, original: (await payment(sale.t)).email };
  }

  it('sends the same email again with its own key and leaves the first delivery untouched', async () => {
    const { t, admin, resend, request, original } = await purchase();
    expect(resend.emails).toHaveLength(1);
    expect(original.status).toBe('sent');
    expect((await listed(admin)).redelivery).toBeNull();

    await request();
    expect((await listed(admin)).redelivery.status).toBe('pending');
    await settle(t);

    expect(resend.emails).toHaveLength(2);
    const [first, again] = resend.emails;
    const transaction = await payment(t);
    expect(keys(resend)).toEqual([`paid-${transaction._id}`, `redelivery-${transaction._id}-1`]);
    expect(again.body).toEqual(first.body);
    expect(again.body.to).toEqual([BUYER]);
    expect(transaction.email).toEqual(original);
    expect(transaction.redelivery).toMatchObject({ status: 'sent', attempts: 1, round: 1 });
    const order = await listed(admin);
    expect(order.email).toEqual({ status: 'sent', error: '' });
    expect(order.redelivery).toEqual({ status: 'sent', error: '', at: transaction.redelivery.updatedAt });
  });

  it('gives every request a new key, so the provider sends a new email each time', async () => {
    const { t, resend, request, original } = await purchase();
    await request();
    await settle(t);
    await request();
    await settle(t);

    expect(resend.emails).toHaveLength(3);
    expect(new Set(keys(resend)).size).toBe(3);
    const transaction = await payment(t);
    expect(keys(resend)[2]).toBe(`redelivery-${transaction._id}-2`);
    expect(transaction.redelivery).toMatchObject({ status: 'sent', round: 2 });
    expect(transaction.email).toEqual(original);
  });

  it('retries a temporary failure with the same key', async () => {
    const { t, resend, request, original } = await purchase([200, 500, 429, 200]);
    await request();
    await settle(t);

    expect(resend.emails).toHaveLength(4);
    expect(new Set(keys(resend).slice(1)).size).toBe(1);
    const transaction = await payment(t);
    expect(transaction.redelivery).toMatchObject({ status: 'sent', attempts: 3, round: 1 });
    expect(transaction.email).toEqual(original);
  });

  it('gives up on a permanent failure and can be requested again', async () => {
    const { t, admin, resend, request, original } = await purchase([200, 422]);
    await request();
    await settle(t);

    expect(resend.emails).toHaveLength(2);
    expect((await listed(admin)).redelivery).toMatchObject({ status: 'failed', error: 'application_error' });
    expect((await payment(t)).email).toEqual(original);

    await request();
    await settle(t);
    expect(resend.emails).toHaveLength(3);
    expect((await payment(t)).redelivery).toMatchObject({ status: 'sent', round: 2 });
  });

  it('sends one email when it is requested twice in a row', async () => {
    const { t, resend, request } = await purchase();
    await request();
    await request();
    await settle(t);

    expect(resend.emails).toHaveLength(2);
    expect((await payment(t)).redelivery).toMatchObject({ status: 'sent', round: 1 });
  });

  it('is only for administrators', async () => {
    const { t, resend, orderId } = await purchase();
    await expect(t.mutation(api.redelivery.request, { orderId })).rejects.toThrow();
    await settle(t);
    expect(resend.emails).toHaveLength(1);
    expect((await payment(t)).redelivery).toBeUndefined();
  });

  it('rejects an order that is not paid', async () => {
    const { t, resend, request } = await checkout();
    await expect(request()).rejects.toThrow('pedido pagado');
    await settle(t);
    expect(resend.emails).toHaveLength(0);
  });

  it('rejects a refunded order', async () => {
    const { t, resend, request } = await purchase();
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    await expect(request()).rejects.toThrow('pedido pagado');
    await settle(t);
    expect(resend.emails).toHaveLength(1);
  });

  it('waits for the first delivery while it is still on its way', async () => {
    const { t, resend, pay, request } = await checkout();
    await pay();
    expect((await payment(t)).email.status).toBe('pending');
    await expect(request()).rejects.toThrow('todavía se está enviando');
    await settle(t);
    expect(resend.emails).toHaveLength(1);
    expect((await payment(t)).redelivery).toBeUndefined();
  });

  it('says so when emails are not configured', async () => {
    const { t, resend, request } = await purchase();
    vi.stubEnv('RESEND_API_KEY', '');
    await expect(request()).rejects.toThrow('no está configurado');
    await settle(t);
    expect(resend.emails).toHaveLength(1);
  });

  it('does not email a purchase refunded after the request', async () => {
    const { t, admin, resend, request, original } = await purchase();
    await request();
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    await settle(t);

    expect(resend.emails).toHaveLength(1);
    expect((await listed(admin)).redelivery).toMatchObject({ status: 'skipped', error: 'status_changed' });
    expect((await payment(t)).email).toEqual(original);
  });
});
