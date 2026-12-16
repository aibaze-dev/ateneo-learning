import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, mutation, query, type Doc, type MutationCtx, type QueryCtx } from './lib/functions';
import { openPostPurchase, unlockedStage } from './lib/post_purchase';
import { BOUGHT_STATUSES, buyerOrders } from './lib/buyer_orders';
import { isSelling, publicStoreName, type Sale } from './lib/sale';
import { buildPostPurchaseView } from './lib/sale_view';
import { purchaseContent } from './lib/purchase';
import { resendSettings, sendEmail } from './lib/resend';
import { nextDelivery } from './lib/email_delivery';
import { postPurchaseEmail, postPurchaseUrl, unsubscribeUrls, type PostPurchaseOffer } from './lib/email_templates';
import { optOut, optedOut } from './lib/opt_outs';
import { emailStatus, postPurchaseStep } from './schema';
import { popupOptions } from '../shared/purchase-copy.js';
import { purchasePresentation } from '../shared/checkout-content.js';
import { POST_OFFER_EMAIL_DELAYS_MS } from '../shared/post-purchase.js';

// The two emails to whoever paid and did not take the post-purchase offer. The first one reminds
// them of the discount the wheel left them, or invites them to spin it; the second one brings the
// last discount. Both lead to the buyer's page (/post-purchase) of that purchase.

// Someone who took the offer in any purchase of it already has the product.
async function tookOffer(ctx: QueryCtx, order: Doc<'orders'>) {
  return Boolean(order.buyerEmailKey) && (await buyerOrders(ctx, order.offerId, order.buyerEmailKey!, [...BOUGHT_STATUSES])).some(other => other.parentOrderId);
}

// Why an email about this purchase no longer makes sense, if it does not. Asked when its time comes
// and again right before each try.
async function closedReason(ctx: QueryCtx, order: Doc<'orders'>, sale: Sale | null) {
  if (order.status !== 'paid') return 'refunded';
  if (await tookOffer(ctx, order)) return 'status_changed';
  if (!(await isSelling(ctx, await ctx.db.get(order.storeId)))) return 'store_inactive';
  if (!sale || !popupOptions(await purchaseContent(ctx, sale)).postEmails) return 'offer_inactive';
  return undefined;
}

// Called by the Stripe webhook, in the same mutation that marks the first purchase as paid. One
// sequence per person and offer.
export async function schedulePostPurchaseEmails(ctx: MutationCtx, orderId: Doc<'orders'>['_id']) {
  const order = await ctx.db.get(orderId);
  const key = order?.buyerEmailKey;
  const sale = await openPostPurchase(ctx, order);
  if (!order || !key || !sale || !popupOptions(await purchaseContent(ctx, sale)).postEmails) return;
  const earlier = await buyerOrders(ctx, order.offerId, key, [...BOUGHT_STATUSES]);
  if (earlier.some(other => other.postEmailsStartedAt !== undefined) || await tookOffer(ctx, order)) return;
  await ctx.db.patch(orderId, { postEmailsStartedAt: Date.now() });
  for (const [index, delay] of POST_OFFER_EMAIL_DELAYS_MS.entries()) await ctx.scheduler.runAfter(delay, internal.post_purchase_emails.sendStep, { orderId, step: (index + 1) as 1 | 2 });
}

// One of the two emails. Everything is checked again: the buyer may have taken the offer or been
// refunded, and the store may have stopped selling it. The reason is saved for the panel.
export const sendStep = internalMutation({
  args: { orderId: v.id('orders'), step: postPurchaseStep },
  handler: async (ctx, { orderId, step }) => {
    const order = await ctx.db.get(orderId);
    if (!order?.buyerEmailKey) return null;
    if (await ctx.db.query('postPurchaseEmails').withIndex('by_order', q => q.eq('orderId', orderId).eq('step', step)).first()) return null;
    const sale = await openPostPurchase(ctx, order);
    const closed = await closedReason(ctx, order, sale);
    // The last discount is the buyer's even if this email cannot go out: their page shows it.
    if (!closed && sale && step === 2 && popupOptions(await purchaseContent(ctx, sale)).postFinal) await ctx.db.patch(orderId, { postFinalAt: Date.now() });
    const reason = closed ?? (await optedOut(ctx, order.buyerEmailKey) ? 'opted_out' : !resendSettings() ? 'not_configured' : undefined);
    const emailId = await ctx.db.insert('postPurchaseEmails', {
      storeId: order.storeId, orderId, step, to: order.buyer!.email,
      delivery: { status: reason ? 'skipped' : 'pending', attempts: 0, updatedAt: Date.now(), ...(reason ? { error: reason } : {}) },
    });
    if (!reason) await ctx.scheduler.runAfter(0, internal.post_purchase_emails.deliver, { emailId });
    return emailId;
  },
});

