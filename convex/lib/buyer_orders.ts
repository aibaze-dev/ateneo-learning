import type { Doc, Id, QueryCtx } from './functions';

// The orders of one buyer (by normalized email, see buyer_email.ts) in an offer, whichever of
// its stores sold them, in the given payment states. An offer is one thing to buy: someone who
// bought it in one market already has it in the others.
export async function buyerOrders(ctx: QueryCtx, offerId: Id<'offers'>, emailKey: string, statuses: Doc<'orders'>['status'][]) {
  const found = await Promise.all(statuses.map(status => ctx.db.query('orders')
    .withIndex('by_offer_status_email', q => q.eq('offerId', offerId).eq('status', status).eq('buyerEmailKey', emailKey)).collect()));
  return found.flat();
}

// A confirmed charge that was given back in full: by refunds or by a lost dispute.
export const RETURNED_STATUSES: readonly Doc<'orders'>['status'][] = ['refunded', 'lost'];
// Every state of a confirmed charge that matched its order. A returned one keeps what it
// delivered only with the marker `hasDelivery` checks (lib/deliveries.ts).
export const CONFIRMED_STATUSES: readonly Doc<'orders'>['status'][] = ['paid', ...RETURNED_STATUSES];

// Someone already bought once Stripe charged them: the order is paid, held for review, or was
// paid and then refunded. A pending, expired or failed order is not a purchase.
export const BOUGHT_STATUSES = ['paid', 'needs_review', 'refunded', 'lost'] as const satisfies readonly Doc<'orders'>['status'][];
export const hasBought = (orders: Pick<Doc<'orders'>, 'status'>[]) =>
  orders.some(order => (BOUGHT_STATUSES as readonly string[]).includes(order.status));
