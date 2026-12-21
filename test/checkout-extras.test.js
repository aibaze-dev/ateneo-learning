import { expect, it, vi } from 'vitest';
import { api, internal } from './api';
import { campaign, campaignEnv, attempt, paidSession, repriced } from './campaign-fixture';
import { mockStripe, rows, sendWebhook, startCheckout, stripeEvent } from './helpers';

campaignEnv();

async function checkout(options = {}) {
  const fixture = await campaign();
  const { t } = fixture;
  const stripe = mockStripe();
  const attemptId = attempt();
  const { sessionId } = await startCheckout(t, { attemptId, elements: true, ...options });
  const change = (upsellProductIds, extra) => t.action(api.checkout.updateExtras, { sessionId, attemptId, upsellProductIds, ...extra });
  return { ...fixture, stripe, attemptId, sessionId, change };
}

it('adds and removes extras on one order and session, delivering only the last selection', async () => {
  const { t, ids, stripe, sessionId, change } = await checkout();
  await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'buyer@example.com', name: 'Ana' });
  expect(await change([ids.upsellA, ids.upsellB])).toEqual({ total: 4100, currency: 'USD' });
  expect(await change([ids.upsellB])).toEqual({ total: 3200, currency: 'USD' });
  expect(stripe.requests.slice(1).map(r => r.url)).toEqual(Array(2).fill(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`));
  const { body } = stripe.requests[2];
  expect(body['line_items[1][price_data][unit_amount]']).toBe('500');
  expect(body['line_items[2][quantity]']).toBeUndefined();
  expect(await rows(t, 'orders')).toMatchObject([{ total: 3200, buyer: { name: 'Ana' } }]);
  const cartRevision = body['metadata[cartRevision]'];
  const payment = paidSession(sessionId, 3200, { metadata: { cartRevision } });
  expect((await sendWebhook(t, payment)).status).toBe(200);
  expect((await sendWebhook(t, payment)).status).toBe(200);
  expect(await rows(t, 'webhookEvents')).toHaveLength(1);
  const page = await t.query(api.storefront.getDelivery, { sessionId });
  expect(page.deliveries.map(link => link.url.split('/').pop())).toEqual(['main.pdf', 'bonus.pdf', 'upsellB.pdf']);
  const [tx] = await rows(t, 'transactions');
  expect(tx).toMatchObject({ amount: 3200, status: 'paid', stripeCheckoutSessionId: sessionId, cartRevision });
  expect(tx.deliveries.map(item => item.url.split('/').pop())).toEqual(['main.pdf', 'bonus.pdf', 'upsellB.pdf']);
  await expect(change([])).rejects.toThrow();
});

it('checks the attempt and products and leaves the previous cart intact if Stripe fails', async () => {
  const { t, ids, stripe, change } = await checkout();
  await expect(change([ids.upsellA], { attemptId: attempt() })).rejects.toThrow();
  await expect(change([ids.other])).rejects.toThrow();
  await expect(change([ids.upsellB, ids.upsellB])).rejects.toThrow();
  expect(stripe.requests).toHaveLength(1);
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  await expect(change([ids.upsellA])).rejects.toThrow();
  vi.stubGlobal('fetch', fetch);
  expect((await rows(t, 'transactions'))[0].pendingCart.until).toBe(0);
  expect((await rows(t, 'orders'))[0].total).toBe(2700);
  expect((await change([ids.upsellA])).total).toBe(3600);
  expect((await change([])).total).toBe(2700);
});

it('handles a paid webhook during the Stripe request and rejects overlapping updates', async () => {
  const { t, ids, attemptId, sessionId, change } = await checkout();
  const cartRevision = crypto.randomUUID();
  await t.mutation(internal.checkout.prepareExtras, { attemptId, sessionId, upsellProductIds: [ids.upsellB], revision: cartRevision });
  await expect(change([])).rejects.toThrow();
  await sendWebhook(t, paidSession(sessionId, 3200, { metadata: { cartRevision } }));
  expect(await rows(t, 'transactions')).toMatchObject([{ status: 'paid', amount: 3200, cartRevision }]);
  expect((await rows(t, 'orders'))[0].items.at(-1).productId).toBe(ids.upsellB);
});

it('holds a payment with a different cart revision even if the amount matches', async () => {
  const { t, admin, storeId, prices, stripe, sessionId, ids, change } = await checkout();
  await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.upsellB, { price: 900 }) });
  expect((await change([ids.upsellA])).total).toBe(3600);
  const cartRevision = stripe.requests.at(-1).body['metadata[cartRevision]'];
  expect((await change([ids.upsellB])).total).toBe(3600);
  expect(stripe.requests.at(-1).body['metadata[cartRevision]']).not.toBe(cartRevision);
  await sendWebhook(t, paidSession(sessionId, 3600, { metadata: { cartRevision } }));
  expect(await t.query(api.storefront.getDelivery, { sessionId })).toMatchObject({ status: 'needs_review', deliveries: [] });
  expect(await rows(t, 'transactions')).toMatchObject([{ reviewReason: 'cart' }]);
});

it('keeps the rate of the original session and recalculates both totals', async () => {
  const { t, ids } = await campaign();
  const rateId = await t.run(ctx => ctx.db.insert('fxRates', { base: 'USD', date: '2026-12-13', rates: { EUR: 0.92 }, chargeable: ['EUR'], fetchedAt: Date.now() }));
  mockStripe();
  const attemptId = attempt();
  const { sessionId } = await startCheckout(t, { attemptId, elements: true, currency: 'EUR' });
  await t.run(ctx => ctx.db.patch(rateId, { rates: { EUR: 1.2 } }));
  expect(await t.action(api.checkout.updateExtras, { sessionId, attemptId, upsellProductIds: [ids.upsellA] })).toEqual({ total: 3200, currency: 'EUR' });
  expect(await rows(t, 'orders')).toMatchObject([{ total: 3200, base: { amount: 3600, rate: 0.92 } }]);
});

it('reopens an edited order without replaying the creation key with different prices', async () => {
  const { t, stripe, attemptId, ids, sessionId, change } = await checkout();
  await change([ids.upsellA]);
  const resumed = await startCheckout(t, { attemptId, elements: true, retry: true });
  expect(resumed.orderId).toBe((await rows(t, 'orders'))[0]._id);
  expect(resumed).toMatchObject({ sessionId, clientSecret: 'secret_1', total: 3600, upsellProductIds: [ids.upsellA] });
  expect(stripe.requests.at(-1)).toMatchObject({ method: 'GET', url: `https://api.stripe.com/v1/checkout/sessions/${sessionId}` });
  expect(await rows(t, 'orders')).toHaveLength(1);
});

