import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalQuery, type Id, type MutationCtx } from './lib/functions';
import { money } from './emails';
import { findLanguage } from '../shared/languages.js';
import { formatStripeAmount } from '../shared/currencies.js';

// Sale alert for the team's Discord channel. Optional: without DISCORD_SALE_BOT_URL nothing is sent.
// Called inside the webhook mutation, so it is queued once and only if the payment commits.
export async function queueSaleAlert(ctx: MutationCtx, transactionId: Id<'transactions'>) {
  if (!process.env.DISCORD_SALE_BOT_URL) return;
  await ctx.scheduler.runAfter(0, internal.discord.notifySale, { transactionId });
}

// What the Discord and Pushover alerts say about a sale: the offer, the market it was sold in
// (the store's language), the amount charged in the store's currency and, when Stripe converted
// the price for the buyer, what they paid in their own.
export type Sale = { status: string; offerName: string; language: string; currency: string; total: number; presentment?: { amount: number; currency: string } };

// Read from the order's own copy, so a store edited or removed later does not change the alert.
export const sale = internalQuery({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }): Promise<Sale | null> => {
    const transaction = await ctx.db.get(transactionId);
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (!transaction || !order) return null;
    return {
      status: transaction.status,
      offerName: (await ctx.db.get(order.offerId))?.name ?? '',
      language: order.storeLanguage ?? (await ctx.db.get(order.storeId))?.language ?? '',
      currency: order.currency,
      total: order.total,
      ...(transaction.presentment ? { presentment: transaction.presentment } : {}),
    };
  },
});

// The market as the panel names it. Its currency is not repeated here: the amount carries its code.
function marketLabel(code: string) {
  const language = findLanguage(code);
  return language ? `${language.flag} ${language.name}` : code.toUpperCase();
}

// "Oferta · 🇪🇸 Español · USD 19.00 (pagó MXN 350.00)": offer, market, and the price with its
// currency code, followed by what the buyer paid when it was in another currency. A sale whose
// offer no longer exists starts at the market.
export function saleLabel(sale: Omit<Sale, 'status'>, separator: string) {
  const paid = sale.presentment ? ` (pagó ${formatStripeAmount(sale.presentment.amount, sale.presentment.currency, { code: true })})` : '';
  return [sale.offerName.trim(), marketLabel(sale.language), money(sale.total, sale.currency) + paid].filter(Boolean).join(separator);
}

// Only the offer, the market and the amounts: no product or buyer text reaches the channel.
export function saleMessage(sale: Omit<Sale, 'status'>) {
  return { content: `🔥 NUEVA VENTA 🔥 - ${saleLabel(sale, ' - ')}`, allowed_mentions: { parse: [] as string[] } };
}

// Best effort: a failed alert is logged and never affects the payment or the delivery email.
export const notifySale = internalAction({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }) => {
    const url = process.env.DISCORD_SALE_BOT_URL;
    const paid: Sale | null = await ctx.runQuery(internal.discord.sale, { transactionId });
    if (!url || paid?.status !== 'paid') return;
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(saleMessage(paid)) });
      if (!response.ok) console.error('Discord sale alert failed', response.status);
    } catch {
      console.error('Discord sale alert failed', 'network');
    }
  },
});
