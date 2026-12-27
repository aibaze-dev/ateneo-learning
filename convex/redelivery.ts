import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, mutation } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { fail } from './lib/validation';
import { resendSettings, sendEmail } from './lib/resend';
import { nextDelivery } from './lib/email_delivery';
import { deliveryEmail, type EmailContext } from './lib/email_templates';

// The delivery email of a paid order, sent again by hand from "Cobros y entregas".
// It never touches the payment flow (emails.ts): it only reads `emails.context`, keeps its
// state in `transactions.redelivery` instead of `transactions.email`, and uses its own
// idempotency keys. Each request is a new `round`, so the provider sends a new email; the
// automatic retries of one request share its key, so they never send it twice.

const sendResult = v.union(
  v.object({ ok: v.literal(true), id: v.string() }),
  v.object({ ok: v.literal(false), retryable: v.boolean(), error: v.string() }),
);

export const request = mutation({
  args: { orderId: v.id('orders') },
  handler: async (ctx, { orderId }) => {
    await requireAdmin(ctx);
    const order = await ctx.db.get(orderId);
    const transaction = order && await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', orderId)).first();
    if (!order || !transaction || transaction.status !== 'paid') fail('Solo se puede reenviar el email de un pedido pagado.');
    if (!order.buyer?.email) fail('Este pedido no tiene el email del comprador.');
    if (transaction.email?.status === 'pending') fail('El email de entrega todavía se está enviando. Probá de nuevo en unos minutos.');
    // A second click while one is on its way.
    if (transaction.redelivery?.status === 'pending') return null;
    if (!resendSettings()) fail('El envío de emails no está configurado (RESEND_API_KEY y EMAIL_FROM).');
    const round = (transaction.redelivery?.round ?? 0) + 1;
    await ctx.db.patch(transaction._id, { redelivery: { status: 'pending', attempts: 0, updatedAt: Date.now(), round } });
    await ctx.scheduler.runAfter(0, internal.redelivery.deliver, { transactionId: transaction._id, round });
    return null;
  },
});

export const deliver = internalAction({
  args: { transactionId: v.id('transactions'), round: v.number() },
  handler: async (ctx, { transactionId, round }): Promise<null> => {
    const skip = (skipped: string): Promise<null> => ctx.runMutation(internal.redelivery.record, { transactionId, round, skipped });
    const settings = resendSettings();
    if (!settings) return await skip('not_configured');
    // The same data and links as the first email, read as they are now.
    const data: EmailContext | null = await ctx.runQuery(internal.emails.context, { transactionId });
    // A refund that arrived after the request cancels it.
    if (data?.status !== 'paid') return await skip('status_changed');
    const message = deliveryEmail(data);
    if (message.to.length === 0) return await skip('no_recipient');

    const result = await sendEmail(settings.apiKey, { ...message, from: settings.from, replyTo: settings.replyTo }, `redelivery-${transactionId}-${round}`);
    if (result.ok === false) console.error('Redelivery email failed', result.error);
    return await ctx.runMutation(internal.redelivery.record, { transactionId, round, result });
  },
});

// What happened to one try of a round. A result for a round that is no longer the pending one
// is ignored.
export const record = internalMutation({
  args: { transactionId: v.id('transactions'), round: v.number(), skipped: v.optional(v.string()), result: v.optional(sendResult) },
  handler: async (ctx, { transactionId, round, skipped, result }) => {
    const state = (await ctx.db.get(transactionId))?.redelivery;
    if (state?.status !== 'pending' || state.round !== round) return null;
    const attempts = state.attempts + 1;
    const { retryInMs, ...next } = result ? nextDelivery(result, attempts) : { status: 'skipped' as const, error: skipped, retryInMs: undefined };
    await ctx.db.patch(transactionId, { redelivery: { status: next.status, attempts, updatedAt: Date.now(), round, ...(next.error ? { error: next.error } : {}) } });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.redelivery.deliver, { transactionId, round });
    return null;
  },
});
