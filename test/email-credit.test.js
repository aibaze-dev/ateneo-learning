import { afterEach, describe, expect, it, vi } from 'vitest';
import * as origin from '../convex/lib/email_origin';
import { ATTRIBUTION_WINDOW_MS } from '../shared/email-calendar.js';
import { recoveryReport } from '../shared/recovery-report.js';
import { api } from './api';
import { campaign, campaignEnv, paidSession, start } from './campaign-fixture';
import { mockStripe, rows, sendWebhook, startCheckout, stripeEvent } from './helpers';

campaignEnv();
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const now = Date.UTC(2026, 11, 2, 18);
const boundary = now - ATTRIBUTION_WINDOW_MS;
const buyer = 'buyer@example.com';
const ad = { source: 'ig', content: 'Video' };
const live = (sessionId, amount = 2700, extra) => ({ ...paidSession(sessionId, amount, extra), livemode: true });

async function checkout() {
  const setup = await campaign();
  const { t, storeId, offerId } = setup;
  mockStripe();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const cart = await t.run(ctx => ctx.db.insert('orders', {
    storeId, offerId, attemptId: 'earlier', status: 'expired', currency: 'USD', total: 2700,
    recoveryStartedAt: boundary - 100, buyer: { name: 'Ana', email: buyer }, buyerEmailKey: buyer, items: [],
  }));
  const message = ({ sentAt = boundary - 10, step = 1, emailKey = buyer, parentOrderId, status = 'sent', clicks = [], market = storeId } = {}) =>
    t.run(async ctx => {
      const orderId = parentOrderId ?? cart;
      const send = { storeId: market, emailKey, orderId, to: emailKey, sentAt, delivery: { updatedAt: sentAt, status, attempts: 1 } };
      const emailId = parentOrderId
        ? await ctx.db.insert('postPurchaseEmails', { ...send, step })
        : await ctx.db.insert('recoveryEmails', { ...send, sequence: { orderId, step } });
      for (const clickedAt of clicks) await ctx.db.insert('emailClicks', {
        storeId: market, emailKey, emailId, parentOrderId, step, clickedAt, navigationId: crypto.randomUUID(),
        flow: parentOrderId ? 'post' : 'cart', destination: parentOrderId ? 'post' : 'checkout',
      });
      return emailId;
    });
  const report = async () => {
    const result = await setup.admin.query(api.recovery_report.page, {
      storeId, flow: 'cart', series: 'payment', from: now, through: now, cursor: null,
    });
    const facts = recoveryReport('cart');
    facts.addPage(result.page);
    return facts.finish();
  };
  return { ...setup, message, report };
}

describe('credit on signed payment', () => {
  it('uses the normalized final email and latest click, even across months and a more recent send', async () => {
    const { t, message, report } = await checkout();
    await message({ clicks: [boundary] });
    const emailId = await message({ step: 4, clicks: [boundary - 1, boundary + 1, now + 1] });
    await message({ step: 2, sentAt: now - 1 });
    await message({ emailKey: 'draft@example.com', clicks: [now - 1] });
    const { sessionId } = await startCheckout(t, { attribution: ad });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, name: 'B', email: 'draft@example.com' });
    const event = live(sessionId, 2700, { customer_details: { email: ' Buyer@Example.com ', name: 'Ana' } });
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    await sendWebhook(t, paidSession(sessionId, 2700));
    const credit = { kind: 'attributed', flow: 'cart', emailId, step: 4, at: boundary + 1 };
    expect(await rows(t, 'transactions')).toMatchObject([{ emailCredit: credit, paidAt: now, livemode: true }]);
    const [, paid] = await rows(t, 'orders');
    expect(paid).toMatchObject({ attribution: ad, buyerEmailKey: buyer });
    const data = await report();
    expect(data.total).toMatchObject({ attributed: 2700, assisted: 0 });
    expect(data.total.payments).toMatchObject([{ emailId, step: 4, creditAt: boundary + 1, usd: 2700 }]);
    await t.action(api.checkout.startPostPurchase, { parentSessionId: sessionId, attemptId: crypto.randomUUID(), via: 'path', fromEmail: true });
    await sendWebhook(t, live('cs_test_2', 4700));
    expect((await rows(t, 'transactions'))[1]).not.toHaveProperty('emailCredit');
  });

  it.each([
    [boundary, boundary - 1, 'attributed'],
    [boundary - 1, boundary, 'assisted'],
    [boundary - 1, boundary - 1, null],
  ])('cuts off clicks at %i and sends at %i', async (clickedAt, sentAt, kind) => {
    const { t, message } = await checkout();
    const clicked = await message({ clicks: [clickedAt] });
    const sent = await message({ step: 2, sentAt });
    await message({ step: 5, sentAt: now - 1, status: 'failed' });
    await message({ step: 3, sentAt: now + 1 });
    const { sessionId } = await start(t);
    await sendWebhook(t, live(sessionId));
    const [payment] = await rows(t, 'transactions');
    if (!kind) expect(payment.emailCredit).toBeUndefined();
    else expect(payment.emailCredit).toMatchObject({ kind, emailId: kind === 'attributed' ? clicked : sent, at: boundary });
  });

  it('limits post clicks to the parent order and uses its contact when Stripe omits it', async () => {
    const { t, message } = await checkout();
    for (let i = 0; i < 2; i++) await sendWebhook(t, live((await start(t)).sessionId));
    const [, first, second] = await rows(t, 'orders');
    const emailId = await message({ parentOrderId: first._id, step: 5, sentAt: now - 30, clicks: [now - 20] });
    await message({ parentOrderId: second._id, sentAt: now - 10, clicks: [now - 1] });
    const { sessionId } = await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: crypto.randomUUID(), via: 'path' });
    await sendWebhook(t, live(sessionId, 4700, { customer_details: { name: 'Ana' } }));
    expect((await rows(t, 'transactions'))[2].emailCredit).toEqual({ flow: 'post', kind: 'attributed', step: 5, emailId, at: now - 20 });
  });

  it('does not use clicks or sends from another market of the same offer', async () => {
    const { t, admin, offerId, message } = await checkout();
    const market = await admin.mutation(api.stores.create, { offerId, language: 'es' });
    await message({ market, sentAt: now - 10, clicks: [now - 1] });
    await sendWebhook(t, live((await start(t)).sessionId));
    expect((await rows(t, 'transactions'))[0].emailCredit).toBeUndefined();
  });

  it('keeps test payments and charges under review identifiable without adding their revenue', async () => {
    const { t, message, report } = await checkout();
    await message({ sentAt: now - 1 });
    await sendWebhook(t, { ...live((await start(t)).sessionId), livemode: false });
    await sendWebhook(t, live((await start(t)).sessionId, 100));
    const [test, review] = await rows(t, 'transactions');
    expect(test).toMatchObject({ status: 'paid', livemode: false, paidAt: now });
    expect(review).toMatchObject({ status: 'needs_review', livemode: true, paidAt: now });
    expect(review.emailCredit).toBeUndefined();
    expect(await report()).toMatchObject({ total: { assisted: 0, attributed: 0 }, funnel: { review: 1, test: 1 } });
  });

  it('delivers immediately if attribution fails and retries using the original payment cutoff', async () => {
    const { t, message } = await checkout();
    const emailId = await message({ sentAt: boundary });
    vi.spyOn(origin, 'emailOrigin').mockRejectedValueOnce(new Error('failed lookup'));
    const { sessionId } = await start(t);
    await sendWebhook(t, live(sessionId));
    expect((await t.query(api.storefront.getDelivery, { sessionId })).deliveries).toHaveLength(2);
    expect((await rows(t, 'transactions'))[0].emailCredit).toBeUndefined();
    await message({ step: 4, sentAt: now + 1, clicks: [now + 2] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await rows(t, 'transactions'))[0].emailCredit).toMatchObject({ emailId, kind: 'assisted', at: boundary });
  });
});

