import { offerSources, translationOf } from './lib/localize';
import { queueProducts } from './lib/product_texts';
import { homeOf, offerRows, setAddress, storedPurchase, publishPurchase } from './lib/landing_records';
import { v } from 'convex/values';
import { mutation, query, type Doc, type QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { cleanAmount, fail } from './lib/validation';
import { storeLanguage, storePrice } from './schema';
import { isSelling, marketName, maxCharge, offerName, offerProducts, overStripeLimit, resolveSale, storeProblems, withRole } from './lib/sale';
import { storeProductName } from '../shared/product-copy.js';
import { BASE_CURRENCY } from '../shared/currencies.js';

type Price = typeof storePrice.type;

// One entry per product of the offer, each cleaned by its role. An extra or a post-purchase
// product without a price is not offered in this store; a bonus is free and only has a value.
function cleanPrices(prices: Price[], products: Doc<'products'>[], currency: string) {
  const seen = new Set<string>();
  // The most Stripe charges in this currency, which is not the same amount in every one.
  const most = maxCharge(currency);
  const cleaned = prices.flatMap(entry => {
    const product = products.find(item => item._id === entry.productId);
    if (!product) fail('Uno de los productos ya no está en la oferta. Recargá la página.');
    if (seen.has(entry.productId)) fail('Precios: cada producto va una sola vez.');
    seen.add(entry.productId);
    const name = storeProductName(product, undefined);
    // A struck-through amount is never charged, but it is shown as money: it has the same ceiling.
    if (entry.reference !== undefined && Number.isSafeInteger(entry.reference) && entry.reference > most) fail(`«${name}»: el valor de referencia supera el máximo de cobro en ${currency}.`);
    if (product.role === 'bonus') {
      return entry.reference === undefined ? [] : [{ productId: entry.productId, reference: cleanAmount(entry.reference, `Valor de «${name}»`, 0, most) }];
    }
    // A price above what Stripe charges is told apart below, with the basket it belongs to.
    const price = entry.price === undefined ? undefined : cleanAmount(entry.price, `Precio de «${name}»`, 1, Number.MAX_SAFE_INTEGER);
    const reference = entry.reference === undefined || product.role === 'post_purchase' ? undefined : cleanAmount(entry.reference, `Precio de referencia de «${name}»`, 1, most);
    if (price !== undefined && reference !== undefined && reference <= price) fail('El precio de referencia debe ser mayor al precio de venta.');
    return price === undefined && reference === undefined ? [] : [{ productId: entry.productId, ...(price !== undefined ? { price } : {}), ...(reference !== undefined ? { reference } : {}) }];
  });
  // Each potential payment on its own: the basket with every extra, and the post-purchase offer.
  const priceOf = (role: Doc<'products'>['role']) => withRole(products, role).reduce((sum, product) => sum + (cleaned.find(entry => entry.productId === product._id)?.price ?? 0), 0);
  if (overStripeLimit(priceOf('main') + priceOf('upsell'), currency) || overStripeLimit(priceOf('post_purchase'), currency)) {
    fail('El total con extras o la oferta post-compra supera el máximo de cobro en ' + currency + '.');
  }
  return cleaned;
}

const mainPrice = (store: Doc<'stores'>, main?: Doc<'products'>) => (main && store.prices.find(entry => entry.productId === main._id)?.price) ?? null;

export const list = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const stores = await ctx.db.query('stores').order('desc').collect();
    return await Promise.all(stores.map(async store => {
      const main = withRole(await offerProducts(ctx, store.offerId), 'main')[0];
      // What the store's address shows, among what its offer published.
      const shown = homeOf(await offerRows(ctx, store.offerId), store);
      return {
        _id: store._id,
        offerId: store.offerId,
        // A store is called like its offer; next to the others of that offer, with its market.
        name: await offerName(ctx, store),
        label: await marketName(ctx, store),
        status: store.status,
        currency: store.currency,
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

const status = v.union(v.literal('draft'), v.literal('active'));

// Opening a store: the offer in one market, which is a language and stays. Its prices are in
// the base currency; they, the address and the status are edited afterwards.
// The texts, the options and the color of the checkout are the offer's, so every market shows
// them. What a store keeps of its own is copied from the offer's original market, the one in
// its language: the price table, which decides the extras, the post-purchase offer and the
// struck-through prices its checkout shows, and the checkout opened on its own.
// `prices` given: the caller sets the store up itself and nothing is copied.
export const create = mutation({
  args: { offerId: v.id('offers'), language: storeLanguage, subdomain: v.optional(v.string()), prices: v.optional(v.array(storePrice)), status: v.optional(status) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(args.offerId);
    if (!offer) fail('La oferta ya no existe.');
    const currency = BASE_CURRENCY;
    const siblings = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', args.offerId)).collect();
    if (siblings.some(store => store.language === args.language)) fail('Esta oferta ya tiene un mercado en ese idioma.');
    const products = await offerProducts(ctx, args.offerId);
    const original = args.prices ? undefined : siblings.find(store => store.language === offer.sourceLanguage);
    // Amounts only mean the same in the same currency; a product the offer no longer has is left out.
    const inherited = original?.currency === currency ? original.prices.filter(entry => products.some(product => product._id === entry.productId)) : [];
    const prices = cleanPrices(args.prices ?? inherited, products, currency);
    // Born active: it starts selling on its own once it lacks nothing (lib/sale.ts isSelling).
    const store = { offerId: args.offerId, language: args.language, currency, status: args.status ?? 'active' as const, prices, ...(original?.directCheckout ? { directCheckout: true } : {}) };
    const id = await ctx.db.insert('stores', store);
    await queueProducts(ctx, offer, store.language, 60000);
    if (args.subdomain?.trim()) await setAddress(ctx, id, args.subdomain);
    return id;
  },
});

// The only place the public address changes: landing and quiz editors reuse it.
export const setSubdomain = mutation({
  args: { id: v.id('stores'), subdomain: v.string() },
  handler: async (ctx, { id, subdomain }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(id))) fail('La tienda ya no existe.');
    return await setAddress(ctx, id, subdomain);
  },
});

export const setStatus = mutation({
  args: { id: v.id('stores'), status },
  handler: async (ctx, { id, status }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('La tienda ya no existe.');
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

// The whole price table of the store. An active store keeps something to sell.
export const setPrices = mutation({
  args: { id: v.id('stores'), prices: v.array(storePrice) },
  handler: async (ctx, { id, prices }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('La tienda ya no existe.');
    const cleaned = cleanPrices(prices, await offerProducts(ctx, store.offerId), store.currency);
    // A store that is selling is not left, by its own price table, without something to sell.
    if (await isSelling(ctx, store)) {
      const [problem] = await storeProblems(ctx, { ...store, prices: cleaned });
      if (problem) fail(problem);
    }
    await ctx.db.patch(id, { prices: cleaned });
    const offer = await ctx.db.get(store.offerId);
    if (offer) await queueProducts(ctx, offer, store.language);
    return id;
  },
});

// A store that sold keeps its orders: only one without any can be deleted. The landing, the
// quiz and the checkout texts belong to the offer and stay.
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
    if (used) fail('Esta tienda ya tiene visitas, contactos o compras registradas: pasala a borrador en lugar de eliminarla.');
    // The offer is edited from the store in its own language: it stays while other markets sell it.
    const offer = await ctx.db.get(store.offerId);
    const others = (await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', store.offerId)).collect()).filter(other => other._id !== id);
    if (offer && store.language === offer.sourceLanguage && others.length > 0) {
      fail('Desde esta tienda se edita la oferta: es la de su idioma original. Eliminá primero los otros mercados.');
    }
    for (const row of await ctx.db.query('adTotals').withIndex('by_store_campaign', q => q.eq('storeId', id)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('checkoutPresence').withIndex('by_store_seen', q => q.eq('storeId', id)).collect()) await ctx.db.delete(row._id);
    await ctx.db.delete(id);
    return null;
  },
});

// The checkout on its own: /checkout stays open while neither the landing nor the quiz is
// published. Orders point to a landing, so a store that never saved one gets its draft row here.
export const setDirectCheckout = mutation({
  args: { id: v.id('stores'), enabled: v.boolean() },
  handler: async (ctx, { id, enabled }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('La tienda ya no existe.');
    if (enabled) {
      // The link to the checkout is the store's address plus /checkout.
      if (!store.subdomain) fail('Definí el subdominio en Configuración antes de guardar.');
      const rows = await offerRows(ctx, store.offerId);
      // The custom landing's row never takes the orders of the checkout on its own.
      if (rows.every(row => row.template === 'custom')) await ctx.db.insert('landings', { offerId: store.offerId, template: 'classic', draft: await storedPurchase(ctx, store) });
    }
    await ctx.db.patch(id, { directCheckout: enabled });
    return id;
  },
});

// New callers publish the offer directly. Older panel links still pass their store ID.
export const publishCheckoutTexts = mutation({
  args: { offerId: v.optional(v.id('offers')), id: v.optional(v.id('stores')) },
  handler: async (ctx, { id, offerId }) => {
    await requireAdmin(ctx);
    const store = id && await ctx.db.get(id);
    const owner = offerId ?? store?.offerId;
    if (!owner || (id && store?.offerId !== owner)) fail('La oferta no corresponde al mercado.');
    const offer = await ctx.db.get(owner);
    if (!offer) fail('La oferta ya no existe.');
    // Recheck the current draft in this transaction, including partial translator responses.
    const { texts } = await offerSources(ctx, offer, true);
    if (texts.size) {
      for (const market of await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', owner)).collect()) {
        if (market.language === offer.sourceLanguage) continue;
        const row = await translationOf(ctx, offer, market.language);
        if ([...texts.keys()].some(key => !row?.texts.has(key))) fail('Quedan textos del checkout sin traducir. Revisá Idiomas antes de publicar.');
      }
    }
    await publishPurchase(ctx, { offerId: owner, language: offer.sourceLanguage });
    return id ?? owner;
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
