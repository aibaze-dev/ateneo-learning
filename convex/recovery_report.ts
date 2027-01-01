import { paymentActivity } from './lib/payment_activity';
import { ConvexError, v } from 'convex/values';
import { query, type Doc, type QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { emailFlow } from './schema';
import { openPostPurchase, postOfferAttempts, unlockedStage } from './lib/post_purchase';
import { buildPostPurchaseView } from './lib/sale_view';
import { postPurchaseStage } from '../shared/post-purchase.js';
import { emailTimeline } from './lib/email_timeline';
import { promotionsPaused } from './lib/opt_outs';
import { resendSettings } from './lib/resend';
import { emailKey } from './lib/buyer_email';
import { CONFIRMED_STATUSES } from './lib/buyer_orders';
import { deliveryState } from '../shared/recovery.js';
import { recoveredAmounts } from '../shared/recovery-report.js';

const scope = { storeId: v.id('stores'), flow: emailFlow };
type Commercial = Doc<'recoveryEmails'> | Doc<'postPurchaseEmails'>;
type Flow = Doc<'emailClicks'>['flow'];
function sequenceId(row: Commercial) {
  return 'step' in row ? row.orderId : row.sequence?.orderId;
}

async function paymentFact(ctx: QueryCtx, payment: Doc<'transactions'>, flow: Flow) {
  const order = await ctx.db.get(payment.orderId);
  // A purchase from the app belongs to neither flow: it is no payment of the post-purchase offer.
  if (!order || order.fromApp || order.storeId !== payment.storeId || Boolean(order.parentOrderId) !== (flow === 'post')) return null;
  const fact = { type: 'payment', id: payment._id, at: payment.paidAt };
  if (payment.livemode === false) return { ...fact, test: true };
  if (payment.status === 'needs_review' || payment.reviewReason) return { ...fact, review: true };
  if (!payment.livemode || !CONFIRMED_STATUSES.includes(payment.status)) return null;
  const parent = order.parentOrderId ? await ctx.db.get(order.parentOrderId) : order;
  const key = order.buyerEmailKey || parent?.buyerEmailKey;
  const paid = { ...fact, key, name: parent?.buyer?.name, purchaseId: order._id, ...recoveredAmounts(order, payment) };
  const credit = payment.emailCredit;
  if (credit?.flow !== flow) return paid;
  const source = await ctx.db.get(credit.emailId);
  return {
    ...paid, kind: credit.kind, emailId: credit.emailId, step: credit.step, creditAt: credit.at,
    orderId: source ? sequenceId(source) : parent?._id, sentAt: source?.sentAt ?? null,
  };
}

// A single indexed scan per request. Never make the number of visible rows a
// limit on the report. The caller fixes both boundaries before the first page.
export const page = query({
  args: {
    ...scope, from: v.number(), through: v.number(), cursor: v.union(v.string(), v.null()),
    series: v.union(v.literal('sequence'), v.literal('checkout'), v.literal('email'), v.literal('click'), v.literal('payment')),
  },
  handler: async (ctx, { storeId, flow, from, through, series, cursor }) => {
    await requireAdmin(ctx);
    if (!Number.isFinite(from) || !Number.isFinite(through) || from < 0 || through < from) throw new ConvexError('Período inválido.');
    const cart = flow === 'cart';
    const opts = { cursor, numItems: series === 'sequence' ? 40 : 100 };
    const settings = { configured: Boolean(resendSettings()), paused: promotionsPaused(flow) };
    if (series === 'checkout') {
      const result = await ctx.db.query('orders').withIndex('by_store_checkout',
        q => q.eq('storeId', storeId).gte('checkoutStartedAt', from).lte('checkoutStartedAt', through)).paginate(opts);
      return { ...result, ...settings, page: result.page.filter(row => !row.parentOrderId).map(row => ({
        type: 'checkout', key: row.buyerEmailKey, abandoned: row.status === 'expired' || row.status === 'failed',
      })) };
    }
    if (series === 'sequence') {
      const result = await (cart
        ? ctx.db.query('orders').withIndex('by_store_recovery', q => q.eq('storeId', storeId).gte('recoveryStartedAt', from).lte('recoveryStartedAt', through))
        : ctx.db.query('orders').withIndex('by_store_post', q => q.eq('storeId', storeId).gte('postEmailsStartedAt', from).lte('postEmailsStartedAt', through))
      ).paginate(opts);
      const page = await Promise.all(result.page.map(async order => {
        const timeline = await emailTimeline(ctx, order, flow);
        return {
          type: 'sequence', key: order.buyerEmailKey, name: order.buyer?.name, orderId: order._id,
          at: cart ? order.recoveryStartedAt : order.postEmailsStartedAt,
          viewed: Boolean(order.postViewedAt), spun: Boolean(order.postSpunAt), paymentStarted: Boolean(order.postPaymentStartedAt),
          states: timeline.emails.map(email => ({
            step: email.step, dueAt: email.dueAt,
            ...(email.status === 'skipped' ? { reason: email.error } : {}),
            state: deliveryState(email, timeline.bought, Date.now()).id,
          })),
        };
      }));
      return { ...result, ...settings, page };
    }
    if (series === 'email') {
      // On legacy messages delivery.updatedAt is the only record of acceptance.
      const result = await ctx.db.query(cart ? 'recoveryEmails' : 'postPurchaseEmails').withIndex('by_store_updated',
        q => q.eq('storeId', storeId).gte('delivery.updatedAt', from).lte('delivery.updatedAt', through)).paginate(opts);
      const page = result.page.flatMap(row => {
        const step = 'step' in row ? row.step : row.sequence?.step;
        if (!step) return [];
        const sent = row.delivery.status === 'sent';
        return [{
          type: sent ? 'send' : 'status', key: row.emailKey ?? emailKey(row.to), emailId: row._id, step,
          orderId: sequenceId(row), at: row.sentAt ?? row.delivery.updatedAt,
          error: deliveryState({ ...row.delivery, dueAt: row.dueAt }, false, Date.now()).id === 'error',
        }];
      });
      return { ...result, ...settings, page };
    }
    if (series === 'click') {
      const result = await ctx.db.query('emailClicks').withIndex('by_store_clicked',
        q => q.eq('storeId', storeId).eq('flow', flow).gte('clickedAt', from).lte('clickedAt', through)).paginate(opts);
      const page = await Promise.all(result.page.map(async click => {
        const source = await ctx.db.get(click.emailId);
        return {
          type: 'click', key: click.emailKey, step: click.step, at: click.clickedAt,
          emailId: click.emailId, destination: click.destination, orderId: source && sequenceId(source),
        };
      }));
      return { ...result, ...settings, page };
    }
    const result = await ctx.db.query('transactions').withIndex('by_store_paid',
      q => q.eq('storeId', storeId).gte('paidAt', from).lte('paidAt', through)).paginate(opts);
    const payments = await Promise.all(result.page.map(payment => paymentFact(ctx, payment, flow)));
    return { ...result, ...settings, page: payments.filter(payment => payment !== null) };
  },
});

// Only load one sequence when expanded. Never spread a raw email, order or
// transaction to the panel (return tokens, payment sessions and quiz data).
export const detail = query({
  args: { ...scope, orderId: v.id('orders') },
  handler: async (ctx, { storeId, flow, orderId }) => {
    await requireAdmin(ctx);
    const order = await ctx.db.get(orderId);
    if (!order || order.storeId !== storeId || order.parentOrderId) return null;
    const startedAt = flow === 'cart' ? order.recoveryStartedAt : order.postEmailsStartedAt;
    if (startedAt === undefined) return null;
    const sale = flow === 'post' ? await openPostPurchase(ctx, order) : null;
    const view = sale && await buildPostPurchaseView(ctx, sale);
    const stage = sale && unlockedStage(order, sale.postPurchase);
    const attempts = flow === 'post' ? postOfferAttempts(await ctx.db.query('orders')
      .withIndex('by_parent', q => q.eq('parentOrderId', orderId)).order('desc').collect()) : [];
    const transaction = flow === 'cart' ? await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', orderId)).first() : null;
    return {
      activity: transaction ? paymentActivity(transaction) : undefined,
      postOffer: view && stage ? { name: view.name, currency: view.currency, stage, price: postPurchaseStage(view, stage).price } : null,
      postAttemptStatus: attempts[0]?.status,
      orderId, startedAt, email: order.buyer?.email, name: order.buyer?.name, status: order.status,
      currency: order.currency, total: order.total, items: order.items.map(({ name, role, price }) => ({ name, role, price })),
      attribution: order.attribution, postViewedAt: order.postViewedAt, postSpunAt: order.postSpunAt,
      postPaymentStartedAt: order.postPaymentStartedAt, postFinalAt: order.postFinalAt,
      ...await emailTimeline(ctx, order, flow),
    };
  },
});
