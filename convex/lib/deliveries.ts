import type { Doc, Id, QueryCtx } from './functions';
import { CONFIRMED_STATUSES, RETURNED_STATUSES, buyerOrders } from './buyer_orders';
import { storeProductCover, storeProductDeliverables } from '../../shared/product-copy.js';

export type Delivery = { productName: string; title: string; url: string; kind?: 'file' | 'link'; app?: true; coverUrl?: string; role?: Doc<'orders'>['items'][number]['role'] };
type Deliverable = { title: string; url: string; kind?: 'file' | 'link'; app?: true };

// What the buyer of a product receives in a store language: an app's link, the same in every
// language and named after the product, or the e-book's files in that language.
export function productDeliverables(product: Pick<Doc<'products'>, 'type' | 'name' | 'texts' | 'files' | 'appUrl'>, language: string | undefined): Deliverable[] {
  return storeProductDeliverables(product, language);
}

// Links a buyer receives for an order, read from each product as it is now, so an edited
// file or link reaches past buyers too. Names stay those of the order, and the files are those
// of the language the order was sold in. A product that was deleted or left without deliverables
// keeps the links copied when the order was created.
// Each link carries its item's role, so the thank-you page can group main, bonus and extras,
// and the product cover, which the celebration shows and the main card keeps. The link of an
// app says it is one (`app`); a copied link never does.
export async function liveDeliveries(ctx: QueryCtx, order: Doc<'orders'>, copied: Delivery[]): Promise<Delivery[]> {
  const deliveries: Delivery[] = [];
  for (const item of order.items) {
    const product = await ctx.db.get(item.productId);
    const links = product ? productDeliverables(product, order.storeLanguage) : [];
    if (product && links.length > 0) {
      const coverUrl = storeProductCover(product, order.storeLanguage);
      for (const link of links) {
        deliveries.push({ ...link, productName: item.name, role: item.role, ...(coverUrl ? { coverUrl } : {}) });
      }
    } else {
      deliveries.push(...copied.filter(link => link.productName === item.name).map(link => ({ ...link, role: item.role })));
    }
  }
  return deliveries;
}

// Prior paid orders have no marker until their first financial adjustment.
export function hasDelivery(payment: Doc<'transactions'> | null) {
  return !!payment && (payment.status === 'paid' ||
    (RETURNED_STATUSES.includes(payment.status) && payment.accessGrantedAt !== undefined));
}

// What another order of the same buyer hands over: nothing until its own payment is confirmed.
export async function paidDeliveries(ctx: QueryCtx, order: Doc<'orders'> | null) {
  const transaction = order && await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
  return order && transaction && hasDelivery(transaction) ? await liveDeliveries(ctx, order, transaction.deliveries) : [];
}

// The orders that give a buyer (by normalized email) access to what they include, whichever
// store of the offer sold them. A paid order counts by its status alone; a returned one only
// while its payment keeps the marker, so only those read their transaction.
export async function accessOrders(ctx: QueryCtx, offerId: Id<'offers'>, emailKey: string) {
  const orders = await buyerOrders(ctx, offerId, emailKey, [...CONFIRMED_STATUSES]);
  const granted = await Promise.all(orders.map(async order => order.status === 'paid' ||
    hasDelivery(await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first())));
  return orders.filter((_, i) => granted[i]);
}

// Every product the buyer has access to in the offer, each one once.
export async function ownedProductIds(ctx: QueryCtx, offerId: Id<'offers'>, emailKey: string) {
  const orders = await accessOrders(ctx, offerId, emailKey);
  return [...new Set(orders.flatMap(order => order.items.map(item => item.productId)))];
}

// What a buyer cannot be sold again, product by product: what they have access to, and what a
// charge of theirs held for review includes. The app's pass and the webhook that confirms its
// payment ask the same question here.
export async function takenProducts(ctx: QueryCtx, offerId: Id<'offers'>, emailKey: string) {
  const held = await buyerOrders(ctx, offerId, emailKey, ['needs_review']);
  return {
    owned: new Set(await ownedProductIds(ctx, offerId, emailKey)),
    inReview: new Set(held.flatMap(order => order.items.map(item => item.productId))),
  };
}
