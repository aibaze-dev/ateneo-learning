import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { campaignEnv, campaign, attempt, paidSession } from './campaign-fixture';
import { mockStripe, rows, sendWebhook, startCheckout, stripeEvent } from './helpers';
import { purchaseReturn } from '../src/storefront/store-paths.js';
import { pixelAmount } from '../shared/pixels.js';

vi.mock('../convex/lib/request_ip', () => ({
  clientIp: async () => '192.0.2.8',
  clientRequest: async () => ({ userAgent: 'Browser test', ip: '192.0.2.8' }),
}));
campaignEnv();
afterEach(() => vi.useRealTimers());

const pixel = '1234567890';
const meta = { fbp: 'fb.1.1760000000000.1234', fbc: 'fb.1.1760000000000.AbC-123' };
async function setup(statuses = []) {
  const fixture = await campaign();
  vi.useFakeTimers();
  vi.stubEnv('META_CAPI_TOKENS', JSON.stringify({ [pixel]: 'test-token' }));
  vi.stubEnv('META_CAPI_TEST_CODE', 'TEST123');
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const status = statuses.shift() ?? 200;
    return Response.json({ events_received: status === 200 ? 1 : 0 }, { status });
  });
  mockStripe();
  return { ...fixture, calls };
}
async function tick(t, ms = 1) {
  vi.advanceTimersByTime(ms);
  await t.finishInProgressScheduledFunctions();
}
const delivery = (t, sessionId) => t.query(api.storefront.getDelivery, { sessionId });

