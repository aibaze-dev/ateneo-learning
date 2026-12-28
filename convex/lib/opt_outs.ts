import type { MutationCtx, QueryCtx } from './functions';

// Who asked for no more promotional emails, by normalized address (buyer_email.ts). The emails
// of a purchase (accesses, support answers) do not read it.
export async function optedOut(ctx: QueryCtx, emailKey: string | undefined) {
  return Boolean(emailKey) && (await ctx.db.query('emailOptOuts').withIndex('by_email', q => q.eq('emailKey', emailKey!)).first()) !== null;
}
export async function optOut(ctx: MutationCtx, emailKey: string) {
  if (!(await optedOut(ctx, emailKey))) await ctx.db.insert('emailOptOuts', { emailKey });
}

export const resendSuppression = (ctx: QueryCtx, emailKey: string) =>
  ctx.db.query('resendSuppressions').withIndex('by_email', q => q.eq('emailKey', emailKey)).unique();

// A provider block can be lifted independently of the buyer's preference.
// The timeline omits flow: a temporary pause doesn't cancel future steps.
export async function promotionBlock(ctx: QueryCtx, emailKey: string | undefined, flow?: 'cart' | 'post') {
  if (flow && promotionsPaused(flow)) return 'promotions_paused';
  if (!emailKey) return;
  if (await optedOut(ctx, emailKey)) return 'opted_out';
  const block = await resendSuppression(ctx, emailKey);
  return block?.state === 'removed' ? undefined : block?.state;
}

// Emergency brake for marketing only. Existing jobs consume their scheduled
// slot so re-enabling a flow cannot trigger a backlog of promotional emails.
export function promotionsPaused(flow: 'cart' | 'post') {
  const scope = process.env.PROMOTIONAL_EMAILS_PAUSED?.trim().toLowerCase();
  return scope === 'all' || scope === flow;
}
