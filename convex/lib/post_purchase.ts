import type { Doc, QueryCtx } from './functions';
import { hasBought } from './buyer_orders';
import { liveSale, type Sale } from './sale';

// How far a buyer got in the post-purchase offer. It is kept on their first purchase, not in the
// browser: the emails bring them back from another device, at the price they had.
export type PostPurchaseStage = 'offer' | 'downsell' | 'final';
type Unlocked = Pick<Doc<'orders'>, 'postSpunAt' | 'postFinalAt'>;

// The wheel unlocks the discount, and the second email the last one. The last one opens both.
export function stageUnlocked(order: Unlocked, stage: PostPurchaseStage) {
  if (stage === 'final') return order.postFinalAt !== undefined;
  if (stage === 'downsell') return order.postSpunAt !== undefined || order.postFinalAt !== undefined;
  return true;
}

// The best price this buyer has today. A discount the store took away since is not offered.
export function unlockedStage(order: Unlocked, postPurchase: Sale['postPurchase']): PostPurchaseStage {
  if (stageUnlocked(order, 'final')) return 'final';
  return postPurchase.downsellPercent && stageUnlocked(order, 'downsell') ? 'downsell' : 'offer';
}

// The store as it sells today, when this paid first purchase can still take the offer.
export async function openPostPurchase(ctx: QueryCtx, order: Doc<'orders'> | null): Promise<Sale | null> {
  if (!order || order.parentOrderId || order.status !== 'paid') return null;
  const sale = await liveSale(ctx, await ctx.db.get(order.storeId));
  if (!sale?.postPurchase.enabled || !sale.postPurchase.productId) return null;
  const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect();
  return hasBought(children) ? null : sale;
}
