import { DAY_MS } from '../../shared/analytics.js';
import { internal } from '../_generated/api';
import type { Doc, Id, MutationCtx } from './functions';
import { emailitEnabled, VERIFICATION_TIMEOUT_MS, type VerificationResult } from './emailit';
import { resumeCartDelivery, skipCartEmail } from './cart_delivery';

type Enrollment = NonNullable<Doc<'orders'>['recoveryVerification']>;
type Check = Id<'emailVerifications'>;
const CACHE_MS = 30 * DAY_MS;
const RESERVATION_MS = VERIFICATION_TIMEOUT_MS + 15_000;

function rejection(state: Enrollment['state']) {
  if (state === 'emailit_invalid' || state === 'emailit_disabled') return state;
}

// Only this sequence can be stopped. Never read the current cache to reconstruct history.
export function cartVerificationBlock(order: Doc<'orders'>) {
  const check = order.recoveryVerification;
  if (check && check.emailKey === order.buyerEmailKey) return rejection(check.state);
}

function decide(ctx: MutationCtx, orderId: Id<'orders'>, emailKey: string, state: Enrollment['state']) {
  return ctx.db.patch(orderId, { recoveryVerification: { emailKey, state } });
}

export type MailboxRequest = { verificationId: Check; email: string };
type Decision = MailboxRequest | 'wait' | ReturnType<typeof rejection>;

// Called inside prepare, after eligibility and any Stripe check. The indexed read and
// insert are one transaction, including the alarm that resumes an interrupted action.
export async function checkCartAddress(ctx: MutationCtx, initial: Doc<'orders'>, row: Doc<'recoveryEmails'>): Promise<Decision> {
  const check = initial.recoveryVerification;
  if (!check || check.emailKey !== row.emailKey) return;
  if (check.state !== 'ready' && check.state !== 'waiting') return rejection(check.state);
  const key = check.emailKey;
  const now = Date.now();
  if (!emailitEnabled() && check.state === 'ready') {
    await decide(ctx, initial._id, key, 'unavailable');
    return;
  }
  const existing = await ctx.db.query('emailVerifications').withIndex('by_email', q => q.eq('emailKey', key)).unique();
  if (existing && !existing.verdict) {
    if (!existing.waiting.includes(row._id)) {
      await ctx.db.patch(existing._id, { waiting: [...existing.waiting, row._id] });
      await decide(ctx, initial._id, key, 'waiting');
    }
    // A delayed alarm must not extend the wait or cause a second paid request.
    if (existing.expiresAt <= now) await finishCartCheck(ctx, existing._id);
    return 'wait';
  }
  if (existing?.verdict && existing.expiresAt > now) {
    await decide(ctx, initial._id, key, existing.verdict);
    return rejection(existing.verdict);
  }
  if (existing) await ctx.db.delete(existing._id);
  const quota = await ctx.db.query('emailVerificationQuota').unique();
  if (quota && quota.resumeAt > now) {
    await decide(ctx, initial._id, key, 'no_credit');
    return;
  }
  const id = await ctx.db.insert('emailVerifications', {
    emailKey: key, waiting: [row._id], expiresAt: now + RESERVATION_MS,
  });
  await decide(ctx, initial._id, key, 'waiting');
  await ctx.scheduler.runAfter(RESERVATION_MS, internal.recovery.finishVerification, { verificationId: id });
  return { verificationId: id, email: row.to };
}

async function pauseUntilRenewal(ctx: MutationCtx, startedAt: number) {
  const date = new Date(startedAt);
  const resumeAt = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  if (resumeAt <= Date.now()) return;
  const quota = await ctx.db.query('emailVerificationQuota').unique();
  if (quota) await ctx.db.patch(quota._id, { resumeAt });
  else await ctx.db.insert('emailVerificationQuota', { resumeAt });
}

// A result and its alarm race on the same document. Only the winner can resume
// the waiting jobs. A later verification of this address always gets a new ID.
export async function finishCartCheck(ctx: MutationCtx, id: Check, result?: VerificationResult) {
  const check = await ctx.db.get(id);
  if (!check) return;
  const now = Date.now();
  if (check.verdict) {
    if (check.expiresAt <= now) await ctx.db.delete(id);
    return;
  }
  if (!result && now < check.expiresAt) return;
  const state = now >= check.expiresAt || !result || !emailitEnabled() ? 'unavailable' : result;
  if (state === 'no_credit') await pauseUntilRenewal(ctx, check._creationTime);
  if (state === 'confirmed' || state === 'emailit_invalid' || state === 'emailit_disabled') {
    await ctx.db.patch(id, { verdict: state, waiting: [], expiresAt: now + CACHE_MS });
    await ctx.scheduler.runAfter(CACHE_MS, internal.recovery.finishVerification, { verificationId: id });
  } else {
    await ctx.db.delete(id);
  }
  for (const recoveryId of check.waiting) {
    const row = await ctx.db.get(recoveryId);
    if (!row?.sequence) continue;
    const initial = await ctx.db.get(row.sequence.orderId);
    if (initial?.recoveryVerification?.state === 'waiting' && initial.recoveryVerification.emailKey === check.emailKey) {
      await decide(ctx, initial._id, check.emailKey, state);
    }
    if (row.delivery.status !== 'pending') continue;
    // Persist a rejection with the verdict. No action is needed to omit an email.
    const error = rejection(state);
    if (error && row.emailKey === check.emailKey && initial?.buyerEmailKey === check.emailKey) {
      await skipCartEmail(ctx, row, error);
    } else if ((row.dueAt ?? 0) <= now) {
      // Rescheduled payment help already has a job at its new due time.
      await resumeCartDelivery(ctx, recoveryId);
    }
  }
}
