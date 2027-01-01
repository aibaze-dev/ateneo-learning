import { offerName, publicStoreName } from './lib/sale';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, type Id, type MutationCtx } from './lib/functions';
import { liveDeliveries } from './lib/deliveries';
import { deliveryEmail, reviewEmail, supportUrl, type EmailContext } from './lib/email_templates';
import { resendSettings, sendEmail } from './lib/resend';
import { nextDelivery } from './lib/email_delivery';
import { emailStatus, resendState } from './schema';
import { resendSuppression } from './lib/opt_outs';
import { purchaseContent } from './lib/purchase';
import { purchasePresentation } from '../shared/checkout-content.js';

// Webhooks can arrive in either order. Compare the latest evidence of a
// block separately from its cause. On ties, removal wins over a complaint,
// then a bounce. A generic block with a reasonAt follows a prior removal.
const reasonPriority = { resend_bounce: 1, resend_complaint: 2, removed: 3, resend_suppressed: 3 };
export const recordSuppression = internalMutation({
  args: { emailKey: v.string(), state: resendState, changedAt: v.number() },
  handler: async (ctx, event) => {
    const previous = await resendSuppression(ctx, event.emailKey);
    const { state, changedAt } = event;
    const generic = state === 'resend_suppressed';
    if (!previous) {
      await ctx.db.insert('resendSuppressions', { ...event, reasonAt: generic ? undefined : changedAt });
      return;
    }
    if (generic) {
      if (changedAt <= previous.changedAt) return;
      await ctx.db.patch(previous._id, { changedAt, state: previous.state === 'removed' ? state : previous.state });
      return;
    }
    if (previous.reasonAt !== undefined && (changedAt < previous.reasonAt ||
        (changedAt === previous.reasonAt && reasonPriority[state] <= reasonPriority[previous.state]))) return;
    await ctx.db.patch(previous._id, {
      state: state === 'removed' && changedAt < previous.changedAt ? 'resend_suppressed' : state,
      reasonAt: changedAt, changedAt: Math.max(previous.changedAt, changedAt),
    });
  },
});

// Queue and sending of the transactional emails that follow a verified Stripe event:
// - paid: the buyer receives their delivery links.
// - needs_review: the admins learn that Stripe charged an amount that differs from the order.
// What each email says and looks like is in lib/email_templates.ts.

// Called inside the webhook mutation, so the email is queued only if the payment state commits.
export async function queueEmail(ctx: MutationCtx, transactionId: Id<'transactions'>) {
  const now = Date.now();
  if (!resendSettings()) {
    await ctx.db.patch(transactionId, { email: { status: 'skipped', attempts: 0, updatedAt: now, error: 'not_configured' } });
    return;
  }
  await ctx.db.patch(transactionId, { email: { status: 'pending', attempts: 0, updatedAt: now } });
  await ctx.scheduler.runAfter(0, internal.emails.send, { transactionId });
}

export const context = internalQuery({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }) => {
    const transaction = await ctx.db.get(transactionId);
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (!transaction || !order) return null;
    const store = await ctx.db.get(order.storeId);
    // The same texts, color and legal links as the thank-you page.
    const content = store ? await purchaseContent(ctx, store) : null;
    return {
      supportUrl: supportUrl(store?.subdomain || ''),
      status: transaction.status,
      email: transaction.email ?? null,
      storeName: transaction.status === 'needs_review'
        ? await offerName(ctx, store)
        : await publicStoreName(ctx, store, content?.footer?.brandName, order.items),
      presentation: purchasePresentation(content, store?.language),
      buyer: order.buyer ?? null,
      currency: order.currency,
      total: order.total,
      items: order.items.map(item => ({ name: item.name, role: item.role, price: item.price })),
      deliveries: await liveDeliveries(ctx, order, transaction.deliveries),
      charged: transaction.charged ?? null,
      reviewReason: transaction.reviewReason ?? 'amount',
      ...(order.fromApp ? { fromApp: true } : {}),
      paymentIntentId: transaction.stripePaymentIntentId ?? '',
    };
  },
});

export const record = internalMutation({
  args: { transactionId: v.id('transactions'), status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()) },
  handler: async (ctx, { transactionId, status, attempts, error, retryInMs }) => {
    await ctx.db.patch(transactionId, { email: { status, attempts, updatedAt: Date.now(), ...(error ? { error } : {}) } });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.emails.send, { transactionId });
  },
});

export const send = internalAction({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }): Promise<void | null> => {
    const data: EmailContext | null = await ctx.runQuery(internal.emails.context, { transactionId });
    if (!data || data.email?.status !== 'pending') return;
    const attempts = data.email.attempts + 1;
    const done = (status: 'skipped', error: string) =>
      ctx.runMutation(internal.emails.record, { transactionId, status, attempts, error });

    const settings = resendSettings();
    if (!settings) return await done('skipped', 'not_configured');
    // A refund that arrived before this ran cancels the delivery email.
    const message = data.status === 'paid' ? deliveryEmail(data) : data.status === 'needs_review' ? reviewEmail(data) : null;
    if (!message) return await done('skipped', 'status_changed');
    if (message.to.length === 0) return await done('skipped', 'no_recipient');

    const result = await sendEmail(settings.apiKey, { ...message, from: settings.from, replyTo: settings.replyTo }, `${data.status}-${transactionId}`);
    if (result.ok === false) console.error('Resend email failed', result.error, attempts);
    return await ctx.runMutation(internal.emails.record, { transactionId, attempts, ...nextDelivery(result, attempts) });
  },
});
