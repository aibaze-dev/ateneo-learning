import { internalQuery, query } from './lib/functions';
import { v } from 'convex/values';
import { requireAdmin } from './lib/permissions';
import { liveDeliveries } from './lib/deliveries';
import { emailKey } from './lib/buyer_email';
import { marketName, offerName } from './lib/sale';
import { buyerOrders } from './lib/buyer_orders';

// Whether the offer has a paid order whose buyer email matches (ignoring case and spaces), in
// any of its stores. With `productId`, only an order that includes that product counts: an app
// sold as an extra or after the purchase asks for itself. Only a yes/no leaves: no order, product
// or buyer data. Called by the HTTP route, which authenticates the caller; an unknown or
// malformed id is simply "no".
export const hasPaidOrder = internalQuery({
  args: { offerId: v.string(), email: v.string(), productId: v.optional(v.string()) },
  handler: async (ctx, { offerId, email, productId }): Promise<boolean> => {
    const id = ctx.db.normalizeId('offers', offerId);
    const key = emailKey(email);
    if (!id || !key) return false;
    const orders = await buyerOrders(ctx, id, key, ['paid']);
    if (productId === undefined) return orders.length > 0;
    const product = ctx.db.normalizeId('products', productId);
    return Boolean(product) && orders.some(order => order.items.some(item => item.productId === product));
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
        amount: transaction.amount,
        currency: transaction.currency,
        isPostPurchase: Boolean(order.parentOrderId),
        buyer: order.buyer ?? null,
        items: order.items.map(item => ({ name: item.name, role: item.role })),
      };
    }));
    return sales.filter(sale => sale !== null);
  },
});

// "Cobros y entregas" in the panel: the latest orders with their charge and links.
export const list = query({
  args: { storeId: v.optional(v.id('stores')) },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const orders = await (storeId
      ? ctx.db.query('orders').withIndex('by_store', q => q.eq('storeId', storeId))
      : ctx.db.query('orders')).order('desc').take(100);
    return await Promise.all(orders.map(async order => {
      const store = await ctx.db.get(order.storeId);
      const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
      return {
        _id: order._id,
        storeId: order.storeId,
        createdAt: order._creationTime,
        storeName: await offerName(ctx, store),
        isPostPurchase: Boolean(order.parentOrderId),
        downsell: Boolean(order.downsell),
        finalDownsell: Boolean(order.finalDownsell),
        buyer: order.buyer ?? null,
        attribution: order.attribution ?? null,
        status: order.status,
        currency: order.currency,
        total: order.total,
        items: order.items.map(item => ({ name: item.name, role: item.role, price: item.price })),
        paidAt: transaction?.paidAt ?? null,
        stripePaymentIntentId: transaction?.stripePaymentIntentId ?? '',
        deliveries: await liveDeliveries(ctx, order, transaction?.deliveries ?? []),
        charged: transaction?.charged ?? null,
        presentment: transaction?.presentment ?? null,
        reviewReason: transaction?.reviewReason ?? null,
        email: transaction?.email ? { status: transaction.email.status, error: transaction.email.error ?? '' } : null,
      };
    }));
  },
});
