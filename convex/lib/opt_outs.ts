import type { MutationCtx, QueryCtx } from './functions';

// Who asked for no more promotional emails, by normalized address (buyer_email.ts). The emails
// of a purchase (accesses, support answers) do not read it.
export async function optedOut(ctx: QueryCtx, emailKey: string | undefined) {
  return Boolean(emailKey) && (await ctx.db.query('emailOptOuts').withIndex('by_email', q => q.eq('emailKey', emailKey!)).first()) !== null;
}
export async function optOut(ctx: MutationCtx, emailKey: string) {
  if (!(await optedOut(ctx, emailKey))) await ctx.db.insert('emailOptOuts', { emailKey });
}

// Emergency brake for marketing only. Existing jobs consume their scheduled
// slot so re-enabling a flow cannot trigger a backlog of promotional emails.
export function promotionsPaused(flow: 'cart' | 'post') {
  const scope = process.env.PROMOTIONAL_EMAILS_PAUSED?.trim().toLowerCase();
  return scope === 'all' || scope === flow;
}
