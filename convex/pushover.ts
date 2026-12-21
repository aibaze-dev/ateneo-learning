import { v } from 'convex/values';
import { internal } from './_generated/api';
import { saleLabel, saleTitle, type Sale } from './discord';
import { internalAction, type Id, type MutationCtx } from './lib/functions';

export async function queuePushoverAlert(ctx: MutationCtx, transactionId: Id<'transactions'>) {
  if (!process.env.PUSHOVER_API_TOKEN || !process.env.PUSHOVER_USER_KEY) return;
  await ctx.scheduler.runAfter(0, internal.pushover.notifySale, { transactionId });
}

// Compact text for push notifications: offer · market · what the buyer paid with its currency code,
// and the store's own price when they paid in another currency.
export const notifySale = internalAction({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }) => {
    const token = process.env.PUSHOVER_API_TOKEN;
    const user = process.env.PUSHOVER_USER_KEY;
    if (!token || !user) return;
    const paid: Sale | null = await ctx.runQuery(internal.discord.sale, { transactionId });
    if (paid?.status !== 'paid') return;

    const body = new URLSearchParams({ token, user, title: saleTitle(paid), message: saleLabel(paid, ' · '), sound: 'cashregister' });
    try {
      const response = await fetch('https://api.pushover.net/1/messages.json', { method: 'POST', body });
      if (!response.ok) console.error('Pushover sale alert failed', response.status);
    } catch {
      console.error('Pushover sale alert failed', 'network');
    }
  },
});
