import { v } from 'convex/values';
import { mutation, type MutationCtx } from './lib/functions';
import { openPostPurchase } from './lib/post_purchase';
import { purchaseContent } from './lib/purchase';
import { fail } from './lib/validation';
import { popupOptions } from '../shared/purchase-copy.js';

// What the buyer's page (/post-purchase) writes on their purchase. No account: the Stripe session
// id of the return address is the only key, as in storefront.getDelivery.
const paidTransaction = async (ctx: MutationCtx, sessionId: string) => {
  if (!sessionId.startsWith('cs_')) return null;
  const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
  return transaction?.status === 'paid' ? transaction : null;
};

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
      if (!popupOptions(await purchaseContent(ctx, sale)).postDownsell) fail('Esta oferta ya no está disponible.');
      await ctx.db.patch(order._id, { postSpunAt: Date.now() });
    }
    return { percent };
  },
});

// Whether this browser is the one that reports the sale to Meta: the first that asks, once per
// payment. The browser's own mark (src/lib/pixel.js) does not reach the buyer's other devices.
export const claimPurchaseEvent = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<boolean> => {
    const transaction = await paidTransaction(ctx, sessionId);
    if (!transaction || transaction.pixelClaimedAt !== undefined) return false;
    await ctx.db.patch(transaction._id, { pixelClaimedAt: Date.now() });
    return true;
  },
});
