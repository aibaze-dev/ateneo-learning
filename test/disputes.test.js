import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { mockStripe, stripeEvent, sendWebhook, rows } from './helpers';
import { campaign, campaignEnv, start, paidSession } from './campaign-fixture';
import { paymentAmounts } from '../shared/profitability.js';

campaignEnv();
afterEach(() => vi.useRealTimers());

async function fixture(amounts = [2700], { pending = false } = {}) {
  vi.useFakeTimers();
  const { t, admin, storeId } = await campaign();
  mockStripe();
  const charges = [], disputes = [], alerts = [], posts = [], refunds = [];
  for (const amount of amounts) {
    const { sessionId } = await start(t);
    if (!pending) await sendWebhook(t, { ...paidSession(sessionId, 2700), livemode: false });
    const tx = (await rows(t, 'transactions')).find(row => row.stripeCheckoutSessionId === sessionId);
    const i = charges.length;
    await t.run(async ctx => {
      await ctx.db.patch(tx._id, { amount, accessGrantedAt: undefined });
      await ctx.db.patch(tx.orderId, { total: amount });
    });
    const charge = 'ch_' + i;
    charges.push({ id: charge, paid: true, status: 'succeeded', captured: true, amount_captured: amount, amount,
      amount_refunded: 0, disputed: false, payment_intent: `pi_${sessionId}`, metadata: { orderId: tx.orderId }, currency: 'usd', livemode: false });
    disputes.push({ id: 'dp_' + i, charge, amount, currency: 'usd', status: 'needs_response', livemode: false, evidence_details: { due_by: 1999999999 } });
    alerts.push({ id: 'issfr_' + i, charge, actionable: true, livemode: false });
  }
  const response = { lose: false, fail: false, pending: false, withdraw: false };
  let reads = 0;
  const fetch = vi.fn(async (url, init) => {
    const path = new URL(url).pathname;
    const i = Number(path.match(/_(\d+)/)?.[1]);
    if (init.method === 'POST') {
      const body = Object.fromEntries(new URLSearchParams(init.body));
      posts.push({ path, body, key: new Headers(init.headers).get('Idempotency-Key') });
      if (response.fail) return Response.json({ error: { type: 'invalid_request_error', message: 'invalid' } }, { status: 400 });
      if (path.endsWith('/close')) {
        disputes[i].status = 'lost';
        if (response.onClose) await response.onClose();
        if (response.lose) throw new Error('lost response');
        return Response.json(disputes[i]);
      }
      const ch = charges.find(c => c.id === body.charge);
      ch.amount_refunded += Number(body.amount);
      const result = { id: 're_' + ch.id, amount: Number(body.amount), currency: ch.currency, charge: ch.id,
        metadata: { ateneoReservation: body['metadata[ateneoReservation]'] }, status: 'succeeded' };
      refunds.push(result);
      if (response.lose) throw new Error('lost response');
      return Response.json(response.pending ? { ...result, status: 'pending' } : result);
    }
    if (path.includes('/refunds/')) return Response.json({ ...refunds[0], status: 'canceled' });
    if (path.includes('/refunds')) return Response.json({ data: refunds });
    if (path.includes('/charges/')) return Response.json(charges[i]);
    if (path.includes('/disputes/')) {
      if (response.withdraw && ++reads > 1) disputes[i].status = 'warning_closed';
      return Response.json(disputes[i]);
    }
    if (path.includes('/early_fraud_warnings/')) return Response.json(alerts[i]);
    throw new Error('Unexpected request ' + path);
  });
  vi.stubGlobal('fetch', fetch);
  const event = (i, radar = true, type = 'created') => ({ ...stripeEvent(radar ? 'radar.early_fraud_warning.created' : 'charge.dispute.' + type,
    radar ? alerts[i] : disputes[i]), livemode: false });
  const flush = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const send = async (...events) => {
    for (const e of events) expect((await sendWebhook(t, e)).status).toBe(200);
    await flush();
  };
  const inquiry = i => {
    disputes[i].status = 'warning_needs_response';
    return event(i, false);
  };
  const notices = () => admin.query(api.disputes.notices, {});
  return { t, admin, storeId, event, inquiry, send, notices, charges, disputes, alerts, posts, response, fetch };
}