it('recovers a lost update response using the cart actually stored by Stripe', async () => {
  const { t, stripe, ids, sessionId, change } = await checkout();
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (url, init) => {
    const response = await fetch(url, init);
    if (init.method === 'POST') throw new Error('lost response');
    return response;
  });
  expect(await change([ids.upsellB])).toEqual({ total: 3200, currency: 'USD' });
  const cartRevision = stripe.requests[1].body['metadata[cartRevision]'];
  expect(stripe.requests.map(r => r.method)).toEqual(['POST', 'POST', 'GET']);
  await sendWebhook(t, paidSession(sessionId, 3200, { metadata: { cartRevision } }));
  expect(await rows(t, 'transactions')).toMatchObject([{ status: 'paid', amount: 3200, cartRevision }]);
});

it('ignores events from another session even if they name this order', async () => {
  const { t, sessionId, ids, change } = await checkout();
  const [order] = await rows(t, 'orders');
  const other = { id: 'cs_test_other', client_reference_id: order._id };
  await sendWebhook(t, stripeEvent('checkout.session.expired', other));
  await sendWebhook(t, paidSession(other.id, 2700, other));
  expect(await rows(t, 'transactions')).toMatchObject([{ status: 'pending', stripeCheckoutSessionId: sessionId }]);
  expect((await change([ids.upsellA])).total).toBe(3600);
});

it('rejects changes after expiry and never lets a late update reopen an expired order', async () => {
  const { t, attemptId, sessionId, ids, change } = await checkout();
  const revision = crypto.randomUUID();
  const { transactionId } = await t.mutation(internal.checkout.prepareExtras, { attemptId, sessionId, upsellProductIds: [ids.upsellA], revision });
  await sendWebhook(t, stripeEvent('checkout.session.expired', { id: sessionId }));
  expect(await t.mutation(internal.checkout.finishExtras, { transactionId, revision, success: true })).toBe(false);
  await expect(change([])).rejects.toThrow();
  expect(await rows(t, 'orders')).toMatchObject([{ status: 'expired', total: 2700 }]);
});

it('allows only a matching signed payment to settle an update lost during an outage', async () => {
  const { t, ids, sessionId, change } = await checkout();
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', async () => { throw new Error('timeout'); });
  await expect(change([ids.upsellA])).rejects.toThrow();
  vi.stubGlobal('fetch', fetch);
  const [tx] = await rows(t, 'transactions');
  const payment = paidSession(sessionId, 3600, { metadata: { cartRevision: tx.pendingCart.revision } });
  expect((await sendWebhook(t, payment, { secret: 'invalid' })).status).toBe(400);
  expect(await t.query(api.storefront.getDelivery, { sessionId })).toMatchObject({ status: 'pending', deliveries: [] });
  expect((await sendWebhook(t, payment)).status).toBe(200);
  const page = await t.query(api.storefront.getDelivery, { sessionId });
  expect(page.status).toBe('paid');
  expect(page.deliveries.at(-1).url).toBe('https://files.example.com/upsellA.pdf');
});
