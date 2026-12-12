import { homeOf, offerRows, setAddress, storedPurchase, publishPurchase } from './lib/landing_records';
import { v } from 'convex/values';
import { mutation, query, type Doc, type QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { checkNewCurrency, cleanAmount, cleanCurrency, fail } from './lib/validation';
import { maxCharge, offerName } from './lib/sale';
import { storeLanguage, storePrice } from './schema';
import { marketName, offerProducts, overStripeLimit, resolveSale, withRole } from './lib/sale';
import { productDeliverables } from './lib/deliveries';
import { storeProductName } from '../shared/product-copy.js';
import { findLanguage } from '../shared/languages.js';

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

// What a store still needs before it can sell, in the order the seller fixes it. Empty: ready.
export async function storeProblems(ctx: QueryCtx, store: Pick<Doc<'stores'>, 'offerId' | 'language' | 'prices'>) {
  const products = await offerProducts(ctx, store.offerId);
  const offer = await ctx.db.get(store.offerId);
  const main = withRole(products, 'main')[0];
  if (!main) return ['Agregá el producto principal de la oferta.'];
  const priced = new Set(store.prices.filter(entry => entry.price).map(entry => entry.productId as string));
  const problems: string[] = [];
  if (!priced.has(main._id)) problems.push('Cargá el precio del producto principal en esta tienda.');
  const language = findLanguage(store.language)?.name ?? store.language;
  // Everything a buyer of this store can receive, as resolveSale sells it: the main product and
  // the bonuses always, an extra when it has a price here, and the post-purchase product when it
  // has one and the offer shows it.
  for (const product of products) {
    const sold = product.role === 'main' || product.role === 'bonus' || (priced.has(product._id) && (product.role !== 'post_purchase' || offer?.postPurchase.enabled));
    if (!sold) continue;
    if (productDeliverables(product, store.language).length === 0) problems.push(`«${storeProductName(product, store.language)}» no tiene archivo en ${language}.`);
  }
  return problems;
}

// Editing the offer's products never leaves a store that is selling without something to sell,
// or selling something it cannot deliver: the change is refused with what that store would lack.
export async function assertStoresSellable(ctx: QueryCtx, offerId: Doc<'offers'>['_id']) {
  for (const store of await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect()) {
    if (store.status !== 'active') continue;
    const [problem] = await storeProblems(ctx, store);
    if (problem) fail(`${await marketName(ctx, store)} está activa y quedaría sin poder vender: ${problem} Corregilo o pasala a borrador antes de este cambio.`);
  }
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

// Opening a store: the offer in one market. Language and currency are the market and stay; the
// prices, the address and the status are edited afterwards.
export const create = mutation({
  args: { offerId: v.id('offers'), language: storeLanguage, currency: v.string(), subdomain: v.optional(v.string()), prices: v.optional(v.array(storePrice)), status: v.optional(status) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(args.offerId);
    if (!offer) fail('La oferta ya no existe.');
    const currency = cleanCurrency(args.currency);
    await checkNewCurrency(ctx, currency);
    const siblings = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', args.offerId)).collect();
    if (siblings.some(store => store.language === args.language && store.currency === currency)) fail('Esta oferta ya tiene una tienda en ese idioma y esa moneda.');
    const prices = cleanPrices(args.prices ?? [], await offerProducts(ctx, args.offerId), currency);
    const store = { offerId: args.offerId, language: args.language, currency, status: args.status ?? 'draft' as const, prices };
    if (store.status === 'active') {
      const [problem] = await storeProblems(ctx, store);
      if (problem) fail(problem);
    }
    const id = await ctx.db.insert('stores', store);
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
    if (status === 'active') {
      const [problem] = await storeProblems(ctx, store);
      if (problem) fail(problem);
    }
    await ctx.db.patch(id, { status });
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
    if (store.status === 'active') {
      const [problem] = await storeProblems(ctx, { ...store, prices: cleaned });
      if (problem) fail(problem);
    }
    await ctx.db.patch(id, { prices: cleaned });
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
    // The offer is edited from a store in its own language: the last one stays while other markets sell it.
    const offer = await ctx.db.get(store.offerId);
    const others = (await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', store.offerId)).collect()).filter(other => other._id !== id);
    if (offer && store.language === offer.sourceLanguage && others.length > 0 && !others.some(other => other.language === offer.sourceLanguage)) {
      fail('Desde esta tienda se edita la oferta: es la única en su idioma original. Eliminá primero los otros mercados, o abrí otro en ese idioma.');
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
      const offer = await ctx.db.get(store.offerId);
      // The custom landing's row never takes the orders of the checkout on its own.
      if (rows.every(row => row.template === 'custom')) await ctx.db.insert('landings', { offerId: store.offerId, template: 'classic', draft: await storedPurchase(ctx, store, true) });
      // The first time, the saved checkout texts go live with it.
      if (!offer?.purchasePublished) await publishPurchase(ctx, store);
    }
    await ctx.db.patch(id, { directCheckout: enabled });
    return id;
  },
});

// Publishes the offer's saved checkout, /oferta and /gracias texts without publishing a landing.
export const publishCheckoutTexts = mutation({
  args: { id: v.id('stores') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    if (!store) fail('La tienda ya no existe.');
    await publishPurchase(ctx, store);
    return id;
  },
});

// Whether this store can show a price today, for the screens that preview it.
export const sale = query({
  args: { id: v.id('stores') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(id);
    return store ? await resolveSale(ctx, store) : null;
  },
});