describe('verified Stripe decisions', () => {
  it('accepts formal disputes above USD 50 once and rejects invalid signatures', async () => {
    const { t, admin, event, send, posts, fetch, notices, storeId } = await fixture([5000, 5001]);
    const e = event(0, false);
    expect((await sendWebhook(t, e, { secret: 'wrong' })).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    await send(e, e, event(1, false));
    expect(posts.map(p => p.key).sort()).toEqual(['accept-dispute-dp_0', 'accept-dispute-dp_1']);
    const { items, unread, usage } = await notices();
    expect(unread).toBe(2);
    expect(usage.used).toBe(0);
    const item = items.find(row => row.amount === 5001);
    expect(item).toMatchObject({ status: 'lost', manual: false });
    expect(await admin.query(api.orders.list, { storeId, orderId: item.orderId })).toMatchObject([{ status: 'lost', disputeLoss: 5001 }]);
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).deliveries).toHaveLength(2);
    await expect(t.query(api.disputes.notices, {})).rejects.toThrow();
  });

  it('preserves proof of acceptance when the closing webhook arrives before our response', async () => {
    const { t, event, send, posts, response, notices } = await fixture();
    response.onClose = () => sendWebhook(t, event(0, false, 'closed'));
    await send(event(0, false));
    const [item] = (await notices()).items;
    expect(item).toMatchObject({ status: 'lost', acceptedByAteneoAt: expect.any(Number) });
    await send(event(0, false, 'updated'));
    expect((await notices()).items[0].acceptedByAteneoAt).toBe(item.acceptedByAteneoAt);
    expect(posts).toHaveLength(1);
  });

  it('does not attribute a loss to Ateneo without a successful close response', async () => {
    const { event, send, posts, response, disputes, notices } = await fixture([2700,2700]);
    disputes[0].status = 'lost';
    response.lose = true;
    await send(event(0, false, 'closed'), event(1, false));
    expect(posts).toHaveLength(1);
    const { items } = await notices();
    expect(items.every(i => i.status === 'lost' && !i.acceptedByAteneoAt)).toBe(true);
  });

  it('keeps a confirmed refund on its inquiry after closing, without attributing it to another case', async () => {
    const { event, inquiry, send, disputes, notices } = await fixture([2700,2700]);
    await send(inquiry(0));
    disputes[0].status = disputes[1].status = 'warning_closed';
    await send(event(0, false, 'closed'), event(1, false, 'closed'));
    const { items } = await notices();
    expect(items.find(i => i.objectId === 'dp_0')).toMatchObject({ status: 'warning_closed', refundedByAteneo: 2700 });
    expect(items.find(i => i.objectId === 'dp_1').refundedByAteneo).toBeUndefined();
  });

  it('rejects foreign, mismatched and unverified payments and keeps the deadline after reading', async () => {
    const { admin, inquiry, send, charges, posts, notices } = await fixture([2700,2700,2700,2700,2700]);
    charges[1].metadata.orderId = 'foreign';
    charges[2].currency = 'eur';
    charges[4].amount = charges[4].amount_captured = 1234;
    await send({ ...inquiry(0), account: 'acct_other' }, inquiry(1), inquiry(2), { ...inquiry(3), livemode: true }, inquiry(4));
    expect(posts).toEqual([]);
    const items = (await notices()).items;
    expect(items.filter(i => i.manual)).toHaveLength(5);
    const row = items.find(i => i.objectId === 'dp_1');
    await admin.mutation(api.disputes.read, { caseId: row._id });
    expect((await notices()).items.find(i => i._id === row._id)).toMatchObject({
      manual: true, unread: false, status: 'warning_needs_response', dueAt: 1999999999000,
    });
  });

  it('only notifies for active and inactive Radar alerts, regardless of amount or prior refunds', async () => {
    const { t, event, send, charges, alerts, posts, notices } = await fixture([1400, 9900, 2700]);
    alerts[2].actionable = false;
    charges[2].amount_refunded = 2700;
    const before = await rows(t, 'transactions');
    const e = event(0);
    await send(e, e, event(1), event(2));
    const { items, unread, usage } = await notices();
    expect(unread).toBe(3);
    expect(items.every(row => row.radar && !row.manual && row.orderId && row.outcome.includes('Solo aviso'))).toBe(true);
    expect(usage).toMatchObject({ used: 0, paused: false });
    expect(posts).toEqual([]);
    expect(await rows(t, 'preventiveRefunds')).toEqual([]);
    expect(await rows(t, 'transactions')).toEqual(before);
  });

  it.each(['inquiry', 'radar', 'formal'])('waits for the signed payment after an early %s event', async kind => {
    const { t, event, inquiry, send, posts, notices } = await fixture([2700], { pending: true });
    const early = kind === 'inquiry' ? inquiry(0) : event(0, kind === 'radar');
    await sendWebhook(t, early);
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect((await notices()).items[0]).toMatchObject({ outcome: 'Esperando confirmación del pago', manual: false });
    expect(posts).toEqual([]);
    expect(await rows(t, 'preventiveRefunds')).toEqual([]);
    vi.advanceTimersByTime(569);
    await send({ ...paidSession('cs_test_1', 2700), livemode: false }, early);
    const result = await notices();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ manual: false, orderId: expect.any(String) });
    expect(result.usage.used).toBe(kind === 'inquiry' ? 1 : 0);
    expect(posts.map(p => p.path)).toEqual(kind === 'radar' ? [] : [kind === 'inquiry' ? '/v1/refunds' : '/v1/disputes/dp_0/close']);
    expect((await rows(t, 'transactions'))[0].status).toBe({inquiry:'refunded', radar:'paid', formal:'lost'}[kind]);
  });

  it('leaves an inquiry for manual review if payment confirmation never arrives', async () => {
    const { t, inquiry, send, posts, notices } = await fixture([2700], { pending: true });
    await send(inquiry(0));
    expect(posts).toEqual([]);
    expect((await notices()).items).toMatchObject([{ manual: true, status: 'warning_needs_response' }]);
    expect(await rows(t, 'preventiveRefunds')).toEqual([]);
  });

  it('reconciles a lost response and only refunds the remaining balance without a fraud reason', async () => {
    const { t, event, inquiry, send, charges, disputes, posts, response, notices } = await fixture([2700,2700]);
    charges[0].amount_refunded = 500;
    response.lose = true;
    const e = inquiry(0);
    await send(e, e);
    expect(posts).toMatchObject([{ body: { amount: '2200' }, key: 'ateneo-prevent-ch_0' }]);
    expect((await notices()).usage.completed).toBe(1);
    response.lose = false;
    for (const d of disputes) d.status = 'warning_needs_response';
    await send(event(0, false), event(1, false));
    expect(posts).toHaveLength(2);
    for (const post of posts) expect(post.body).not.toHaveProperty('reason');
    expect((await rows(t, 'transactions')).map(tx => tx.refundedAmount)).toEqual([2700,2700]);
    expect((await notices()).usage.used).toBe(2);
  });

  it('reserves the third slot atomically, persists the pause and still processes a formal dispute', async () => {
    const { t, event, inquiry, send, posts, admin, notices } = await fixture(Array(7).fill(1400));
    await send(inquiry(0), inquiry(1));
    await send(inquiry(2), inquiry(3));
    expect(posts).toHaveLength(3);
    expect((await notices()).usage).toMatchObject({ used: 3, paused: true, nextAt: expect.any(Number) });
    await send(inquiry(4), event(5, false));
    expect(posts).toHaveLength(4);
    expect(posts[3].path).toContain('/close');
    await expect(t.mutation(api.disputes.resume, {})).rejects.toThrow();
    vi.setSystemTime(Date.now() + 86400001);
    expect((await notices()).usage).toMatchObject({ used: 0, paused: true });
    await admin.mutation(api.disputes.resume, {});
    await send(inquiry(4), inquiry(6));
    expect(posts).toHaveLength(5);
    expect(posts.at(-1).body.charge).toBe('ch_6');
    expect((await rows(t, 'refundControls'))[0].resumedBy).toBeTruthy();
  });

  it('releases a confirmed failure and rechecks an inquiry that escalates to a formal dispute', async () => {
    const { event, send, posts, response, notices, disputes } = await fixture();
    response.fail = true;
    disputes[0].status = 'warning_needs_response';
    await send(event(0, false));
    expect((await notices()).usage.used).toBe(0);
    response.fail = false;
    disputes[0].status = 'needs_response';
    await send(event(0, false, 'updated'));
    expect(posts.map(p => p.path)).toEqual(['/v1/refunds','/v1/disputes/dp_0/close']);
  });

  it('only the inquiry reserves when Radar arrives at the same time', async () => {
    const { t, event, send, posts, disputes, notices } = await fixture();
    disputes[0].status = 'warning_needs_response';
    await send(event(0), event(0, false));
    expect(posts).toHaveLength(1);
    const [reservation] = await rows(t, 'preventiveRefunds');
    expect(reservation.caseId).toBe((await notices()).items.find(i => !i.radar)._id);
    expect((await notices()).items.find(i => i.radar).outcome).toContain('Solo aviso');
    expect(await rows(t, 'preventiveRefunds')).toHaveLength(1);
    expect((await notices()).items.filter(row => !row.manual)).toHaveLength(2);
  });

  it('refunds an inquiry above USD 50 in the original currency even without a USD conversion', async () => {
    const { t, inquiry, send, charges, disputes, posts, notices } = await fixture([8900]);
    charges[0].currency = disputes[0].currency = 'eur';
    const [tx] = await rows(t, 'transactions');
    await t.run(async ctx => {
      await ctx.db.patch(tx.orderId, { currency: 'EUR', base: undefined });
      await ctx.db.patch(tx._id, { currency: 'EUR' });
    });
    await send(inquiry(0));
    expect(posts).toMatchObject([{ body: { charge: 'ch_0', amount: '8900' } }]);
    expect((await notices()).usage.completed).toBe(1);
  });

  it('rechecks that the inquiry still needs a response before sending money', async () => {
    const { inquiry, send, posts, response, notices } = await fixture();
    response.withdraw = true;
    await send(inquiry(0));
    expect(posts).toEqual([]);
    expect((await notices()).usage.used).toBe(0);
  });

  it('holds a pending refund through the charge webhook and a concurrent dispute, then releases a cancellation', async () => {
    const { t, event, inquiry, send, charges, disputes, posts, response, notices } = await fixture();
    response.pending = true;
    await sendWebhook(t, inquiry(0));
    // Run the reservation and POST, without running the delayed reconciliation.
    for (let i=0; i<4; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
    expect((await rows(t, 'preventiveRefunds'))[0].state).toBe('pending');
    await sendWebhook(t, { ...stripeEvent('charge.refunded', { ...charges[0], refunded: true }), livemode: false });
    expect((await rows(t, 'transactions'))[0].status).toBe('paid');
    disputes[0].status = 'needs_response';
    await send(event(0, false, 'updated'));
    expect(posts).toHaveLength(1);
    expect((await notices()).usage.used).toBe(0);
    expect((await rows(t, 'transactions'))[0].status).toBe('paid');
    expect((await notices()).items.some(item => item.manual && item.status === 'needs_response')).toBe(true);
  });

  it('retains both sets of links when only the principal charge is refunded', async () => {
    const { t, event, inquiry, send, charges, notices, posts } = await fixture([4000,3900]);
    const parentOrderId = charges[0].metadata.orderId;
    await t.run(async ctx => ctx.db.patch(charges[1].metadata.orderId, { parentOrderId }));
    await send(inquiry(0));
    const [main, extra] = await rows(t, 'transactions');
    expect(main.status).toBe('refunded');
    expect(extra.status).toBe('paid');
    expect(paymentAmounts({}, extra).usd).toBe(3900);
    for (const tx of [main,extra]) {
      const receipt = await t.query(api.storefront.getDelivery, { sessionId: tx.stripeCheckoutSessionId });
      expect(receipt.deliveries).toHaveLength(4);
      expect(receipt.postPurchaseOffer).toBeNull();
    }
    await send(event(1, false));
    expect(posts).toHaveLength(2);
    expect((await notices()).items.find(item => !item.radar).parentOrderId).toBe(parentOrderId);
  });

  it('reverses partial loss on a win, retaining cumulative refunds and using the original local price', async () => {
    const { t, event, send, charges, disputes, posts } = await fixture();
    const d = disputes[0], ch = charges[0];
    d.currency = ch.currency = 'eur';
    d.amount = 1000;
    ch.amount_refunded = 300;
    const [tx] = await rows(t, 'transactions');
    await t.run(async ctx => {
      await ctx.db.patch(tx.orderId, { currency: 'EUR', base: { amount: 4500, currency: 'USD', rate: 0.6 } });
      await ctx.db.patch(tx._id, { currency: 'EUR' });
    });
    const revenue = async () => paymentAmounts((await rows(t, 'orders'))[0], (await rows(t, 'transactions'))[0]).usd;
    await send(event(0, false));
    await send(event(0, false, 'closed'));
    expect(await revenue()).toBe(2333);
    d.status = 'won';
    await send(event(0, false, 'updated'));
    expect(await revenue()).toBe(4000);
    expect(posts).toHaveLength(1);
  });
});
