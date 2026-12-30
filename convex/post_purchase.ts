import { v } from 'convex/values';
import { mutation, type MutationCtx } from './lib/functions';
import { quickConfirmationPending } from './quick_checkout';
import { openPostPurchase } from './lib/post_purchase';
import { purchaseContent } from './lib/purchase';
import { fail } from './lib/validation';
import { purchasePixels } from './lib/meta';
import { pixelIds } from '../shared/pixels.js';
import { popupOptions } from '../shared/purchase-copy.js';

// What the buyer's page (/post-purchase) writes on their purchase. No account: the Stripe session
// id of the return address is the only key, as in storefront.getDelivery.
const paidTransaction = async (ctx: MutationCtx, sessionId: string) => {
  if (!sessionId.startsWith('cs_')) return null;
  const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
  return transaction?.status === 'paid' ? transaction : null;
};

// The receipt can also be loaded by a preview or in a background tab. Only
// the visible, live offer calls this, and multiple tabs share one timestamp.
export const viewed = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const transaction = await paidTransaction(ctx, sessionId);
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (order && order.postViewedAt === undefined && await openPostPurchase(ctx, order)) {
      await ctx.db.patch(order._id, { postViewedAt: Date.now() });
    }
  },
});

// The buyer spun the wheel: the store's post-purchase discount is theirs from now on. Spinning
// again changes nothing.
export const spin = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<{ percent: number }> => {
    const transaction = await paidTransaction(ctx, sessionId);
    const order = transaction && await ctx.db.get(transaction.orderId);
    const sale = await openPostPurchase(ctx, order);
    const percent = sale?.postPurchase.downsellPercent;
    if (!order || !sale || !percent) fail('Esta oferta ya no está disponible.');
    if (order.postSpunAt === undefined) {
      if (transaction && await quickConfirmationPending(ctx, transaction)) fail('El pago todavía no se confirmó.');
      if (!popupOptions(await purchaseContent(ctx, sale)).postDownsell) fail('Esta oferta ya no está disponible.');
      await ctx.db.patch(order._id, { postSpunAt: Date.now() });
    }
    return { percent };
  },
});

// Two tabs may open the receipt at once. A failed or closed tab must not consume the
// purchase permanently. Only the holder can acknowledge a dispatch, once per pixel.
export const claimPurchaseEvent = mutation({
  args: { sessionId: v.string(), reservationId: v.optional(v.string()) },
  handler: async (ctx, { sessionId, reservationId }): Promise<boolean | string[]> => {
    const tx = await paidTransaction(ctx, sessionId);
    if (!tx || tx.pixelClaimedAt !== undefined || (tx.pixelReservation && tx.pixelReservation.until > Date.now())) return false;
    // Older storefront bundles expect a boolean and do not send acknowledgements.
    if (reservationId === undefined) {
      await ctx.db.patch(tx._id, { pixelClaimedAt: Date.now() });
      return true;
    }
    if (!/^[a-zA-Z0-9-]{16,64}$/.test(reservationId)) return false;
    const order = await ctx.db.get(tx.orderId);
    const offer = order && await ctx.db.get(order.offerId);
    const ids = purchasePixels(pixelIds(offer?.tracking), tx);
    if (!ids.length) return false;
    await ctx.db.patch(tx._id, { pixelReservation: { id: reservationId, until: Date.now() + 60_000, ids } });
    return ids;
  },
});

export const finishPurchaseEvent = mutation({
  args: { sessionId: v.string(), reservationId: v.string(), sent: v.array(v.string()) },
  handler: async (ctx, { sessionId, reservationId, sent }) => {
    const tx = await paidTransaction(ctx, sessionId);
    if (!tx?.pixelReservation || tx.pixelReservation.id !== reservationId) return;
    const ids = tx.pixelReservation.ids;
    const accepted = ids.filter(id => sent.includes(id));
    await ctx.db.patch(tx._id, {
      pixelReservation: undefined,
      pixelSentTo: [...(tx.pixelSentTo ?? []), ...accepted],
      ...(accepted.length === ids.length ? { pixelClaimedAt: Date.now() } : {}),
    });
  },
});
