import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, mutation, type Doc, type MutationCtx } from './lib/functions';
import { metaBrowser, metaContext } from './schema';
import { activeCapiPixels, metaToken, purchaseEventId } from './lib/meta';
import { metaCookie, pixelAmount, pixelIds } from '../shared/pixels.js';

// Stripe can open before the pixel sets its cookies. Only enrich an active checkout
// whose server context was captured at creation. Never accept destinations or IPs here.
export const updateBrowser = mutation({
  args: { sessionId: v.string(), meta: metaBrowser },
  handler: async (ctx, { sessionId, meta }) => {
    const fbp = metaCookie(meta.fbp), fbc = metaCookie(meta.fbc);
    if (!sessionId.startsWith('cs_') || (!fbp && !fbc)) return;
    const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    if (tx?.status !== 'pending' || !tx.metaContext) return;
    const order = await ctx.db.get(tx.orderId);
    const offer = order && await ctx.db.get(order.offerId);
    if (!activeCapiPixels(pixelIds(offer?.tracking), tx).length) return;
    const browser = { ...tx.metaContext.browser };
    if ((!fbp || browser.fbp) && (!fbc || browser.fbc)) return;
    if (fbp && !browser.fbp) browser.fbp = fbp;
    if (fbc && !browser.fbc) browser.fbc = fbc;
    await ctx.db.patch(tx._id, { metaContext: { ...tx.metaContext, browser } });
  },
});

// The verified payment transition queues one independent job per connected pixel.
// No browser callback, email opening or second webhook can start another delivery.
export async function queueMetaPurchase(ctx: MutationCtx, transaction: Doc<'transactions'>, order: Doc<'orders'>) {
  const context = transaction.metaContext;
  if (!context || (!context.ip && !context.browser.fbp && !context.browser.fbc)) return;
  const offer = await ctx.db.get(order.offerId);
  for (const pixelId of activeCapiPixels(pixelIds(offer?.tracking), transaction)) {
    await ctx.scheduler.runAfter(0, internal.meta.sendPurchase, {
      transactionId: transaction._id, pixelId, context, attempt: 0,
    });
  }
}

const destination = { transactionId: v.id('transactions'), pixelId: v.string() };

export const purchase = internalQuery({
  args: destination,
  handler: async (ctx, { transactionId, pixelId }) => {
    const tx = await ctx.db.get(transactionId);
    if (tx?.status !== 'paid' || !tx.paidAt || tx.metaSentTo?.includes(pixelId)) return null;
    const order = await ctx.db.get(tx.orderId);
    const offer = order && await ctx.db.get(order.offerId);
    if (!order || !activeCapiPixels(pixelIds(offer?.tracking), tx).includes(pixelId)) return null;
    return {
      event_name: 'Purchase', event_id: await purchaseEventId(tx._id),
      event_time: Math.floor(tx.paidAt / 1000), action_source: 'website',
      custom_data: pixelAmount(order.total, order.currency, Boolean(order.parentOrderId)),
    };
  },
});

export const markSent = internalMutation({
  args: destination,
  handler: async (ctx, { transactionId, pixelId }) => {
    const tx = await ctx.db.get(transactionId);
    if (tx && !tx.metaSentTo?.includes(pixelId)) {
      await ctx.db.patch(transactionId, { metaSentTo: [...(tx.metaSentTo ?? []), pixelId] });
    }
  },
});

const delays = [60_000, 5 * 60_000, 30 * 60_000];
export const sendPurchase = internalAction({
  args: { ...destination, context: metaContext, attempt: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const { transactionId, pixelId, context, attempt } = args;
    const token = metaToken(pixelId);
    if (!token) return;
    const key = { transactionId, pixelId };
    const event = await ctx.runQuery(internal.meta.purchase, key);
    if (!event) return;
    const body = {
      data: [{
        ...event, event_source_url: context.url,
        user_data: { client_user_agent: context.userAgent, client_ip_address: context.ip, ...context.browser },
      }],
      test_event_code: process.env.META_CAPI_TEST_CODE || undefined,
    };
    let retry = true;
    let status = 0;
    try {
      const response = await fetch(`https://graph.facebook.com/v25.0/${pixelId}/events`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      status = response.status;
      const result = await response.json().catch(() => null);
      if (response.ok && result?.events_received === 1) {
        await ctx.runMutation(internal.meta.markSent, key);
        return;
      }
      retry = status === 429 || status >= 500 || result?.error?.is_transient === true;
    } catch { /* Never log credentials, payloads or customer data. */ }
    if (retry && attempt < delays.length) {
      await ctx.scheduler.runAfter(delays[attempt], internal.meta.sendPurchase, { ...args, attempt: attempt + 1 });
    } else {
      console.error('Meta Purchase delivery failed', { pixelId, status });
    }
  },
});
