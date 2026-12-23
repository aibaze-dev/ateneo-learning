import { expect, it, vi } from 'vitest';
import { api } from './api';
import { campaign, campaignEnv, paidSession } from './campaign-fixture';
import { mockStripe, rows, sendWebhook, startCheckout, stripeEvent } from './helpers';

campaignEnv();

async function redirected(kind = 'main') {
  const { t, ids } = await campaign();
  const stripe = mockStripe();
  const attemptId = crypto.randomUUID();
  const parent = kind === 'post' && await startCheckout(t);
  if (parent) await sendWebhook(t, paidSession(parent.sessionId, parent.total));
  const original = parent
    ? await t.action(api.checkout.startPostPurchase, { parentSessionId: parent.sessionId, attemptId, via: 'path', elements: true })
    : await startCheckout(t, { attemptId, elements: true, emailOnly: kind === 'main', downsell: kind === 'downsell', upsellProductIds: kind === 'main' ? [ids.upsellA] : [] });
  const { sessionId, orderId, clientSecret, expiresAt, total } = original;
  const args = { sessionId, subdomain: 'inversion', proof: parent ? parent.sessionId : attemptId };
  const check = (changes = {}) => t.action(api.checkout.resumeRedirect, { ...args, ...changes });
  const intent = { id: 'pi_' + sessionId, status: 'requires_payment_method', amount_received: 0, amount: total, currency: 'usd', metadata: { orderId } };
  const session = {
    id: sessionId, client_secret: clientSecret, client_reference_id: orderId, mode: 'payment', ui_mode: 'elements',
    status: 'open', payment_status: 'unpaid', amount_total: total, currency: 'usd', metadata: { orderId },
    expires_at: expiresAt / 1000, payment_intent: intent,
    name_collection: { individual: { enabled: kind === 'downsell', optional: false } },
  };
  const get = vi.fn(async () => Response.json(session));
  vi.stubGlobal('fetch', get);
  return { t, session, intent, original, check, get, stripe };
}

it.each(['main', 'downsell', 'post'])('only resumes the existing %s session, even across tabs', async kind => {
  const { t, get, check, original, intent, stripe } = await redirected(kind);
  const { sessionId, total } = original;
  if (kind === 'main') {
    expect(total).toBe(3600);
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'buyer@example.com', name: 'Ana' });
  }
  expect(await check({ proof: crypto.randomUUID() })).toBeNull();
  expect(await check({ subdomain: 'another' })).toBeNull();
  expect(get).not.toHaveBeenCalled();
  const before = await rows(t, 'orders');
  const [one, two] = await Promise.all([check(), check()]);
  expect(one).toMatchObject({ ...original, intentId: intent.id, requireName: kind === 'downsell' });
  expect(two).toEqual(one);
  if (kind === 'main') expect(one.buyer.name).toBe('Ana');
  expect(get).toHaveBeenCalledTimes(2);
  for (const [url, init] of get.mock.calls) {
    expect(init.method).toBe('GET');
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions/' + sessionId + '?expand[]=payment_intent');
  }
  expect(await rows(t, 'orders')).toEqual(before);
  expect(await rows(t, 'transactions')).toHaveLength(before.length);
  expect(stripe.requests).toHaveLength(before.length);
  const paid = paidSession(sessionId, total);
  await sendWebhook(t, paid);
  await sendWebhook(t, paid);
  expect(await check()).toBeNull();
  expect((await t.query(api.storefront.getDelivery, { sessionId })).status).toBe('paid');
});

it('keeps incomplete, authorized, processing, settled and ambiguous intents blocked', async () => {
  const { session, intent, get, check } = await redirected();
  for (const status of ['requires_action', 'requires_capture', 'requires_confirmation', 'processing', 'succeeded', 'canceled', undefined]) {
    session.payment_intent = { ...intent, status };
    expect(await check(), status).toBeNull();
  }
  for (const other of [null, intent.id, {}, { amount_received: 1 }, { amount: 10 }, { currency: 'eur' }, { metadata: {} }]) {
    session.payment_intent = other && typeof other === 'object' && Object.keys(other).length ? { ...intent, ...other } : other;
    expect(await check()).toBeNull();
  }
  session.payment_intent = intent;
  for (const patch of [
    { id: 'cs_test_other' }, { client_reference_id: 'other' }, { client_secret: null }, { status: 'expired' },
    { status: 'complete' }, { payment_status: 'paid' }, { expires_at: Date.now() / 1000 + 30 },
    { amount_total: 42 }, { currency: 'eur' }, { metadata: { cartRevision: 'other' } },
  ]) {
    get.mockResolvedValueOnce(Response.json({ ...session, ...patch }));
    expect(await check()).toBeNull();
  }
  get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('bad json'))
    .mockResolvedValueOnce(Response.json(session, { status: 500 }));
  for (let i = 0; i < 3; i++) expect(await check()).toBeNull();
});

it('discards a stale Stripe response when the payment webhook wins the race', async () => {
  const { t, original, session, get, check } = await redirected();
  const waiting = Promise.withResolvers();
  const started = Promise.withResolvers();
  get.mockImplementationOnce(() => { started.resolve(); return waiting.promise; });
  const result = check();
  await started.promise;
  await sendWebhook(t, paidSession(original.sessionId, original.total));
  waiting.resolve(Response.json(session));
  expect(await result).toBeNull();
  expect(get).toHaveBeenCalledOnce();
});

it('never revives a session after the expiration webhook', async () => {
  const { t, original, check, get } = await redirected();
  await sendWebhook(t, stripeEvent('checkout.session.expired', { id: original.sessionId }));
  expect(await check()).toBeNull();
  expect(get).not.toHaveBeenCalled();
});
