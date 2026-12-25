import type { Doc, QueryCtx } from './functions';
import { RETURNED_STATUSES } from './buyer_orders';
import { storeProductCover, storeProductDeliverables } from '../../shared/product-copy.js';

export type Delivery = { productName: string; title: string; url: string; kind?: 'file' | 'link'; coverUrl?: string; role?: Doc<'orders'>['items'][number]['role'] };
type Deliverable = { title: string; url: string; kind?: 'file' | 'link' };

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
// and the product cover, which the celebration shows and the main card keeps.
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
