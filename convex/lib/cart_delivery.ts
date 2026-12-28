import { internal } from '../_generated/api';
import { MAX_ATTEMPTS, RETRY_BASE_MS } from './email_delivery';
import type { Doc, Id, MutationCtx } from './functions';

export async function skipCartEmail(ctx: MutationCtx, row: Doc<'recoveryEmails'>, error: string) {
  await ctx.db.patch(row._id, {
    delivery: { ...row.delivery, status: 'skipped', updatedAt: Date.now(), error },
    continuationJob: undefined,
  });
  return null;
}

// The action can disappear after verification commits. Track the exact job so a
// slow Stripe, Claude or Resend request never starts a second delivery.
export async function resumeCartDelivery(ctx: MutationCtx, recoveryId: Id<'recoveryEmails'>, run = 1) {
  const jobId = await ctx.scheduler.runAfter(0, internal.recovery.deliver, { recoveryId });
  await ctx.db.patch(recoveryId, { continuationJob: jobId });
  await ctx.scheduler.runAfter(RETRY_BASE_MS, internal.recovery.checkContinuation, { recoveryId, jobId, run });
}

export async function checkCartContinuation(ctx: MutationCtx, args: {
  recoveryId: Id<'recoveryEmails'>; jobId: NonNullable<Doc<'recoveryEmails'>['continuationJob']>; run: number;
}) {
  const row = await ctx.db.get(args.recoveryId);
  if (row?.delivery.status !== 'pending' || row.continuationJob !== args.jobId) return;
  const job = await ctx.db.system.get(args.jobId);
  if (job?.state.kind === 'pending' || job?.state.kind === 'inProgress') {
    await ctx.scheduler.runAfter(RETRY_BASE_MS, internal.recovery.checkContinuation, args);
    return;
  }
  // A normal record, omission or reschedule clears the job ID. Reuse the same
  // delivery and Resend key if the action ended without recording its outcome.
  if (args.run < MAX_ATTEMPTS) return resumeCartDelivery(ctx, row._id, args.run + 1);
  await ctx.db.patch(row._id, {
    delivery: { ...row.delivery, status: 'failed', error: 'delivery_interrupted', updatedAt: Date.now() },
    continuationJob: undefined,
  });
}
