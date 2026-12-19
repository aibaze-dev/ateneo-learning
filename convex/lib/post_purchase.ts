import type { Doc, QueryCtx } from './functions';
import { BOUGHT_STATUSES, buyerOrders, hasBought } from './buyer_orders';
import { liveSale, resolveSale, type Sale } from './sale';

// How far a buyer got in the post-purchase offer. It is kept on their first purchase, not in the
// browser: the emails bring them back from another device, at the price they had.
export type PostPurchaseStage = 'offer' | 'downsell' | 'final';
type Unlocked = Pick<Doc<'orders'>, 'postSpunAt' | 'postFinalAt'>;

// The wheel unlocks the discount, and the 48-hour step the last one. The last one opens both.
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

// A second receipt for the same offer must not resell an add-on already bought.
// This check never grants access to another receipt or its deliveries.
export async function tookPostPurchase(ctx: QueryCtx, order: Doc<'orders'>, children: Doc<'orders'>[], productId?: Sale['postPurchase']['productId']) {
  if (hasBought(children)) return true;
  if (!order.buyerEmailKey) return false;
  const bought = await buyerOrders(ctx, order.offerId, order.buyerEmailKey, [...BOUGHT_STATUSES]);
  const additional = bought.filter(other => other.parentOrderId);
  if (!additional.length) return false;
  // The timeline has no catalog loaded. Resolve it only when another receipt
  // has a paid add-on, since the seller could have replaced the product.
  if (!productId) {
    const store = await ctx.db.get(order.storeId);
    if (!store) return false;
    productId = (await resolveSale(ctx, store))?.postPurchase.productId;
  }
  return Boolean(productId) && additional.some(other => other.items.some(item => item.productId === productId));
}

export async function postAvailability(ctx: QueryCtx, order: Doc<'orders'>, children: Doc<'orders'>[]) {
  if (order.parentOrderId || order.status !== 'paid') return { reason: 'refunded' } as const;
  const sale = await liveSale(ctx, await ctx.db.get(order.storeId));
  if (!sale) return { reason: 'store_inactive' } as const;
  if (await tookPostPurchase(ctx, order, children, sale.postPurchase.productId)) return { reason: 'status_changed' } as const;
  if (!sale.postPurchase.enabled || !sale.postPurchase.productId) return { reason: 'offer_inactive' } as const;
  return { sale };
}

// The store as it sells today, when this paid first purchase can still take the offer.
export async function openPostPurchase(ctx: QueryCtx, order: Doc<'orders'> | null): Promise<Sale | null> {
  if (!order || order.parentOrderId || order.status !== 'paid') return null;
  const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect();
  return (await postAvailability(ctx, order, children)).sale ?? null;
}
