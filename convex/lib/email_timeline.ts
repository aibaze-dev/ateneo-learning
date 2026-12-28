import { emailSteps, plannedEmails, POST_HELP_STEP } from '../../shared/email-calendar.js';
import { promotionBlock } from './opt_outs';
import { cartVerificationBlock } from './cart_verification';
import { BOUGHT_STATUSES } from './buyer_orders';
import { tookPostPurchase } from './post_purchase';
import type { Doc, QueryCtx } from './functions';

type Flow = Doc<'emailClicks'>['flow'];

// Reuse the same persisted schedule in the sales list and in recovery. Never
// infer a failure from a step that wasn't part of an old sequence.
export async function emailTimeline(ctx: QueryCtx, order: Doc<'orders'>, flow: Flow) {
  const planned = plannedEmails(flow, order);
  const cart = flow === 'cart';
  const rows = cart
    ? await ctx.db.query('recoveryEmails').withIndex('by_sequence', q => q.eq('sequence.orderId', order._id)).collect()
    : await ctx.db.query('postPurchaseEmails').withIndex('by_order', q => q.eq('orderId', order._id)).collect();
  const bought = cart
    ? Boolean(order.buyerEmailKey) && (await Promise.all(BOUGHT_STATUSES.map(status => ctx.db.query('orders').withIndex('by_offer_status_email',
        q => q.eq('offerId', order.offerId).eq('status', status).eq('buyerEmailKey', order.buyerEmailKey)).first()))).some(Boolean)
    : await tookPostPurchase(ctx, order, await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect());
  const stopped = !cart && order.status !== 'paid' ? 'refunded'
    : bought ? undefined : await promotionBlock(ctx, order.buyerEmailKey) ?? (cart ? cartVerificationBlock(order) : undefined);
  const combined = rows.find(row => 'includesHelp' in row && row.includesHelp);
  const emails = emailSteps(flow).map(({ step, label }) => {
    const row = rows.find(item => ('step' in item ? item.step : item.sequence?.step) === step);
    const dueAt = row?.dueAt ?? planned.find(job => job.step === step)?.dueAt ?? null;
    const conditional = !cart && step === POST_HELP_STEP.step;
    const missing = conditional ? (combined ? 'combined' : 'not_triggered') : 'not_planned';
    // A reminder sharing a future commercial slot will use that same send.
    const combining = conditional && !row && planned.some(job => job.step !== step && job.dueAt === dueAt);
    const omitted = !row && dueAt === null ? missing
      : (!row || row.delivery.status === 'pending') && stopped ? stopped
      : combining ? 'combining' : undefined;
    return {
      step, label: cart && step === 1 ? (order.recoveryDecline ? 'Ayuda de pago · 10 min' : '40 min') : label,
      dueAt, emailId: row?._id ?? null,
      status: omitted ? 'skipped' : row?.delivery.status ?? null,
      error: omitted ?? row?.delivery.error ?? '',
      updatedAt: row?.delivery.updatedAt ?? null, sentAt: row?.sentAt ?? null,
      personalized: Boolean(row?.copy && row.copy !== 'fixed'),
      includesHelp: Boolean(row && 'includesHelp' in row && row.includesHelp),
    };
  });
  return { bought, emails };
}