describe('cumulative charge refunds', () => {
  it('reconciles snapshots before and after payment and reverses the original equivalent in USD', async () => {
    const { t, message, report } = await checkout();
    const emailId = await message({ sentAt: now - 10 });
    const rate = await t.run(ctx => ctx.db.insert('fxRates', { base: 'USD', date: '2026-12-02', fetchedAt: now, rates: { ISK: 100 }, chargeable: ['ISK'] }));
    const { sessionId } = await startCheckout(t, { currency: 'ISK' });
    const refund = amount => stripeEvent('charge.refunded', {
      payment_intent: 'pi_' + sessionId, currency: 'isk', amount_refunded: amount * 100, refunded: amount === 2700,
    });
    await sendWebhook(t, refund(500));
    await sendWebhook(t, refund(100));
    await sendWebhook(t, live(sessionId, 270000, { currency: 'isk' }));
    expect((await report()).total).toMatchObject({ assisted: 2200, payments: [{ emailId, amount: 2700, currency: 'ISK', refunded: 500 }] });
    await t.run(ctx => ctx.db.patch(rate, { rates: { ISK: 200 } }));
    const larger = refund(1500);
    for (const event of [larger, larger, refund(700)]) await sendWebhook(t, event);
    expect((await report()).total).toMatchObject({ assisted: 1200, payments: [{ emailId, refunded: 1500 }] });
    expect((await t.query(api.storefront.getDelivery, { sessionId })).deliveries).toHaveLength(2);
    await sendWebhook(t, refund(2700));
    await sendWebhook(t, refund(2000));
    expect((await report()).total).toMatchObject({ assisted: 0, payments: [{ emailId, refunded: 2700, usd: 0 }] });
    expect((await t.query(api.storefront.getDelivery, { sessionId })).deliveries).toHaveLength(2);
  });

  it('keeps the source of a payment fully refunded in advance and sends no delivery', async () => {
    const { t, message, report } = await checkout();
    const emailId = await message({ clicks: [now - 1] });
    const { sessionId } = await start(t);
    const payment_intent = { id: 'pi_' + sessionId };
    await sendWebhook(t, stripeEvent('charge.refunded', { payment_intent, currency: 'usd', amount_refunded: 2700, refunded: true }));
    await sendWebhook(t, live(sessionId, 2700, { payment_intent }));
    expect(await rows(t, 'transactions')).toMatchObject([{ status: 'refunded', emailCredit: { emailId }, paidAt: now, refundedAmount: 2700 }]);
    expect((await report()).total).toMatchObject({ attributed: 0, payments: [{ emailId, usd: 0 }] });
    expect((await t.query(api.storefront.getDelivery, { sessionId })).deliveries).toEqual([]);
  });
});
