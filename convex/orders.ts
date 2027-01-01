import { paymentActivity } from './lib/payment_activity';
import { platformFields } from '../shared/platform.js';
import { internalQuery, query, type Doc, type QueryCtx } from './lib/functions';
import { v } from 'convex/values';
import { requireAdmin } from './lib/permissions';
import { accessOrders, liveDeliveries, hasDelivery, ownedProductIds } from './lib/deliveries';
import { emailKey } from './lib/buyer_email';
import { marketName, offerName } from './lib/sale';
import { paymentAmounts } from '../shared/profitability.js';
import { emailTimeline } from './lib/email_timeline';

// The buyer an HTTP lookup names: the offer and the email as orders keep it (ignoring case and
// spaces). Null for an unknown or malformed offer id, which the lookups answer as nothing bought.
export function lookupBuyer(ctx: QueryCtx, offerId: string, email: string) {
  const id = ctx.db.normalizeId('offers', offerId);
  const key = emailKey(email);
  return id && key ? { id, key } : null;
}

// Whether the offer has an order with granted access whose buyer email matches (ignoring case and spaces), in
// any of its stores. With `productId`, only an order that includes that product counts: an app
// sold as an extra or after the purchase asks for itself. Only a yes/no leaves: no order, product
// or buyer data. Called by the HTTP route, which authenticates the caller; an unknown or
// malformed id is simply "no".
export const hasPaidOrder = internalQuery({
  args: { offerId: v.string(), email: v.string(), productId: v.optional(v.string()) },
  handler: async (ctx, { offerId, email, productId }): Promise<boolean> => {
    const buyer = lookupBuyer(ctx, offerId, email);
    if (!buyer) return false;
    if (productId === undefined) return (await accessOrders(ctx, buyer.id, buyer.key)).length > 0;
    const product = ctx.db.normalizeId('products', productId);
    return product !== null && (await ownedProductIds(ctx, buyer.id, buyer.key)).includes(product);
  },
});

// «Últimas ventas» in the global analytics: the latest paid charges of every store,
// newest payment first. The index skips transactions without a payment time.
export const recentSales = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const paid = await ctx.db.query('transactions')
      .withIndex('by_status_paid_at', q => q.eq('status', 'paid').gte('paidAt', 0))
      .order('desc').take(20);
    const sales = await Promise.all(paid.map(async transaction => {
      const order = await ctx.db.get(transaction.orderId);
      if (order?.status !== 'paid') return null;
      const store = await ctx.db.get(order.storeId);
      return {
        _id: order._id,
        storeId: order.storeId,
        storeName: store ? await marketName(ctx, store) : '',
        paidAt: transaction.paidAt ?? 0,
        amount: paymentAmounts(order, transaction).usd,
        currency: 'USD',
        isPostPurchase: Boolean(order.parentOrderId),
        ...(order.fromApp ? { fromApp: true } : {}),
        buyer: order.buyer ?? null,
        ...platformFields(order),
        country: order.country ?? null,
        items: order.items.map(item => ({ name: item.name, role: item.role })),
      };
    }));
    return sales.filter(sale => sale !== null);
  },
});

// Each planned email and what happened to it; `status: null` until its time comes.
async function postEmails(ctx: QueryCtx, order: Doc<'orders'>) {
  if (order.postEmailsStartedAt === undefined) return null;
  return emailTimeline(ctx, order, 'post');
}

// "Cobros y entregas" in the panel: the latest orders with their charge and links.
export const list = query({
  args: { storeId: v.optional(v.id('stores')), orderId: v.optional(v.string()) },
  handler: async (ctx, { storeId, orderId }) => {
    await requireAdmin(ctx);
    const id = orderId && ctx.db.normalizeId('orders', orderId);
    const specific = id && await ctx.db.get(id);
    const orders = orderId ? (specific && specific.storeId === storeId ? [specific] : []) : await (storeId
      ? ctx.db.query('orders').withIndex('by_store', q => q.eq('storeId', storeId))
      : ctx.db.query('orders')).order('desc').take(100);
    return await Promise.all(orders.map(async order => {
      const store = await ctx.db.get(order.storeId);
      const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
      return {
        _id: order._id,
        storeId: order.storeId,
        createdAt: order._creationTime,
        activity: paymentActivity(transaction),
        storeName: await offerName(ctx, store),
        isPostPurchase: Boolean(order.parentOrderId),
        ...(order.fromApp ? { fromApp: true } : {}),
        downsell: Boolean(order.downsell),
        finalDownsell: Boolean(order.finalDownsell),
        buyer: order.buyer ?? null,
        ...platformFields(order),
        country: order.country ?? null,
        attribution: order.attribution ?? null,
        status: order.status,
        disputeLoss: transaction && paymentAmounts(order, transaction).loss,
        refundedAmount: transaction?.refundedAmount,
        currency: order.currency,
        total: order.total,
        items: order.items.map(item => ({ name: item.name, role: item.role, price: item.price })),
        paidAt: transaction?.paidAt ?? null,
        stripePaymentIntentId: transaction?.stripePaymentIntentId ?? '',
        deliveries: await liveDeliveries(ctx, order, transaction?.deliveries ?? []),
        // The key of the buyer's page (/post-purchase), while this order hands over its accesses.
        purchaseSessionId: hasDelivery(transaction) ? transaction?.stripeCheckoutSessionId ?? null : null,
        charged: transaction?.charged ?? null,
        reviewReason: transaction?.reviewReason ?? null,
        // The emails of the post-purchase offer, on the first purchase that started them.
        postEmails: await postEmails(ctx, order),
        email: transaction?.email ? { status: transaction.email.status, error: transaction.email.error ?? '' } : null,
        // The last time the delivery email was sent again by hand (redelivery.ts).
        redelivery: transaction?.redelivery
          ? { status: transaction.redelivery.status, error: transaction.redelivery.error ?? '', at: transaction.redelivery.updatedAt } : null,
      };
    }));
  },
});
