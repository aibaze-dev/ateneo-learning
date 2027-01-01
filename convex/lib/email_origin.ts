import type { Doc, QueryCtx } from './functions';
import { ATTRIBUTION_WINDOW_MS } from '../../shared/email-calendar.js';

export type EmailCredit = NonNullable<Doc<'transactions'>['emailCredit']>;

// Only commercial visits validated against a sent email by email_returns.click
// reach this index. Neither the ad nor the URL of a checkout is evidence of a click.
// A purchase from the offer's app was brought by the app: no email is credited for it.
export async function emailOrigin(ctx: QueryCtx, order: Doc<'orders'>, paidAt: number): Promise<EmailCredit | undefined> {
  const { storeId, buyerEmailKey, parentOrderId } = order;
  if (!buyerEmailKey || order.fromApp) return;
  const flow = parentOrderId ? 'post' : 'cart';
  const since = paidAt - ATTRIBUTION_WINDOW_MS;
  const click = await ctx.db.query('emailClicks').withIndex('by_recipient_clicked', q =>
    q.eq('storeId', storeId).eq('flow', flow).eq('emailKey', buyerEmailKey).eq('parentOrderId', parentOrderId)
      .gte('clickedAt', since).lte('clickedAt', paidAt)).order('desc').first();
  if (click) return { kind: 'attributed', flow, emailId: click.emailId, step: click.step, at: click.clickedAt };

  // The latest accepted send helps explain the sale only when there was no click.
  // A post-purchase email can assist only a child of its own paid order.
  if (parentOrderId) {
    const email = await ctx.db.query('postPurchaseEmails').withIndex('by_order_sent', q =>
      q.eq('orderId', parentOrderId).gte('sentAt', since).lte('sentAt', paidAt))
      .order('desc').filter(q => q.and(
        q.eq(q.field('storeId'), storeId),
        q.eq(q.field('emailKey'), buyerEmailKey),
        q.eq(q.field('delivery.status'), 'sent'),
      )).first();
    if (email?.sentAt !== undefined) return { kind: 'assisted', flow, emailId: email._id, step: email.step, at: email.sentAt };
  } else {
    const email = await ctx.db.query('recoveryEmails').withIndex('by_store_email_sent', q =>
      q.eq('storeId', storeId).eq('emailKey', buyerEmailKey).gte('sentAt', since).lte('sentAt', paidAt))
      .order('desc').filter(q => q.and(
        q.eq(q.field('delivery.status'), 'sent'),
        q.neq(q.field('sequence'), undefined),
      )).first();
    if (email?.sequence && email.sentAt !== undefined) return { kind: 'assisted', flow, emailId: email._id, step: email.sequence.step, at: email.sentAt };
  }
}
