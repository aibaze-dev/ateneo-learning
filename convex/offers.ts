import { v } from 'convex/values';
import { mutation, query, type Doc } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { checkNewCurrency, cleanCurrency, cleanPercent, cleanText, fail } from './lib/validation';
import { homeOf, offerRows, setAddress } from './lib/landing_records';
import { offerSources, pendingFor } from './lib/localize';
import { assertStoresSellable, storeProblems } from './stores';
import { offerDownsell, offerPostPurchase, storeLanguage } from './schema';
import { offerProducts, withRole } from './lib/sale';
import { storeProductName } from '../shared/product-copy.js';
import { videoSource } from '../shared/post-purchase.js';
import { MAX_PIXELS } from '../shared/pixels.js';
import { moveContent } from '../shared/locales/index.js';
import { downsellTexts } from './lib/localize';

// Optional VSL of the downsell page: only known players or a stored/direct video file.
function cleanVideoUrl(value: string | undefined) {
  const url = (value ?? '').trim();
  if (!url) return undefined;
  if (url.length > 2000 || !videoSource(url)) fail('Video de la oferta: usá un link de YouTube, Vimeo o un video subido.');
  return url;
}

function cleanPixels(ids: string[]) {
  const pixels = [...new Set(ids.map(id => id.trim()).filter(Boolean))];
  if (pixels.some(id => !/^\d{5,20}$/.test(id))) fail('Meta Pixel: ingresá solo el número de ID de cada pixel.');
  if (pixels.length > MAX_PIXELS) fail(`Meta Pixel: usá hasta ${MAX_PIXELS} pixeles por oferta.`);
  return pixels;
}

// The form shows the downsell texts nobody rewrote in the offer's language. They are saved as
// their English defaults, like the rest of the content, so each store shows them in its own.
function cleanDownsell(input: typeof offerDownsell.type, language: Doc<'offers'>['sourceLanguage']) {
  const downsell = { ...input, ...moveContent({ backPopup: downsellTexts(input) }, language, 'en').backPopup } as typeof offerDownsell.type;
  const videoUrl = cleanVideoUrl(downsell.videoUrl);
  return {
    enabled: downsell.enabled,
    percent: cleanPercent(downsell.percent, 'Descuento del downsell', downsell.enabled ? 1 : 0),
    modalTitle: cleanText(downsell.modalTitle, 'Título del modal', 80),
    modalSubtitle: cleanText(downsell.modalSubtitle, 'Subtítulo del modal', 240),
    acceptText: cleanText(downsell.acceptText, 'Texto del botón principal', 40),
    declineText: cleanText(downsell.declineText, 'Texto del botón secundario', 40),
    pageTitle: cleanText(downsell.pageTitle, 'Título de la oferta', 80),
    pageSubtitle: cleanText(downsell.pageSubtitle, 'Subtítulo de la oferta', 240),
    ...(videoUrl ? { videoUrl } : {}),
  };
}

// Every offer with its stores, newest first: what the panel lists and switches between.
export const list = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const offers = await ctx.db.query('offers').order('desc').collect();
    return await Promise.all(offers.map(async offer => {
      const products = await offerProducts(ctx, offer._id);
      const main = withRole(products, 'main')[0];
      const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offer._id)).collect();
      return {
        _id: offer._id,
        name: offer.name,
        sourceLanguage: offer.sourceLanguage,
        products: products.length,
        mainProductName: main ? storeProductName(main, offer.sourceLanguage) : '',
        stores: stores.map(store => ({
          _id: store._id, language: store.language, currency: store.currency, status: store.status, subdomain: store.subdomain ?? '',
          price: (main && store.prices.find(entry => entry.productId === main._id)?.price) ?? null,
        })),
      };
    }));
  },
});

export const get = query({
  args: { id: v.id('offers') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    return await ctx.db.get(id);
  },
});

// An offer starts empty: its products, stores and content are added afterwards.
export const create = mutation({
  args: { name: v.string(), sourceLanguage: storeLanguage },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    return await ctx.db.insert('offers', {
      name: cleanText(args.name, 'Nombre', 120, true),
      sourceLanguage: args.sourceLanguage,
      postPurchase: { enabled: false },
      tracking: { metaPixelIds: [] },
    });
  },
});

