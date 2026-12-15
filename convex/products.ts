import { pendingProductFields } from '../shared/product-copy.js';
import { v } from 'convex/values';
import { mutation, query, type Doc, type Id, type MutationCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { cleanText, cleanUrl, fail } from './lib/validation';
import { itemRole, productCovers, productFiles, productTexts, productType, storeLanguage } from './schema';
import { cleanProductTexts, editedProductTexts, previousCopies, queueProducts } from './lib/product_texts';
import { soldIn } from './lib/sold';
import { homeOf, offerRows } from './lib/landing_records';
import { isOriginalMarket } from './lib/markets';
import { isSelling, keepSelling, offerProducts, withRole } from './lib/sale';
import { isStoreLanguage } from '../shared/languages.js';
import { MAX_DELIVERABLES, PRODUCT_DESCRIPTION_MAX, PRODUCT_NAME_MAX, ROLE_LIMITS } from '../shared/limits.js';

const fields = {
  type: productType,
  role: itemRole,
  // In the offer's language.
  name: v.string(),
  description: v.string(),
  coverUrl: v.string(),
  // The cover in the other store languages; omitted keeps the saved ones.
  covers: v.optional(productCovers),
  featured: v.optional(v.boolean()),
  // Name and description in the other store languages; omitted keeps the saved ones.
  texts: v.optional(productTexts),
  // E-book: its files, one list per language. Omitted keeps the saved ones.
  files: v.optional(productFiles),
  // App: the link to it, the same in every language.
  appUrl: v.optional(v.string()),
};

type Role = Doc<'products'>['role'];
// An offer takes ROLE_LIMITS products of each role (shared/limits.js).
const ROLE_FULL: Record<Role, string> = {
  main: 'La oferta ya tiene un producto principal.',
  bonus: `Usá hasta ${ROLE_LIMITS.bonus} bonos por oferta.`,
  upsell: `Usá hasta ${ROLE_LIMITS.upsell} extras por oferta.`,
  post_purchase: 'La oferta ya tiene un producto de post-compra.',
};

function cleanFiles(files: typeof productFiles.type) {
  const seen = new Set<string>();
  return files.flatMap(({ language, deliverables }) => {
    if (!isStoreLanguage(language)) fail('Archivos: idioma no disponible.');
    if (seen.has(language)) fail('Archivos: cargá cada idioma una sola vez.');
    seen.add(language);
    if (deliverables.length > MAX_DELIVERABLES) fail(`Entregables: usá hasta ${MAX_DELIVERABLES} documentos o enlaces por idioma.`);
    const cleaned = deliverables.map((link, index) => ({
      ...(link.kind !== undefined ? { kind: link.kind } : {}),
      title: cleanText(link.title, `Entregable ${index + 1}`, 120, true),
      url: cleanUrl(link.url, `Entregable ${index + 1}`, true),
    }));
    return cleaned.length ? [{ language, deliverables: cleaned }] : [];
  });
}

// Only the covers of the other languages: the one of the offer's language is `coverUrl`.
function cleanCovers(covers: typeof productCovers.type, original: Doc<'offers'>['sourceLanguage']): typeof productCovers.type | undefined {
  const own = Object.entries(covers).filter(([language]) => language !== original)
    .map(([language, url]) => [language, cleanUrl(url ?? '', 'Portada por idioma')]).filter(([, url]) => url);
  return own.length ? Object.fromEntries(own) : undefined;
}

function clean(args: { type: typeof productType.type; role: Role; name: string; description: string; coverUrl: string; covers?: typeof productCovers.type; featured?: boolean; texts?: typeof productTexts.type; files?: typeof productFiles.type; appUrl?: string }, original: Doc<'offers'>['sourceLanguage'], saved?: typeof productTexts.type) {
  const app = args.type === 'app';
  return {
    type: args.type,
    role: args.role,
    name: cleanText(args.name, 'Nombre', PRODUCT_NAME_MAX, true),
    description: cleanText(args.description, 'Descripción', PRODUCT_DESCRIPTION_MAX),
    // A product has one description per language; the short one it once had goes on save.
    shortDescription: undefined,
    coverUrl: cleanUrl(args.coverUrl, 'Portada'),
    ...(args.covers !== undefined ? { covers: cleanCovers(args.covers, original) } : {}),
    ...(args.featured !== undefined ? { featured: args.featured } : {}),
    ...(args.texts !== undefined ? { texts: cleanProductTexts(args.texts, saved, original) } : {}),
    // An app delivers exactly one thing: the link to it. An e-book delivers its files.
    ...(app ? { appUrl: cleanUrl(args.appUrl ?? '', 'Link de la app', true), files: undefined }
      : { appUrl: undefined, ...(args.files !== undefined ? { files: cleanFiles(args.files) } : {}) }),
  };
}

async function checkRoom(ctx: MutationCtx, offerId: Id<'offers'>, role: Role, except?: Id<'products'>) {
  const taken = withRole(await offerProducts(ctx, offerId), role).filter(product => product._id !== except);
  if (taken.length >= ROLE_LIMITS[role]) fail(ROLE_FULL[role]);
  return taken.reduce((max, product) => Math.max(max, product.position + 1), 0);
}

export const list = query({
  args: { offerId: v.id('offers'), includePending: v.optional(v.boolean()) },
  handler: async (ctx, { offerId, includePending }) => {
    await requireAdmin(ctx);
    const products = await offerProducts(ctx, offerId);
    const offer = includePending && await ctx.db.get(offerId);
    if (!offer) return products;
    const markets = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
    return products.map(product => ({ ...product, pendingLanguages: markets.filter(market =>
      !isOriginalMarket(market, offer) && soldIn(product, market, offer)
      && pendingProductFields(product, market.language).length).map(market => market.language) }));
  },
});

export const create = mutation({
  args: { offerId: v.id('offers'), ...fields },
  handler: async (ctx, { offerId, ...args }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) fail('La oferta ya no existe.');
    const position = await checkRoom(ctx, offerId, args.role);
    const stillSelling = await keepSelling(ctx, offerId);
    const pendingBonusStores: Id<'stores'>[] = [];
    if (args.role === 'bonus') {
      // Only a market that already had a public checkout can keep selling its old package.
      const rows = await offerRows(ctx, offerId);
      for (const market of await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect()) {
        if (!isOriginalMarket(market, offer) && market.subdomain && homeOf(rows, market)
          && await isSelling(ctx, market)) pendingBonusStores.push(market._id);
      }
    }
    const id = await ctx.db.insert('products', { offerId, position, ...clean(args, offer.sourceLanguage),
      ...(pendingBonusStores.length && { pendingBonusStores }) });
    // Its files must already exist. Translation can finish after creation, before the first sale.
    await stillSelling(args.role === 'bonus' ? id : undefined);
    await queueProducts(ctx, offer);
    return id;
  },
});

