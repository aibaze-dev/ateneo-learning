import { queueProducts } from './lib/product_texts';
import { homeOf, offerRows, removeMarketRows } from './lib/landing_records';
import { setAddress } from './lib/address';
import { cleanPrices, isOriginalMarket, openStore, priceChanges } from './lib/markets';
import { v } from 'convex/values';
import { mutation, query, type Doc } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { fail } from './lib/validation';
import { storeLanguage, storePrice, storeStatus } from './schema';
import { isSelling, marketName, offerName, offerProducts, resolveSale, storeProblems, withRole } from './lib/sale';
import { storeProductName } from '../shared/product-copy.js';

const mainPrice = (store: Doc<'stores'>, main?: Doc<'products'>) => (main && store.prices.find(entry => entry.productId === main._id)?.price) ?? null;

export const list = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const stores = await ctx.db.query('stores').order('desc').collect();
    return await Promise.all(stores.map(async store => {
      const main = withRole(await offerProducts(ctx, store.offerId), 'main')[0];
      // What the store's address shows, among what its market published.
      const shown = homeOf(await offerRows(ctx, store.offerId), store);
      return {
        _id: store._id,
        offerId: store.offerId,
        // A store is called like its offer; next to the others of that offer, with its market.
        name: await offerName(ctx, store),
        label: await marketName(ctx, store),
        status: store.status,
        language: store.language,
        price: mainPrice(store, main),
        mainProductName: main ? storeProductName(main, store.language) : '',
        subdomain: store.subdomain ?? '',
        // A checkout opened on its own counts: the store already has a link that sells.
        published: Boolean(shown),
      };
    }));
  },
});

// The store with what it still needs before selling (`problems`, empty when it is ready).
export const get = query({
  args: { id: v.id('stores') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    return store && { ...store, name: await offerName(ctx, store), problems: await storeProblems(ctx, store) };
  },
});

// Opening a store: the offer in one market, which is a language and stays. Its prices, its
// address and its status are edited afterwards (lib/markets.ts openStore).
export const create = mutation({
  args: { offerId: v.id('offers'), language: storeLanguage, subdomain: v.optional(v.string()), prices: v.optional(v.array(storePrice)), status: v.optional(storeStatus) },
  handler: async (ctx, { offerId, ...market }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) fail('La oferta ya no existe.');
    return await openStore(ctx, offer, market);
  },
});

// Changes the public address of a store that is already open (lib/address.ts).
export const setSubdomain = mutation({
  args: { id: v.id('stores'), subdomain: v.string() },
  handler: async (ctx, { id, subdomain }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(id))) fail('El mercado ya no existe.');
    return await setAddress(ctx, id, subdomain);
  },
});

export const setStatus = mutation({
  args: { id: v.id('stores'), status: storeStatus },
  handler: async (ctx, { id, status }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('El mercado ya no existe.');
    // The seller's switch: 'draft' takes the store off the air, 'active' puts it back. What it
    // still lacks is shown next to it and keeps it from selling, not from being switched on.
    await ctx.db.patch(id, { status });
    if (status === 'active') {
      const offer = await ctx.db.get(store.offerId);
      if (offer) await queueProducts(ctx, offer, store.language);
    }
    return id;
  },
});

// The whole price table of the store. An active store keeps something to sell. Each price that
// changes is kept in priceChanges.
export const setPrices = mutation({
  args: { id: v.id('stores'), prices: v.array(storePrice) },
  handler: async (ctx, { id, prices }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('El mercado ya no existe.');
    const cleaned = cleanPrices(prices, await offerProducts(ctx, store.offerId));
    // A store that is selling is not left, by its own price table, without something to sell.
    if (await isSelling(ctx, store)) {
      const [problem] = await storeProblems(ctx, { ...store, prices: cleaned });
      if (problem) fail(problem);
    }
    await ctx.db.patch(id, { prices: cleaned });
    for (const change of priceChanges(store.prices, cleaned)) await ctx.db.insert('priceChanges', { storeId: id, ...change });
    const offer = await ctx.db.get(store.offerId);
    if (offer) await queueProducts(ctx, offer, store.language);
    return id;
  },
});

// A store that sold keeps its orders: only one without any can be deleted. Its quiz and its
// custom landing go with it; the products and the checkout belong to the offer and stay.
export const remove = mutation({
  args: { id: v.id('stores') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) return null;
    // What a store received stays with it: only one that nobody visited, wrote to or bought from goes.
    const used = await ctx.db.query('orders').withIndex('by_store', q => q.eq('storeId', id)).first()
      ?? await ctx.db.query('quizSessions').withIndex('by_store', q => q.eq('storeId', id)).first()
      ?? await ctx.db.query('contactRequests').withIndex('by_store', q => q.eq('storeId', id)).first()
      ?? await ctx.db.query('pageViews').withIndex('by_store', q => q.eq('storeId', id)).first();
    if (used) fail('Este mercado ya tiene visitas, contactos o compras registradas: pasalo a borrador en lugar de eliminarlo.');
    // The original market is where the others take their prices and their quiz from: it stays
    // while there are others.
    const offer = await ctx.db.get(store.offerId);
    const others = (await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', store.offerId)).collect()).filter(other => other._id !== id);
    if (offer && isOriginalMarket(store, offer) && others.length > 0) {
      fail('Este es el mercado original de la oferta: de él toman sus precios y su quiz los demás. Eliminá primero los otros mercados.');
    }
    await removeMarketRows(ctx, store);
    for (const row of await ctx.db.query('adTotals').withIndex('by_store_campaign', q => q.eq('storeId', id)).collect()) await ctx.db.delete(row._id);
    // Its Meta campaigns are left without a market, in sight again for the seller to place.
    for (const row of await ctx.db.query('adCampaigns').withIndex('by_store', q => q.eq('storeId', id)).collect()) await ctx.db.patch(row._id, { storeId: undefined });
    for (const row of await ctx.db.query('checkoutPresence').withIndex('by_store_seen', q => q.eq('storeId', id)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('priceChanges').withIndex('by_store', q => q.eq('storeId', id)).collect()) await ctx.db.delete(row._id);
    await ctx.db.delete(id);
    return null;
  },
});

// The checkout on its own: /checkout stays open while neither the custom landing nor the quiz
// is published.
export const setDirectCheckout = mutation({
  args: { id: v.id('stores'), enabled: v.boolean() },
  handler: async (ctx, { id, enabled }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('El mercado ya no existe.');
    // The link to the checkout is the store's address plus /checkout.
    if (enabled && !store.subdomain) fail('Definí el subdominio en Configuración antes de guardar.');
    await ctx.db.patch(id, { directCheckout: enabled });
    return id;
  },
});

// Whether this store can show a price today, for the screens that preview it.
export const sale = query({
  args: { id: v.id('stores') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    const sale = store && await resolveSale(ctx, store);
    return sale && { ...sale, name: await offerName(ctx, store) };
  },
});
