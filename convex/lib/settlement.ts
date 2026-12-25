import type { Doc, MutationCtx } from './functions';

// Only touch financial fields. In particular a reversal must never run fulfillment again.
export async function settle(ctx: MutationCtx, tx: Doc<'transactions'>, refund: number, loss = tx.disputeLoss ?? 0) {
  if (!['paid', 'refunded', 'lost', 'needs_review'].includes(tx.status)) return;
  const amount = tx.charged?.amount ?? tx.amount;
  const refundedAmount = Math.min(amount, Math.max(refund, tx.refundedAmount ?? 0, tx.status === 'refunded' ? amount : 0));
  const status = refundedAmount >= amount ? 'refunded' : tx.status === 'needs_review' ? 'needs_review'
    : refundedAmount + loss >= amount ? 'lost' : 'paid';
  await ctx.db.patch(tx._id, {
    status, refundedAmount, disputeLoss: Math.min(loss, amount),
    ...(tx.status === 'paid' && !tx.accessGrantedAt ? { accessGrantedAt: tx.paidAt ?? tx._creationTime } : {}),
  });
  if (tx.status !== status) await ctx.db.patch(tx.orderId, { status });
}