// Without its product there is no post-purchase offer to show: the offer stops showing it, so
// one added later is not offered until the seller turns it on.
async function hidePostPurchase(ctx: MutationCtx, offerId: Id<'offers'>) {
  const offer = await ctx.db.get(offerId);
  if (offer?.postPurchase.enabled) await ctx.db.patch(offerId, { postPurchase: { ...offer.postPurchase, enabled: false } });
}

export const update = mutation({
  args: { id: v.id('products'), ...fields, textChanges: v.optional(productTexts) },
  handler: async (ctx, { id, textChanges, ...args }) => {
    await requireAdmin(ctx);
    const existing = await ctx.db.get(id);
    if (!existing) fail('El producto ya no existe.');
    const offer = await ctx.db.get(existing.offerId);
    if (!offer) fail('La oferta ya no existe.');
    // A product that changes role goes to the end of its new group.
    const position = args.role === existing.role ? existing.position : await checkRoom(ctx, existing.offerId, args.role, id);
    const stillSelling = await keepSelling(ctx, existing.offerId);
    const texts = editedProductTexts(existing.texts, textChanges, args.texts);
    const patch = { position, ...clean({ ...args, texts }, offer.sourceLanguage, existing.texts) };
    const previousTexts = previousCopies(existing, { ...existing, ...patch });
    await ctx.db.patch(id, { ...patch, previousTexts,
      ...(existing.pendingBonusStores && args.role !== 'bonus' ? { pendingBonusStores: undefined } : {}),
    });
    if (existing.role === 'post_purchase' && args.role !== 'post_purchase') await hidePostPurchase(ctx, existing.offerId);
    await stillSelling();
    await queueProducts(ctx, offer);
    return id;
  },
});

// The name and the description of a product in one language the offer sells in besides its
// own, as the seller writes them when opening a market. It follows the product form: a text sent
// back unchanged stays tied to its original, a rewritten one becomes the seller's and is never
// translated again, and an empty one is removed and counts as pending.
export const setTexts = mutation({
  args: { id: v.id('products'), language: storeLanguage, name: v.string(), description: v.string() },
  handler: async (ctx, { id, language, name, description }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(id);
    if (!product) fail('El producto ya no existe.');
    const offer = await ctx.db.get(product.offerId);
    if (language === offer?.sourceLanguage) fail('Ese es el idioma original de la oferta: sus textos se editan en el producto.');
    if (!offer) fail('La oferta ya no existe.');
    const texts = cleanProductTexts({ ...product.texts, [language]: { name, description } }, product.texts, offer.sourceLanguage);
    await ctx.db.patch(id, { texts, previousTexts: previousCopies(product, { ...product, texts }) });
    await queueProducts(ctx, offer, language);
    return id;
  },
});

// The order of the bonuses or the extras, as the buyer sees them.
export const reorder = mutation({
  args: { offerId: v.id('offers'), role: itemRole, ids: v.array(v.id('products')) },
  handler: async (ctx, { offerId, role, ids }) => {
    await requireAdmin(ctx);
    const current = withRole(await offerProducts(ctx, offerId), role);
    if (ids.length !== current.length || new Set(ids).size !== ids.length || ids.some(id => !current.some(product => product._id === id))) {
      fail('El orden no coincide con los productos de la oferta. Recargá la página.');
    }
    for (const [position, id] of ids.entries()) await ctx.db.patch(id, { position });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id('products') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(id);
    if (!product) return null;
    const stillSelling = await keepSelling(ctx, product.offerId);
    const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', product.offerId)).collect();
    for (const store of stores) {
      if (store.prices.some(entry => entry.productId === id)) await ctx.db.patch(store._id, { prices: store.prices.filter(entry => entry.productId !== id) });
    }
    if (product.role === 'post_purchase') await hidePostPurchase(ctx, product.offerId);
    await ctx.db.delete(id);
    // Without its main product a store that was selling has nothing to sell.
    await stillSelling();
    return null;
  },
});