// `closed`: why it must not go out after all.
type Context = PostPurchaseOffer & { delivery: { status: string; attempts: number }; closed?: string };

export const context = internalQuery({
  args: { emailId: v.id('postPurchaseEmails') },
  handler: async (ctx, { emailId }): Promise<Context | null> => {
    const row = await ctx.db.get(emailId);
    const order = row && await ctx.db.get(row.orderId);
    const store = order && await ctx.db.get(order.storeId);
    if (!row || !order || !store) return null;
    const content = await purchaseContent(ctx, store);
    const sale = await openPostPurchase(ctx, order);
    const view = sale && await buildPostPurchaseView(ctx, sale, content);
    const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
    const sessionId = transaction?.stripeCheckoutSessionId ?? '';
    const stage = sale ? unlockedStage(order, sale.postPurchase) : 'offer';
    return {
      to: row.to, delivery: row.delivery,
      closed: await closedReason(ctx, order, sale) ?? (await optedOut(ctx, order.buyerEmailKey) ? 'opted_out' : undefined),
      name: order.buyer?.name ?? '', language: store.language,
      storeName: await publicStoreName(ctx, sale ?? store, content.footer?.brandName, order.items),
      presentation: purchasePresentation(content, store.language),
      product: { name: view?.name ?? '', description: view?.description ?? '', coverUrl: view?.coverUrl ?? '' },
      percent: stage === 'final' ? view?.finalPercent ?? 0 : view?.downsellPercent ?? 0,
      kind: stage === 'final' ? 'final' : stage === 'downsell' ? 'won' : view?.downsellPercent && popupOptions(content).postDownsell ? 'spin' : 'offer',
      url: postPurchaseUrl(store.subdomain ?? '', sessionId),
      unsubscribe: unsubscribeUrls(store.subdomain ?? '', emailId),
    };
  },
});

export const record = internalMutation({
  args: { emailId: v.id('postPurchaseEmails'), status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()) },
  handler: async (ctx, { emailId, status, attempts, error, retryInMs }) => {
    await ctx.db.patch(emailId, { delivery: { status, attempts, updatedAt: Date.now(), ...(error ? { error } : {}) } });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.post_purchase_emails.deliver, { emailId });
  },
});

// Same delivery rules as every other email (lib/email_delivery.ts).
export const deliver = internalAction({
  args: { emailId: v.id('postPurchaseEmails') },
  handler: async (ctx, { emailId }) => {
    const data: Context | null = await ctx.runQuery(internal.post_purchase_emails.context, { emailId });
    if (!data || data.delivery.status !== 'pending') return;
    const attempts = data.delivery.attempts + 1;
    const done = (error: string) => ctx.runMutation(internal.post_purchase_emails.record, { emailId, status: 'skipped', attempts, error });
    const settings = resendSettings();
    if (!settings) return await done('not_configured');
    if (data.closed) return await done(data.closed);
    if (!data.url) return await done('not_configured');
    const result = await sendEmail(settings.apiKey, { ...postPurchaseEmail(data), from: settings.from, replyTo: settings.replyTo }, `post-purchase-${emailId}`);
    if (result.ok === false) console.error('Resend post-purchase email failed', result.error, attempts);
    return await ctx.runMutation(internal.post_purchase_emails.record, { emailId, attempts, ...nextDelivery(result, attempts) });
  },
});

// ---------------------------------------------------------------------------------------
// Unsubscribing. The id of the email is the key: only whoever received it has it.

async function emailOf(ctx: QueryCtx, id: string) {
  const emailId = ctx.db.normalizeId('postPurchaseEmails', id);
  const row = emailId && await ctx.db.get(emailId);
  return row ? { row, key: (await ctx.db.get(row.orderId))?.buyerEmailKey } : null;
}

// What /baja shows, in the store's language and color. `stopped`: they already asked.
export const unsubscribePage = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const found = await emailOf(ctx, id);
    const store = found && await ctx.db.get(found.row.storeId);
    if (!found?.key || !store) return null;
    const content = await purchaseContent(ctx, store);
    return { presentation: purchasePresentation(content, store.language), storeName: await publicStoreName(ctx, store, content.footer?.brandName), stopped: await optedOut(ctx, found.key) };
  },
});

async function stop(ctx: MutationCtx, id: string) {
  const found = await emailOf(ctx, id);
  if (!found?.key) return false;
  await optOut(ctx, found.key);
  return true;
}
export const unsubscribe = mutation({ args: { id: v.string() }, handler: async (ctx, { id }): Promise<boolean> => await stop(ctx, id) });
// The mail client's own «unsubscribe» button (List-Unsubscribe-Post), through http.ts.
export const oneClick = internalMutation({ args: { id: v.string() }, handler: async (ctx, { id }): Promise<boolean> => await stop(ctx, id) });
