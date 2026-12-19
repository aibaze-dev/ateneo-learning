import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, query, type Doc, type QueryCtx } from './lib/functions';
import { readChargeableCurrencies } from './lib/stripe';
import { BASE_CURRENCY } from '../shared/currencies.js';
import { localCurrency, localOrder } from '../shared/local-prices.js';
import { COUNTRY_CURRENCIES, RATES_MAX_AGE_MS } from '../shared/country-currency.js';

// The exchange rates a visitor elsewhere is shown and charged the store's prices at, in their
// own currency (shared/local-prices.js). The rates come from Frankfurter (frankfurter.dev: free,
// no key, middle rates of central banks) and the currencies that can be charged from Stripe,
// both once a day (crons.ts).
const SOURCE = 'https://api.frankfurter.dev/v2/rates';

// What Frankfurter answered, as `{ date, rates }`: one rate per currency, the ones that are not
// a positive number of a three-letter code left out. Null when nothing in it can be used.
export function readRates(rows: unknown, base: string) {
  if (!Array.isArray(rows)) return null;
  const rates: Record<string, number> = {};
  let date = '';
  for (const row of rows) {
    const { base: from, quote, rate, date: day } = (row ?? {}) as Record<string, unknown>;
    if (from !== base || typeof quote !== 'string' || !/^[A-Z]{3}$/.test(quote) || quote === base) continue;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) continue;
    rates[quote] = rate;
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && day > date) date = day;
  }
  return date && Object.keys(rates).length ? { date, rates } : null;
}

// The rates as the pages and the checkout price with them: only the currencies of a country that
// Stripe charges in, with when they were read. Null without rates of the store's currency, once
// they are too old to charge with, or while there is no currency to charge in: nobody then waits
// to learn where a visitor is.
export function usableRates(row: Doc<'fxRates'> | null, now = Date.now()) {
  if (!row || row.base !== BASE_CURRENCY || now - row.fetchedAt > RATES_MAX_AGE_MS) return null;
  const chargeable = new Set(row.chargeable ?? []);
  const rates = Object.fromEntries(COUNTRY_CURRENCIES.filter(code => chargeable.has(code) && row.rates[code] > 0).map(code => [code, row.rates[code]]));
  return Object.keys(rates).length ? { base: row.base, date: row.date, fetchedAt: row.fetchedAt, rates } : null;
}

// What the checkout charges with, read in the same mutation that opens the order.
export async function currentRates(ctx: QueryCtx) {
  return usableRates(await ctx.db.query('fxRates').first());
}

// Checkout and post-purchase emails share the same conversion, rounding and fallback.
export async function chargeFor<T extends { price: number }>(ctx: QueryCtx, listed: { items: T[]; total: number }, currency?: string) {
  const local = localCurrency(currency, await currentRates(ctx));
  const converted = local && localOrder(listed.items, local);
  return local && converted
    ? { currency: local.currency, ...converted, base: { amount: listed.total, currency: BASE_CURRENCY, rate: local.rate } }
    : { currency: BASE_CURRENCY, items: listed.items, total: listed.total };
}

// `chargeable` left out keeps the list of the last day Stripe answered.
export const save = internalMutation({
  args: { base: v.string(), date: v.string(), rates: v.record(v.string(), v.number()), chargeable: v.optional(v.array(v.string())) },
  handler: async (ctx, { chargeable, ...data }) => {
    const [previous, ...extra] = await ctx.db.query('fxRates').collect();
    for (const row of extra) await ctx.db.delete(row._id);
    const kept = chargeable ?? previous?.chargeable;
    const value = { ...data, fetchedAt: Date.now(), ...(kept ? { chargeable: kept } : {}) };
    if (previous) await ctx.db.replace(previous._id, value);
    else await ctx.db.insert('fxRates', value);
  },
});

// Every currency Frankfurter has, in one request. A failure throws, so the cron logs it, and the
// rates of the last good day stay. Stripe is asked which currencies it charges in; if it does not
// answer, the list of the last day it did stays.
export const refresh = internalAction({
  args: {},
  handler: async (ctx): Promise<{ date: string; currencies: number; chargeable: number | null }> => {
    const response = await fetch(`${SOURCE}?base=${BASE_CURRENCY}`);
    if (!response.ok) throw new Error(`Frankfurter answered ${response.status}`);
    const read = readRates(await response.json().catch(() => null), BASE_CURRENCY);
    if (!read) throw new Error('Frankfurter sent no usable rates');
    const key = process.env.STRIPE_SECRET_KEY;
    const chargeable = key ? await readChargeableCurrencies(key).catch(error => { console.error('Stripe did not say which currencies it charges in', error instanceof Error ? error.message : error); return undefined; }) : undefined;
    await ctx.runMutation(internal.fx.save, { base: BASE_CURRENCY, ...read, ...(chargeable ? { chargeable } : {}) });
    return { date: read.date, currencies: Object.keys(read.rates).length, chargeable: chargeable?.length ?? null };
  },
});

// Public: the day's rates of the currencies visitors elsewhere pay in, or null without them.
// `fetchedAt` goes along: this answer is cached while the row does not change, so the page that
// reads it checks their age again (shared/local-prices.js).
export const rates = query({
  args: {},
  handler: async ctx => currentRates(ctx),
});
