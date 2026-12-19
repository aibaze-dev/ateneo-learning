import { v } from 'convex/values';
import { mutation, query } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { dropLiveHtml, forStore, marketRows, offerRows, panelLanding } from './lib/landing_records';
import { landingKind as kind } from './schema';

// The quiz and the custom landing of a store, as the panel lists them. Each one is edited and
// published from its own module (quizzes.ts, custom_landings.ts).

export const getForStore = query({
  args: { storeId: v.id('stores'), kind },
  handler: async (ctx, { storeId, kind }) => {
    await requireAdmin(ctx);
    return await forStore(ctx, storeId, kind);
  },
});

// The rows a store shows: the quiz and the custom landing of its language.
export const list = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    if (!store) return [];
    const rows = marketRows(await offerRows(ctx, store.offerId), store.language);
    return Promise.all(rows.map(row => panelLanding(ctx, row, storeId)));
  },
});

// Takes it off the store's address and keeps its draft. A custom landing's live HTML goes with
// it unless it is also the draft; the quiz's publication stays for the sessions that point to it.
// Only this store's market changes.
export const unpublish = mutation({
  args: { storeId: v.id('stores'), kind },
  handler: async (ctx, { storeId, kind }) => {
    await requireAdmin(ctx);
    const row = await forStore(ctx, storeId, kind);
    if (!row) return;
    if (kind === 'custom') {
      await dropLiveHtml(ctx, row);
      await ctx.db.patch(row._id, { customPublicationId: undefined, publishedAt: undefined });
    } else await ctx.db.patch(row._id, { publicationId: undefined, publishedAt: undefined });
  },
});
