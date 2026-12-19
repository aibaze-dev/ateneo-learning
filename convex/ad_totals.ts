import { v } from 'convex/values';
import { mutation, query } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { fail } from './lib/validation';

// Meta Ads totals since each store started: spend, impressions and link clicks, copied by an
// admin from Ads Manager. Landing page views are not typed: the panel uses the store's own
// landing and quiz page views. campaign '' is the whole store; any other value
// is the key groupSources(rows, 'campaign') gives that campaign (JSON of its ID or name).
const MAX_CAMPAIGN_KEY = 400;
const count = v.union(v.null(), v.number());
const COUNT_FIELDS = ['impressions', 'clicks'] as const;

export const list = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query('adTotals').withIndex('by_store_campaign', q => q.eq('storeId', storeId)).collect();
    return rows.map(({ campaign, spend, impressions, clicks, updatedAt }) => ({ campaign, spend, impressions, clicks, updatedAt }));
  },
});

// Omit spend to preserve a historical expense, null clears it. A row left with nothing
// is removed. expectedUpdatedAt is the updatedAt the form started from (null: no row), so a
// total saved meanwhile in another session is never overwritten without being seen.
export const save = mutation({
  args: {
    storeId: v.id('stores'), campaign: v.string(),
    spend: v.optional(v.union(v.null(), v.object({ amount: v.number(), currency: v.literal('USD') }))),
    impressions: count, clicks: count,
    expectedUpdatedAt: v.union(v.null(), v.number()),
  },
  handler: async (ctx, { storeId, campaign, spend, expectedUpdatedAt, ...counts }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(storeId))) fail('El mercado ya no existe.');
    if (campaign.length > MAX_CAMPAIGN_KEY) fail('La campaña no es válida.');
    const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;
    if (spend && !valid(spend.amount)) fail('Ingresá un gasto válido.');
    for (const field of COUNT_FIELDS) if (counts[field] !== null && !valid(counts[field]!)) fail('Usá números enteros, sin signos ni separadores.');
    const row = await ctx.db.query('adTotals').withIndex('by_store_campaign', q => q.eq('storeId', storeId).eq('campaign', campaign)).unique();
    if ((row?.updatedAt ?? null) !== expectedUpdatedAt) {
      fail('Los datos guardados cambiaron mientras los editabas. Descartá los cambios para ver los últimos datos y volvé a cargarlos.');
    }
    const expense = spend === undefined ? row?.spend : spend;
    const values = {
      ...(expense ? { spend: expense } : {}),
      ...Object.fromEntries(COUNT_FIELDS.filter(field => counts[field] !== null).map(field => [field, counts[field]])),
    };
    const updatedAt = Math.max(Date.now(), (expectedUpdatedAt ?? 0) + 1);
    if (!Object.keys(values).length) {
      if (row) await ctx.db.delete(row._id);
      return null;
    }
    if (row) await ctx.db.replace(row._id, { storeId, campaign, ...values, updatedAt });
    else await ctx.db.insert('adTotals', { storeId, campaign, ...values, updatedAt });
    return updatedAt;
  },
});
