import type { Doc, QueryCtx } from './functions';
import { BOUGHT_STATUSES, buyerOrders, hasBought } from './buyer_orders';
import { liveSale, resolveSale, type Sale } from './sale';
import { buildPostPurchaseOrder, loadProducts, type PostPurchaseStage } from './pricing';
import { chargeFor } from '../fx';
import { timingSafeEqual } from './stripe';

// How far a buyer got in the post-purchase offer. It is kept on their first purchase, not in the
// browser: the emails bring them back from another device, at the price they had.
export type { PostPurchaseStage } from './pricing';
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

// The orders placed after a purchase that are attempts at its post-purchase offer: all but the
// ones bought from the offer's app. Code that means "the offer's attempts" asks here; code that
// means "everything bought afterwards" reads the children as they are.
export function postOfferAttempts(children: Doc<'orders'>[]) {
  return children.filter(child => !child.fromApp);
}

// A second receipt for the same offer must not resell an add-on already bought.
// This check never grants access to another receipt or its deliveries.
export async function tookPostPurchase(ctx: QueryCtx, order: Doc<'orders'>, children: Doc<'orders'>[], productId?: Sale['postPurchase']['productId']) {
  if (hasBought(postOfferAttempts(children))) return true;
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
export async function openPostPurchase(ctx: QueryCtx, order: Doc<'orders'> | null, existingChildren?: Doc<'orders'>[]): Promise<Sale | null> {
  if (!order || order.parentOrderId || order.status !== 'paid') return null;
  const children = existingChildren ?? await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect();
  return (await postAvailability(ctx, order, children)).sale ?? null;
}

// Every path quotes the same product at the best unlocked stage, converted
// with the same rates. Only the quick path has extra eligibility restrictions.
export async function currentPostPurchase(ctx: QueryCtx, parent: Doc<'orders'> | null, children?: Doc<'orders'>[]) {
  if (!parent) return null;
  const store = await openPostPurchase(ctx, parent, children);
  const productId = store?.postPurchase.productId;
  if (!store || !productId) return null;
  const stage = unlockedStage(parent, store.postPurchase);
  const listed = buildPostPurchaseOrder(store, await loadProducts(ctx, [productId]), stage);
  const charge = await chargeFor(ctx, listed, parent.currency);
  const quote = { productId, stage, currency: charge.currency, total: charge.total };
  return { store, listed, charge, quote };
}

export function postOrderStage(order: Pick<Doc<'orders'>, 'downsell' | 'finalDownsell'>): PostPurchaseStage {
  return order.finalDownsell ? 'final' : order.downsell ? 'downsell' : 'offer';
}

// A grant must come from private server state for the card verified on the
// first payment. A receipt and a delivery link are never enough to construct it.
type VisitGrant = {
  orderId: Doc<'orders'>['_id'];
  paymentIntentId: string;
  visit: string;
  consentVersion: string;
};

type Quote = { productId: string; stage: PostPurchaseStage; currency: string; total: number };
export const REUSE_WINDOW_MS = 30 * 60_000;

// Read-only, also called immediately before an attempted payment.
// No Checkout Session is created, shared or marked as started when reading a quote.
export async function quickPostPurchaseQuote(
  ctx: QueryCtx, grant: VisitGrant | null, visit: string | null, parentSessionId: string,
  displayed?: Quote, issuedAt?: number,
) {
  if (!grant?.consentVersion || !visit || !grant.visit ||
      !timingSafeEqual(grant.visit, visit)) return null;
  const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', parentSessionId)).first();
  if (!tx || tx.orderId !== grant.orderId || tx.status !== 'paid' ||
      !tx.stripePaymentIntentId || tx.stripePaymentIntentId !== grant.paymentIntentId ||
      !tx.stripePaidEventAt || tx.stripePaidEventAt > Date.now() || tx.refundedAmount || tx.disputeLoss) return null;
  const expiresAt = tx.stripePaidEventAt + REUSE_WINDOW_MS;
  // Only a previously opened child verified by the server can finish later.
  if ((issuedAt ?? Date.now()) >= expiresAt) return null;
  const order = await ctx.db.get(tx.orderId);
  if (!order || order.currency !== tx.currency || order.total !== tx.amount) return null;
  const current = await currentPostPurchase(ctx, order);
  if (!current) return null;
  const { productId, stage, currency, total } = current.quote;
  if (stage === 'final' || currency !== order.currency || total <= 0) return null;
  const quote = current.quote;
  const matches = displayed && displayed.productId === productId && displayed.stage === stage &&
    displayed.currency === currency && displayed.total === total;
  return { quote, expiresAt, state: !displayed ? 'preview' : matches ? 'accepted' : 'changed' } as const;
}
