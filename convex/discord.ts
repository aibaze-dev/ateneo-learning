import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalQuery, type Id, type MutationCtx } from './lib/functions';
import type { EmailCredit } from './lib/email_origin';
import { emailStep } from '../shared/email-calendar.js';
import { formatMoney } from '../shared/currencies.js';
import { findLanguage } from '../shared/languages.js';

// Sale alert for the team's Discord channel. Optional: without DISCORD_SALE_BOT_URL nothing is sent.
// Called inside the webhook mutation, so it is queued once and only if the payment commits.
export async function queueSaleAlert(ctx: MutationCtx, transactionId: Id<'transactions'>) {
  if (!process.env.DISCORD_SALE_BOT_URL) return;
  await ctx.scheduler.runAfter(0, internal.discord.notifySale, { transactionId });
}

// What the Discord and Pushover alerts say about a sale: the offer, the market it was sold in
// (the store's language), what the buyer paid in their currency and, when that is not the
// store's, what the order comes to in the store's. Never expose the email ID or contact.
export type Sale = { status: string; test: boolean; credit?: Pick<EmailCredit, 'flow' | 'kind' | 'step'>; offerName: string; language: string; currency: string; total: number; base?: { amount: number; currency: string } };

// Read from the order's own copy, so a store edited or removed later does not change the alert.
export const sale = internalQuery({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }): Promise<Sale | null> => {
    const transaction = await ctx.db.get(transactionId);
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (!transaction || !order) return null;
    const credit = transaction.emailCredit;
    return {
      status: transaction.status,
      test: transaction.livemode === false,
      ...(credit ? { credit: { flow: credit.flow, kind: credit.kind, step: credit.step } } : {}),
      offerName: (await ctx.db.get(order.offerId))?.name ?? '',
      language: order.storeLanguage ?? (await ctx.db.get(order.storeId))?.language ?? '',
      currency: order.currency,
      total: order.total,
      ...(order.base ? { base: { amount: order.base.amount, currency: order.base.currency } } : {}),
    };
  },
});

// The market as the panel names it. Its currency is not repeated here: the amount carries its code.
function marketLabel(code: string) {
  const language = findLanguage(code);
  return language ? `${language.flag} ${language.name}` : code.toUpperCase();
}

// "Oferta · 🇪🇸 Español · MXN 377.00 (USD 19.00)": offer, market, and what the buyer paid with
// its currency code, followed by the store's own price when they paid in another currency. A
// sale whose offer no longer exists starts at the market.
export function saleLabel(sale: Omit<Sale, 'status'>, separator: string) {
  const listed = sale.base ? ` (${formatMoney(sale.base.amount, sale.base.currency)})` : '';
  return [sale.offerName.trim(), marketLabel(sale.language), formatMoney(sale.total, sale.currency) + listed].filter(Boolean).join(separator);
}

export function saleTitle({ test, credit }: Pick<Sale, 'test' | 'credit'>) {
  if (test) return '🧪 Venta de prueba';
  if (!credit) return '💸 Nueva venta';
  const flow = credit.flow === 'cart' ? 'carrito' : 'post-compra';
  const label = emailStep(credit.flow, credit.step)?.label;
  const kind = credit.kind === 'attributed' ? 'atribuida' : 'asistida';
  return `♻️ Venta ${kind} por email (${flow}${label ? ` · ${label}` : ''})`;
}

// Only the offer, the market, the amounts and whether an email recovered it: no product or buyer
// text reaches the channel.
export function saleMessage(sale: Omit<Sale, 'status'>) {
  const headline = sale.test || sale.credit ? saleTitle(sale) : '🔥 NUEVA VENTA 🔥';
  return { content: `${headline} - ${saleLabel(sale, ' - ')}`, allowed_mentions: { parse: [] as string[] } };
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
