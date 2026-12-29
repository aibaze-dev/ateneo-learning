import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalQuery, type Doc, type Id, type MutationCtx } from './lib/functions';
import type { EmailCredit } from './lib/email_origin';
import { countryCode } from '../shared/country-currency.js';
import { formatCountry, formatPlatform, platformLabels } from '../shared/sale-format.js';
import { platformFields } from '../shared/platform.js';
import { emailStep } from '../shared/email-calendar.js';
import { formatMoney } from '../shared/currencies.js';
import { findLanguage } from '../shared/languages.js';

// Sale alert for the team's Discord channel. Optional: without DISCORD_SALE_BOT_URL nothing is sent.
// Called inside the webhook mutation, so it is queued once and only if the payment commits.
export async function queueSaleAlert(ctx: MutationCtx, transactionId: Id<'transactions'>) {
  if (!process.env.DISCORD_SALE_BOT_URL) return;
  await ctx.scheduler.runAfter(0, internal.discord.notifySale, { transactionId });
}

// Keep contact details and raw browser data out of both notifications.
export type Sale = Pick<Doc<'orders'>, 'country' | 'deviceType' | 'operatingSystem' | 'browser' | 'currency' | 'total'> & {
  status: string;
  test: boolean;
  credit?: Pick<EmailCredit, 'flow' | 'kind' | 'step'>;
  offerName: string;
  language: string;
  base?: { amount: number; currency: string };
};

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
      country: order.country,
      ...platformFields(order),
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

// Regional indicator symbols A–Z form the flag for a two-letter ISO country code.
function countryFlag(code: string) {
  return Array.from(code, letter => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65)).join('');
}

export function saleMessage(sale: Omit<Sale, 'status'>) {
  const headline = sale.test ? saleTitle(sale) : '🔥 NUEVA VENTA 🔥';
  const market = findLanguage(sale.language);
  const offer = [sale.offerName.trim(), market?.flag].filter(Boolean).join(' ');
  const country = countryCode(sale.country);
  const flag = country && countryFlag(country);
  const paid = formatMoney(sale.total, sale.currency);
  const price = sale.base ? formatMoney(sale.base.amount, sale.base.currency) : paid;
  const content = [headline, offer, flag ? `en ${flag} a ${price}` : price].filter(Boolean).join(' - ');

  const fields = [];
  const marketName = marketLabel(sale.language);
  if (marketName) fields.push({ name: 'Mercado', value: marketName, inline: true });
  if (country) fields.push({ name: 'País del comprador', value: `${flag} ${formatCountry(country)}`, inline: true });
  fields.push({ name: 'Cobrado', value: paid, inline: true });
  const device = sale.operatingSystem || sale.browser ? formatPlatform(sale) : sale.deviceType && platformLabels.devices[sale.deviceType];
  if (device) fields.push({ name: 'Dispositivo', value: device, inline: true });
  if (sale.credit && !sale.test) fields.push({ name: 'Recuperación', value: saleTitle(sale), inline: false });

  return { content, embeds: [{ color: sale.test ? 0xf59e0b : 0x22c55e, fields }], allowed_mentions: { parse: [] as string[] } };
}

// Best effort: a failed alert is logged and never affects the payment, the delivery email or a cleanup.
async function send(url: string, message: Record<string, unknown>, kind: string) {
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(message) });
    if (!response.ok) console.error(`Discord ${kind} alert failed`, response.status);
  } catch {
    console.error(`Discord ${kind} alert failed`, 'network');
  }
}

export const notifySale = internalAction({
  args: { transactionId: v.id('transactions') },
  handler: async (ctx, { transactionId }) => {
    const url = process.env.DISCORD_SALE_BOT_URL;
    const paid: Sale | null = await ctx.runQuery(internal.discord.sale, { transactionId });
    if (!url || paid?.status !== 'paid') return;
    await send(url, saleMessage(paid), 'sale');
  },
});

// A saved card that could not be detached after every retry. Optional: without
// DISCORD_ALERT_BOT_URL only the log has it. Carries identifiers alone, never the buyer or the card.
export async function alertCardCleanup(orderId: string, paymentIntentId: string) {
  const url = process.env.DISCORD_ALERT_BOT_URL;
  if (!url) return;
  const content = `⚠️ No se pudo borrar una tarjeta guardada. Desvinculala a mano en Stripe. Pedido ${orderId} · pago ${paymentIntentId}`;
  await send(url, { content, allowed_mentions: { parse: [] as string[] } }, 'card');
}
