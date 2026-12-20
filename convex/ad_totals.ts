import { v } from 'convex/values';
import { mutation, query, type MutationCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { fail } from './lib/validation';

// Meta Ads totals since each store started: spend, impressions and link clicks, copied by an
// admin from Ads Manager. Landing page views are not typed: the panel uses the store's own
// landing and quiz page views. campaign '' is the whole store; any other value
// is the key groupSources(rows, 'campaign') gives that campaign (JSON of its ID or name).
const MAX_CAMPAIGN_KEY = 400;
const nullableNumber = v.union(v.null(), v.number());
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
const expense = v.union(v.null(), v.object({ amount: v.number(), currency: v.literal('USD') }));
const marketSpend = v.object({ storeId: v.id('stores'), spend: expense, expectedUpdatedAt: nullableNumber });
const totals = v.object({
  ...marketSpend.fields, campaign: v.string(), spend: v.optional(expense),
  impressions: nullableNumber, clicks: nullableNumber,
});

async function writeTotal(ctx: MutationCtx, input: typeof totals.type | typeof marketSpend.type) {
  const { storeId, spend, expectedUpdatedAt } = input;
  const campaign = 'campaign' in input ? input.campaign : '';
  const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if (spend && !valid(spend.amount)) fail('Ingresá un gasto válido.');
  const row = await ctx.db.query('adTotals').withIndex('by_store_campaign',
    q => q.eq('storeId', storeId).eq('campaign', campaign)).unique();
  if ((row?.updatedAt ?? null) !== expectedUpdatedAt) {
    fail('Los datos guardados cambiaron mientras los editabas. Descartá los cambios y actualizá los datos antes de volver a cargarlos.');
  }
  // The offer form only edits spend. Keep the counters from the checked row.
  const counts = 'campaign' in input ? input : row;
  const values = {
    spend: spend === undefined ? row?.spend : spend ?? undefined,
    impressions: counts?.impressions ?? undefined,
    clicks: counts?.clicks ?? undefined,
  };
  for (const field of COUNT_FIELDS) {
    const value = values[field];
    if (value !== undefined && !valid(value)) fail('Usá números enteros, sin signos ni separadores.');
  }
  if (Object.values(values).every(value => value === undefined)) {
    if (row) await ctx.db.delete(row._id);
    return null;
  }
  const updatedAt = Math.max(Date.now(), (expectedUpdatedAt ?? 0) + 1);
  if (row) await ctx.db.patch(row._id, { ...values, updatedAt });
  else await ctx.db.insert('adTotals', { storeId, campaign, ...values, updatedAt });
  return updatedAt;
}

export const save = mutation({
  args: totals,
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(args.storeId))) fail('El mercado ya no existe.');
    if (args.campaign.length > MAX_CAMPAIGN_KEY) fail('La campaña no es válida.');
    return writeTotal(ctx, args);
  },
});

// One transaction per offer. A stale or invalid market rolls back the whole batch.
export const saveOfferSpend = mutation({
  args: { offerId: v.id('offers'), changes: v.array(marketSpend) },
  handler: async (ctx, { offerId, changes }) => {
    await requireAdmin(ctx);
    if (new Set(changes.map(change => change.storeId)).size !== changes.length) fail('Hay mercados repetidos.');
    for (const change of changes) {
      const store = await ctx.db.get(change.storeId);
      if (store?.offerId !== offerId) fail('El mercado no pertenece a la oferta.');
      await writeTotal(ctx, change);
    }
  },
});