describe('Meta Purchase from a verified payment', () => {
  it('shares one opaque ID and amount with the browser even if nobody opens the page', async () => {
    const { t, calls, admin, offerId } = await setup();
    await admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds: [pixel, '22222'] } });
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.store.metaCapi).toBe(true);
    expect(JSON.stringify(view)).not.toContain('test-token');
    const { sessionId } = await startCheckout(t, { meta });
    expect((await delivery(t, sessionId)).purchaseEventId).toBeUndefined();
    const webhook = paidSession(sessionId, 2700);
    await sendWebhook(t, webhook);
    await sendWebhook(t, webhook);
    await sendWebhook(t, paidSession(sessionId, 2700));
    await tick(t);
    expect(calls).toHaveLength(1);
    const page = await delivery(t, sessionId);
    const { url, headers, body } = calls[0];
    expect(url).toBe('https://graph.facebook.com/v25.0/1234567890/events');
    expect(headers.Authorization).toBe('Bearer test-token');
    expect(body.test_event_code).toBe('TEST123');
    expect(page.purchaseEventId).toMatch(/^[a-f0-9]{64}$/);
    expect(body.data[0]).toMatchObject({
      event_id: page.purchaseEventId, event_name: 'Purchase', action_source: 'website',
      event_source_url: 'https://auth-test.convex.site/l/inversion/post-purchase',
      user_data: { ...meta, client_ip_address: '192.0.2.8', client_user_agent: 'Browser test' },
      custom_data: { value: 27, currency: 'USD', purchase_type: 'main' },
    });
    expect(JSON.stringify(body)).not.toMatch(/cs_test_|secret_|@example|Compradora|test-token/);
    expect(page.purchasePixelIds).toEqual([pixel, '22222']);
    expect((await rows(t, 'transactions'))[0].metaContext).toBeUndefined();
    vi.setSystemTime(Date.now() + 49 * 3600_000);
    expect((await delivery(t, sessionId)).purchasePixelIds).toEqual(['22222']);
  });

  it('retries transient errors with the same ID and counts the paid upsell separately', async () => {
    const { t, calls } = await setup([503, 200, 200]);
    const { sessionId } = await startCheckout(t, { meta, via: 'subdomain' });
    await sendWebhook(t, paidSession(sessionId, 2700));
    await tick(t);
    await tick(t, 60001);
    expect(calls).toHaveLength(2);
    expect(calls[0].body).toEqual(calls[1].body);
    expect(calls[0].body.data[0].event_source_url).toBe('https://inversion.auth-test.convex.site/post-purchase');
    const post = await t.action(api.checkout.startPostPurchase, { parentSessionId: sessionId, attemptId: attempt(), via: 'path', meta });
    await sendWebhook(t, paidSession(post.sessionId, 4700));
    await tick(t);
    const page = await delivery(t, post.sessionId);
    expect(calls).toHaveLength(3);
    expect(calls[2].body.data[0].event_id).toBe(page.purchaseEventId);
    expect(page.purchaseEventId).not.toBe(calls[0].body.data[0].event_id);
    expect(calls[2].body.data[0].custom_data).toEqual(pixelAmount(page.total, page.currency, page.isPostPurchase));
    expect(calls[2].body.data[0].custom_data).toEqual({ purchase_type: 'upsell', value: 47, currency: 'USD' });
  });

  it('accepts late cookies only while pending and preserves existing attribution', async () => {
    const { t, calls } = await setup();
    const { sessionId } = await startCheckout(t, { meta: {} });
    const update = data => t.mutation(api.meta.updateBrowser, { sessionId, meta: data });
    await update({ fbp: meta.fbp, fbc: 'invalid' });
    await update({ fbp: meta.fbp + '5', fbc: meta.fbc });
    await sendWebhook(t, paidSession(sessionId, 2700));
    await update({ fbc: meta.fbc + '6' });
    await tick(t);
    expect(calls[0].body.data[0].user_data).toMatchObject(meta);
    expect((await rows(t, 'transactions'))[0].metaContext).toBeUndefined();
  });

  it('does not transfer a pending purchase to a replacement pixel', async () => {
    const { t, calls, admin, offerId } = await setup();
    vi.stubEnv('META_CAPI_TOKENS', JSON.stringify({ [pixel]: 'initial', '22222': 'replacement' }));
    const { sessionId } = await startCheckout(t, { meta });
    await admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds: ['22222'] } });
    await sendWebhook(t, paidSession(sessionId, 2700));
    await tick(t);
    expect(calls).toHaveLength(0);
    expect((await delivery(t, sessionId)).purchasePixelIds).toEqual([]);
    expect(await t.mutation(api.post_purchase.claimPurchaseEvent, { sessionId, reservationId: attempt() })).toBe(false);
  });

  it('checks enabled destinations again before retrying a server delivery', async () => {
    const { t, calls, admin, offerId } = await setup([503]);
    await admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds: [pixel, '22222'] } });
    const { sessionId } = await startCheckout(t, { meta });
    vi.stubEnv('META_CAPI_TOKENS', JSON.stringify({ [pixel]: 'initial', '22222': 'new' }));
    await sendWebhook(t, paidSession(sessionId, 2700));
    await tick(t);
    expect(calls).toHaveLength(1);
    await admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds: ['22222'] } });
    await tick(t, 60001);
    expect(calls).toHaveLength(1);
    expect((await delivery(t, sessionId)).purchasePixelIds).toEqual(['22222']);
  });

  it('reserves a purchase for one tab and releases failed and abandoned pixels', async () => {
    const { t, admin, offerId } = await setup();
    await admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds: [pixel, '22222'] } });
    const { sessionId } = await startCheckout(t);
    await sendWebhook(t, paidSession(sessionId, 2700));
    const claim = reservationId => t.mutation(api.post_purchase.claimPurchaseEvent, { sessionId, reservationId });
    const finish = (reservationId, sent) => t.mutation(api.post_purchase.finishPurchaseEvent, { sessionId, reservationId, sent });
    const first = attempt(), second = attempt(), third = attempt();
    expect(await claim(first)).toEqual([pixel, '22222']);
    await finish(second, [pixel]);
    expect(await claim(second)).toBe(false);
    await finish(first, [pixel, '33333']);
    expect((await rows(t, 'transactions'))[0].pixelSentTo).toEqual([pixel]);
    expect(await claim(second)).toEqual(['22222']);
    vi.setSystemTime(Date.now() + 60001);
    expect(await claim(third)).toEqual(['22222']);
    await finish(second, ['22222']);
    await finish(third, []);
    expect(await claim(first)).toEqual(['22222']);
    await finish(first, ['22222']);
    expect(await claim(attempt())).toBe(false);
    expect((await delivery(t, sessionId)).purchasePixelIds).toEqual([]);
  });

  it('skips held payments, refunds before dispatch and unconfigured pixels', async () => {
    const { t, calls } = await setup();
    const held = await startCheckout(t, { meta });
    await sendWebhook(t, paidSession(held.sessionId, 1));
    const refunded = await startCheckout(t, { meta });
    await sendWebhook(t, paidSession(refunded.sessionId, 2700));
    await sendWebhook(t, stripeEvent('charge.refunded', { payment_intent: 'pi_' + refunded.sessionId, refunded: true }));
    await tick(t);
    vi.stubEnv('META_CAPI_TOKENS', '');
    const off = await startCheckout(t, { meta });
    await sendWebhook(t, paidSession(off.sessionId, 2700));
    await tick(t);
    expect(calls).toHaveLength(0);
    expect((await delivery(t, off.sessionId)).purchasePixelIds).toEqual([pixel]);
  });
});

it('removes the delivery key before tracking and preserves the email flag and previews', () => {
  expect(purchaseReturn(new URLSearchParams('session_id=cs_123&from=email&payment_intent_client_secret=hidden'))).toEqual({
    search: 'from=email', state: { purchaseSession: 'cs_123' },
  });
  expect(purchaseReturn(new URLSearchParams('session_id=preview'))).toBeNull();
  expect(purchaseReturn(new URLSearchParams())).toBeNull();
});