// An offer with its first market: the store where its landing, quiz and checkout are written.
// That store's language is the offer's own; opening a store in another one translates them.
export const open = mutation({
  args: { name: v.string(), language: storeLanguage, currency: v.string(), subdomain: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const name = cleanText(args.name, 'Nombre', 120, true);
    const currency = cleanCurrency(args.currency);
    await checkNewCurrency(ctx, currency);
    const offerId = await ctx.db.insert('offers', { name, sourceLanguage: args.language, postPurchase: { enabled: false }, tracking: { metaPixelIds: [] } });
    const storeId = await ctx.db.insert('stores', { offerId, language: args.language, currency, status: 'draft', prices: [] });
    if (args.subdomain?.trim()) await setAddress(ctx, storeId, args.subdomain);
    return { offerId, storeId };
  },
});

// What is left before each store of the offer sells well: its own problems (prices, files) and
// the texts its language still shows untranslated.
export const checklist = query({
  args: { id: v.id('offers') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(id);
    if (!offer) return null;
    const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', id)).collect();
    const rows = await offerRows(ctx, id);
    const main = withRole(await offerProducts(ctx, id), 'main')[0];
    const pending = new Map<string, number>();
    const sources = await offerSources(ctx, offer);
    for (const code of new Set(stores.map(store => store.language))) {
      const todo = await pendingFor(ctx, offer, code, sources);
      pending.set(code, todo.texts.length + todo.products.length);
    }
    return await Promise.all(stores.map(async store => ({
      storeId: store._id, language: store.language, currency: store.currency, status: store.status, subdomain: store.subdomain ?? '',
      source: store.language === offer.sourceLanguage,
      // Whether it has a price for the main product, and something published at its address.
      priced: Boolean(main && store.prices.some(entry => entry.productId === main._id && entry.price)),
      published: Boolean(homeOf(rows, store)),
      problems: await storeProblems(ctx, store),
      pendingTexts: pending.get(store.language) ?? 0,
    })));
  },
});

// Each part is saved from its own screen: what the caller leaves out stays as it is.
export const update = mutation({
  args: {
    id: v.id('offers'),
    name: v.optional(v.string()),
    sourceLanguage: v.optional(storeLanguage),
    tracking: v.optional(v.object({ metaPixelIds: v.array(v.string()) })),
    postPurchase: v.optional(offerPostPurchase),
    downsell: v.optional(offerDownsell),
  },
  handler: async (ctx, { id, ...args }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(id);
    if (!offer) fail('La oferta ya no existe.');
    const patch: Partial<Doc<'offers'>> = {};
    if (args.name !== undefined) patch.name = cleanText(args.name, 'Nombre', 120, true);
    // The language the offer is written in stays once something is written in it or a store sells it.
    if (args.sourceLanguage !== undefined && args.sourceLanguage !== offer.sourceLanguage) {
      const started = offer.purchaseDraft || (await offerRows(ctx, id)).length > 0 || await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', id)).first();
      if (started) fail('El idioma original de la oferta no se cambia: es el de su primera tienda y el de su contenido.');
      patch.sourceLanguage = args.sourceLanguage;
    }
    if (args.tracking !== undefined) patch.tracking = { metaPixelIds: cleanPixels(args.tracking.metaPixelIds) };
    if (args.postPurchase !== undefined) {
      const product = withRole(await offerProducts(ctx, id), 'post_purchase')[0];
      if (args.postPurchase.enabled && !product) fail('Oferta post-compra: agregá primero el producto de post-compra.');
      patch.postPurchase = {
        enabled: args.postPurchase.enabled,
        ...(args.postPurchase.downsellPercent ? { downsellPercent: cleanPercent(args.postPurchase.downsellPercent, 'Descuento del downsell post-compra') } : {}),
      };
    }
    if (args.downsell !== undefined) patch.downsell = cleanDownsell(args.downsell, offer.sourceLanguage);
    await ctx.db.patch(id, patch);
    // Showing the post-purchase offer makes every store with a price for it sell that product.
    if (patch.postPurchase?.enabled && !offer.postPurchase.enabled) await assertStoresSellable(ctx, id);
    return id;
  },
});

// Only an offer that never opened a store can be deleted: its stores hold the sales.
export const remove = mutation({
  args: { id: v.id('offers') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(id))) return null;
    if (await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', id)).first()) fail('Eliminá primero las tiendas de esta oferta.');
    for (const product of await offerProducts(ctx, id)) await ctx.db.delete(product._id);
    for (const row of await offerRows(ctx, id)) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('quizPublications').withIndex('by_offer', q => q.eq('offerId', id)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('customLandingHtml').withIndex('by_offer', q => q.eq('offerId', id)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('translations').withIndex('by_offer_language', q => q.eq('offerId', id)).collect()) await ctx.db.delete(row._id);
    await ctx.db.delete(id);
    return null;
  },
});
