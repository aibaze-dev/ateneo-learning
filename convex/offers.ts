import { queueProducts } from './lib/product_texts';
import { v } from 'convex/values';
import { mutation, query, type Doc } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { cleanPercent, cleanText, fail } from './lib/validation';
import { homeOf, marketRows, offerRows } from './lib/landing_records';
import { isOriginalMarket, openStore } from './lib/markets';
import { offerSources, pendingFor } from './lib/localize';
import { offerPostPurchase, savedDownsell, storeLanguage } from './schema';
import { keepSelling, offerProducts, saleIssues, withRole } from './lib/sale';
import { lacksPrice, pricedIds } from './lib/sold';
import { storeProductName } from '../shared/product-copy.js';
import { ACTIVE_OFFER_VIEWS, DAY_MS } from '../shared/analytics.js';
import { videoSource } from '../shared/post-purchase.js';
import { MAX_PIXELS } from '../shared/pixels.js';
import { checkoutPending } from '../shared/checkout-content.js';
import { customPending } from '../shared/custom-landing.js';
import { importFolderError } from '../shared/product-import.js';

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

// Only the discount and the video are kept: the texts an older panel may still send are left out.
function cleanDownsell(downsell: typeof savedDownsell.type) {
  const videoUrl = cleanVideoUrl(downsell.videoUrl);
  return {
    enabled: downsell.enabled,
    percent: cleanPercent(downsell.percent, 'Descuento del downsell', downsell.enabled ? 1 : 0),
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
          _id: store._id, language: store.language, status: store.status, subdomain: store.subdomain ?? '',
          price: (main && store.prices.find(entry => entry.productId === main._id)?.price) ?? null,
        })),
      };
    }));
  },
});

// The active offers: the ones with ACTIVE_OFFER_VIEWS views or more in the day before `now`, all
// their markets together. The panel lists the others apart in its switcher, greyed. `now` is the
// panel's clock, so an offer goes quiet as its views age without new ones. Only the oldest views
// of the day are read, up to that count per market: a market that reached it doesn't run this
// again with each view.
export const visited = query({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    await requireAdmin(ctx);
    const stores = await ctx.db.query('stores').collect();
    const views = await Promise.all(stores.map(store => ctx.db.query('pageViews')
      .withIndex('by_store', q => q.eq('storeId', store._id).gte('_creationTime', now - DAY_MS)).take(ACTIVE_OFFER_VIEWS)));
    const byOffer = new Map<Doc<'offers'>['_id'], number>();
    stores.forEach((store, index) => byOffer.set(store.offerId, (byOffer.get(store.offerId) ?? 0) + views[index].length));
    return [...byOffer].filter(([, count]) => count >= ACTIVE_OFFER_VIEWS).map(([id]) => id);
  },
});

export const get = query({
  args: { id: v.id('offers') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    return await ctx.db.get(id);
  },
});

// Apply defaults only on creation. Older offers may have no downsell at all.
function newOffer(name: string, sourceLanguage: Doc<'offers'>['sourceLanguage']) {
  return {
    name: cleanText(name, 'Nombre', 120, true), sourceLanguage,
    downsell: { enabled: true, percent: 25 },
    postPurchase: { enabled: false },
    tracking: { metaPixelIds: [] },
  };
}

export const create = mutation({
  args: { name: v.string(), sourceLanguage: storeLanguage },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    return await ctx.db.insert('offers', newOffer(args.name, args.sourceLanguage));
  },
});

// An offer with its first market, the original one (lib/markets.ts isOriginalMarket).
// That store's language is the offer's own; opening a store in another one translates them.
export const open = mutation({
  args: { name: v.string(), language: storeLanguage, subdomain: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const offerId = await ctx.db.insert('offers', newOffer(args.name, args.language));
    const storeId = await openStore(ctx, (await ctx.db.get(offerId))!, { language: args.language, subdomain: args.subdomain });
    return { offerId, storeId };
  },
});

// Sales blockers, translations and saved edits that buyers cannot see yet.
export const checklist = query({
  args: { id: v.id('offers') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(id);
    if (!offer) return null;
    const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', id)).collect();
    const rows = await offerRows(ctx, id);
    const products = await offerProducts(ctx, id);
    const main = withRole(products, 'main')[0];
    const sources = offerSources(offer);
    const checkout = checkoutPending(offer.purchaseDraft, offer.purchasePublished);
    // One market per language. Only send flags to the sidebar, never the drafts or publications.
    return Promise.all(stores.map(async store => {
      const rowsHere = marketRows(rows, store.language);
      const quiz = rowsHere.find(row => row.kind === 'quiz');
      const [todo, liveQuiz] = await Promise.all([
        pendingFor(ctx, offer, store.language, sources, { stores, products }),
        quiz?.publicationId && quiz.quizDraft ? ctx.db.get(quiz.publicationId) : null,
      ]);
      const priced = pricedIds(store);
      const issues = saleIssues(store, products, offer);
      const waiting = new Set(todo.products.map(item => item.productId));
      const item = (product: Doc<'products'>) => ({
        productId: product._id, role: product.role, name: storeProductName(product, store.language),
      });
      return {
        storeId: store._id, language: store.language, status: store.status, subdomain: store.subdomain ?? '',
        source: isOriginalMarket(store, offer),
        priced: Boolean(main && priced.has(main._id)),
        published: Boolean(homeOf(rowsHere, store)),
        changes: {
          checkout,
          custom: rowsHere.some(customPending),
          quiz: Boolean(liveQuiz && JSON.stringify(quiz?.quizDraft) !== JSON.stringify(liveQuiz.content)),
        },
        problems: issues.map(issue => issue.message), issues,
        pendingTexts: todo.texts.length + todo.products.length,
        pendingProducts: products.filter(product => waiting.has(product._id)).map(item),
        unpriced: products.filter(product => lacksPrice(product, store, offer, priced)).map(item),
      };
    }));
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
    downsell: v.optional(savedDownsell),
    importFolder: v.optional(v.string()),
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
      if (started) fail('El idioma original de la oferta no se cambia: es el de su primer mercado y el de su contenido.');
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
    if (args.downsell !== undefined) patch.downsell = cleanDownsell(args.downsell);
    if (args.importFolder !== undefined) {
      const invalid = importFolderError(args.importFolder);
      if (invalid) fail(invalid);
      patch.importFolder = args.importFolder.trim();
    }
    // Showing the post-purchase offer makes every store with a price for it sell that product.
    const stillSelling = await keepSelling(ctx, id);
    await ctx.db.patch(id, patch);
    await stillSelling();
    if (patch.postPurchase?.enabled) await queueProducts(ctx, { ...offer, postPurchase: patch.postPurchase });
    return id;
  },
});

// Only an offer that never opened a store can be deleted: its stores hold the sales.
export const remove = mutation({
  args: { id: v.id('offers') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(id))) return null;
    if (await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', id)).first()) fail('Eliminá primero los mercados de esta oferta.');
    for (const product of await offerProducts(ctx, id)) await ctx.db.delete(product._id);
    for (const row of await offerRows(ctx, id)) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('quizPublications').withIndex('by_offer', q => q.eq('offerId', id)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('customLandingHtml').withIndex('by_offer', q => q.eq('offerId', id)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query('translations').withIndex('by_offer_language', q => q.eq('offerId', id)).collect()) await ctx.db.delete(row._id);
    await ctx.db.delete(id);
    return null;
  },
});
