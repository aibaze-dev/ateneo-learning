import type { Doc, Id, QueryCtx } from './functions';

// The orders of one buyer (by normalized email, see buyer_email.ts) in an offer, whichever of
// its stores sold them, in the given payment states. An offer is one thing to buy: someone who
// bought it in one market already has it in the others.
export async function buyerOrders(ctx: QueryCtx, offerId: Id<'offers'>, emailKey: string, statuses: Doc<'orders'>['status'][]) {
  const found = await Promise.all(statuses.map(status => ctx.db.query('orders')
    .withIndex('by_offer_status_email', q => q.eq('offerId', offerId).eq('status', status).eq('buyerEmailKey', emailKey)).collect()));
  return found.flat();
}
