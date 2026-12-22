import type { Doc, QueryCtx } from './functions';
import { emailKey } from './buyer_email';
import { BOUGHT_STATUSES, buyerOrders } from './buyer_orders';
import { checkoutRecord } from './landing_records';
import { openPostPurchase } from './post_purchase';
import { mainDiscountPrices } from '../../shared/post-purchase.js';
import { DAY_MS } from '../../shared/analytics.js';

type Destination = Doc<'emailClicks'>['destination'];
type Email = Doc<'recoveryEmails'> | Doc<'postPurchaseEmails'>;

// Created once when reserving a send. This lifetime limits access to the abandoned
// selection and contact. Attribution has its own, shorter window starting at each click.
export function newEmailReturn(destination: Destination) {
  return { destination, returnToken: crypto.randomUUID(), expiresAt: Date.now() + 30 * DAY_MS };
}

async function sentOrder(ctx: QueryCtx, email: Email | null) {
  const now = Date.now();
  if (!email || email.delivery.status !== 'sent' || email.sentAt === undefined || email.sentAt > now ||
      !email.expiresAt || email.expiresAt <= now || !email.emailKey || email.emailKey !== emailKey(email.to)) return null;
  const order = await ctx.db.get(email.orderId);
  if (!order || order.parentOrderId || order.storeId !== email.storeId || order.buyerEmailKey !== email.emailKey ||
      emailKey(order.buyer?.email) !== email.emailKey) return null;
  return order;
}

// Opening an older offer link keeps a later upgrade from the same market.
// A popup view or an order reserved before Stripe failed to start is not enough.
async function unlockedFinal(ctx: QueryCtx, order: Doc<'orders'>, key: string, sequenceId: Doc<'orders'>['_id']) {
  const first = sequenceId === order._id ? order : await ctx.db.get(sequenceId);
  const since = first?.offerId === order.offerId && first.buyerEmailKey === key ? first._creationTime : order._creationTime;
  const attempts = await buyerOrders(ctx, order.offerId, key, ['pending', 'expired', 'failed']);
  for (const attempt of attempts) {
    if (attempt.parentOrderId || !attempt.finalDownsell || attempt.storeId !== order.storeId ||
        attempt._creationTime < since) continue;
    const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', attempt._id)).first();
    if (transaction?.stripeCheckoutSessionId) return true;
  }
  return false;
}

// The server also uses this check immediately before creating a new checkout. Only
// `view` crosses the public boundary, never a previous session, quiz or purchase.
export async function resolveCartReturn(ctx: QueryCtx, subdomain: string, token: string) {
  if (!token || token.length > 128) return null;
  const email = await ctx.db.query('recoveryEmails').withIndex('by_token', q => q.eq('returnToken', token)).first();
  if (!email?.sequence || (email.destination !== 'checkout' && email.destination !== 'offer')) return null;
  const order = await sentOrder(ctx, email);
  const openDecline = order?.status === 'pending' && order.recoveryDecline?.intentId &&
    order.recoveryDecline.emailKey === email.emailKey && email.sequence.orderId === order._id && email.sequence.step === 1;
  if (!order?.buyer || (!openDecline && order.status !== 'expired' && order.status !== 'failed')) return null;
  const sale = (await checkoutRecord(ctx, subdomain))?.store;
  if (!sale || sale._id !== order.storeId || sale.offerId !== order.offerId ||
      !order.items.some(item => item.role === 'main' && item.productId === sale.offer.mainProductId)) return null;
  if ((await buyerOrders(ctx, sale.offerId, email.emailKey, [...BOUGHT_STATUSES])).length) return null;

  const offered = email.destination === 'offer' || Boolean(order.downsell);
  const downsell = offered && Boolean(sale.downsell?.enabled);
  // Compare the selection at its old tier, before applying the email's
  // incentive. An intentional move to a promotional price is not a store edit.
  const originalExtras = order.items.filter(item => item.role === 'upsell');
  const originalBonuses = order.items.filter(item => item.role === 'bonus');
  const { offer } = sale;
  const previousTier = order.downsell && sale.downsell?.enabled
    ? mainDiscountPrices(offer.price, sale.downsell.percent) : null;
  const main = previousTier ? (order.finalDownsell ? previousTier.finalPrice : previousTier.price) : offer.price;
  const selected = offer.upsells.filter(extra => originalExtras.some(item => item.productId === extra.productId));
  const upsellProductIds = downsell ? [] : selected.map(item => item.productId);
  const promotionChanged = email.advertisedPercent !== undefined && email.advertisedPercent !== sale.downsell?.percent;
  const changed = promotionChanged || selected.length !== originalExtras.length || originalBonuses.length !== offer.bonuses.length ||
    originalBonuses.some(item => !offer.bonuses.some(bonus => bonus.productId === item.productId)) ||
    (order.base?.amount ?? order.total) !== main + selected.reduce((sum, item) => sum + item.price, 0);
  const view = {
    destination: downsell ? 'offer' as const : 'checkout' as const, ended: offered && !downsell,
    ...(changed && { changed: true }), buyer: order.buyer, upsellProductIds, downsell, finalDownsell: downsell && await unlockedFinal(ctx, order, email.emailKey, email.sequence.orderId),
  };
  return { email, order, sale, view, step: email.sequence.step };
}

// A post token alone never grants access to a purchase. A matching paid Stripe
// session is required even to count a visit. Delivery stays in storefront.getDelivery.
async function resolvePostReturn(ctx: QueryCtx, subdomain: string, token: string, sessionId?: string) {
  if (!token || token.length > 128 || !sessionId?.startsWith('cs_')) return null;
  const email = await ctx.db.query('postPurchaseEmails').withIndex('by_token', q => q.eq('returnToken', token)).first();
  if (email?.destination !== 'post' || !email.emailKey) return null;
  const order = await sentOrder(ctx, email);
  if (!order) return null;
  const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
  if (transaction?.orderId !== order._id || transaction.status !== 'paid') return null;
  const sale = await openPostPurchase(ctx, order);
  if (!sale || sale.subdomain !== subdomain.toLowerCase() || sale.offerId !== order.offerId) return null;
  return { email, view: { destination: 'post' as const } };
}

type ReturnArgs = { subdomain: string; token: string; flow: Doc<'emailClicks'>['flow']; sessionId?: string };
export async function resolveEmailReturn(ctx: QueryCtx, { subdomain, token, flow, sessionId }: ReturnArgs) {
  if (flow === 'post') {
    const result = await resolvePostReturn(ctx, subdomain, token, sessionId);
    return result && { ...result, step: result.email.step, parentOrderId: result.email.orderId };
  }
  const result = await resolveCartReturn(ctx, subdomain, token);
  return result && { email: result.email, view: result.view, step: result.step };
}
