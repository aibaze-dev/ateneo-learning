import { pendingProductFields } from '../shared/product-copy.js';
import { ConvexError, v, type GenericId } from 'convex/values';
import { internalMutation, mutation, query, type Doc, type Id, type MutationCtx } from './lib/functions';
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
import { mediaError } from '../shared/media.js';
import { IMPORT_FILE_TYPE, sameProduct } from '../shared/product-import.js';
import { productDeliverables } from './lib/deliveries';
import { productUrls, releaseFiles, rememberFile } from './lib/stored_files';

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

type ProductArgs = { type: typeof productType.type; role: Role; name: string; description: string; coverUrl: string; covers?: typeof productCovers.type; featured?: boolean; texts?: typeof productTexts.type; files?: typeof productFiles.type; appUrl?: string };

function clean(args: ProductArgs, original: Doc<'offers'>['sourceLanguage'], saved?: typeof productTexts.type) {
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

// Adds a product to an offer: the one way a product is created, from the form of the panel and
// from the import alike.
async function createProduct(ctx: MutationCtx, offer: Doc<'offers'>, args: ProductArgs) {
  const offerId = offer._id;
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
}

export const create = mutation({
  args: { offerId: v.id('offers'), ...fields },
  handler: async (ctx, { offerId, ...args }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) fail('La oferta ya no existe.');
    return await createProduct(ctx, offer, args);
  },
});

// The products of an offer, sent by the seller's agent (POST PRODUCT_IMPORT_PATH<storeId> in
// http.ts, which checks the upload token; contract in shared/product-import.js). Each one arrives
// as the form of the panel would send it: its cover and one PDF, both already in storage, with
// its name and its description in the language of the market.
// - The original market: the first load. Each product of the sheet is created as an e-book. One
//   the offer already has (same place, same name) is left as it is.
// - Any other market: a new language of products that exist. Each product of the sheet names the
//   one it belongs to (`productId`) and gets its file, its cover and its texts in that language.
//   One that already has a file in it is left as it is.
// Everything is checked before anything is saved, so a sheet with a mistake changes nothing, and
// sending a sheet again never duplicates nor replaces.
type Upload = { id: GenericId<'_storage'>; size: number; url: string };
const problemOf = (check: () => unknown) => {
  try { check(); return ''; } catch (error) { if (error instanceof ConvexError) return String(error.data); throw error; }
};

export const importMarket = internalMutation({
  args: { storeId: v.string(), products: v.array(v.object({ role: itemRole, productId: v.string(), name: v.string(), description: v.string(), cover: v.string(), file: v.string() })) },
  handler: async (ctx, { storeId, products }) => {
    const id = ctx.db.normalizeId('stores', storeId);
    const store = id && await ctx.db.get(id);
    const offer = store && await ctx.db.get(store.offerId);
    if (!store || !offer) return { error: 'store_not_found' as const };
    const language = store.language, firstLoad = isOriginalMarket(store, offer);
    const existing = await offerProducts(ctx, offer._id);
    const hasFile = (product: Doc<'products'>) => productDeliverables(product, language).length > 0;
    const errors: string[] = [];
    const uploads = new Map<string, Upload>();
    // A file as storage has it. Nothing is deleted here, not even a file that is refused: the
    // ids come from the agent, and one of them may be a file something else already shows.
    const stored = async (value: string, kind: 'image' | 'file', label: string) => {
      const fileId = ctx.db.system.normalizeId('_storage', value.trim());
      const file = fileId && await ctx.db.system.get(fileId);
      if (!file) { errors.push(`${label}: no está en el storage. Subilo de nuevo y usá el storageId de la respuesta.`); return; }
      const invalid = mediaError(kind, file) || (kind === 'file' && file.contentType !== IMPORT_FILE_TYPE ? 'El entregable tiene que ser un PDF (Content-Type: application/pdf).' : '');
      const url = invalid ? null : await ctx.storage.getUrl(file._id);
      if (!url) { errors.push(`${label}: ${invalid || 'no se pudo obtener el archivo subido.'}`); return; }
      uploads.set(value, { id: file._id, size: file.size, url });
    };
    type Entry = { item: typeof products[number]; product?: Doc<'products'> };
    const fresh: Entry[] = [], skipped: Entry[] = [];
    for (const [index, item] of products.entries()) {
      const label = item.name.trim() ? `«${item.name.trim()}»` : `Producto ${index + 1}`;
      const text = problemOf(() => cleanText(item.name, 'Nombre', PRODUCT_NAME_MAX, true)) || problemOf(() => cleanText(item.description, 'Descripción', PRODUCT_DESCRIPTION_MAX));
      if (text) errors.push(`${label}: ${text}`);
      // A language without its own cover shows the original one; the first load has no other.
      if (item.cover.trim()) await stored(item.cover, 'image', `Portada de ${label}`);
      else if (firstLoad) errors.push(`Portada de ${label}: falta "cover".`);
      await stored(item.file, 'file', `PDF de ${label}`);
      if (firstLoad) {
        if (products.findIndex(other => sameProduct(other, item)) !== index) errors.push(`${label}: está dos veces en la ficha.`);
        (existing.some(product => sameProduct(product, item)) ? skipped : fresh).push({ item });
        continue;
      }
      const productId = item.productId.trim();
      const product = existing.find(candidate => candidate._id === productId);
      if (!product) errors.push(`${label}: "productId" no es un producto de esta oferta. Usá el id de la lista del prompt.`);
      else if (product.role !== item.role) errors.push(`${label}: su "role" es ${item.role} y «${product.name}» es ${product.role}. Revisá a qué producto corresponde.`);
      else if (product.type === 'app') errors.push(`${label}: «${product.name}» es una app y no lleva archivo.`);
      else if (products.findIndex(other => other.productId.trim() === productId) !== index) errors.push(`${label}: «${product.name}» está dos veces en la ficha.`);
      else (hasFile(product) ? skipped : fresh).push({ item, product });
    }
    // Only the first load adds products to the places of the offer.
    for (const role of firstLoad ? Object.keys(ROLE_LIMITS) as Role[] : []) {
      if (withRole(existing, role).length + fresh.filter(entry => entry.item.role === role).length > ROLE_LIMITS[role]) errors.push(ROLE_FULL[role]);
    }
    if (errors.length) return { errors };
    const created = [], updated = [];
    for (const { item, product } of fresh) {
      const cover = uploads.get(item.cover), file = uploads.get(item.file)!;
      const name = item.name.trim();
      const deliverables = [{ kind: 'file' as const, title: name, url: file.url }];
      const done = { role: item.role, name, file: { bytes: file.size }, ...(cover ? { cover: { bytes: cover.size } } : {}) };
      if (product) {
        // What the form sends back for a product whose tab of this language was just filled in.
        await updateProduct(ctx, product, offer, {
          type: product.type, role: product.role, name: product.name, description: product.description, coverUrl: product.coverUrl,
          ...(product.featured !== undefined ? { featured: product.featured } : {}),
          ...(cover ? { covers: { ...product.covers, [language]: cover.url } } : {}),
          files: [...(product.files ?? []).filter(entry => entry.language !== language), { language, deliverables }],
        }, { [language]: { name, ...(item.description.trim() ? { description: item.description } : {}) } } as typeof productTexts.type);
        updated.push({ ...done, productId: product._id });
      } else {
        const productId = await createProduct(ctx, offer, {
          type: 'e-book', role: item.role, name, description: item.description, coverUrl: cover!.url, covers: {}, featured: false, texts: {},
          files: [{ language, deliverables }],
        });
        created.push({ ...done, productId });
      }
      for (const upload of [cover, file]) if (upload) await rememberFile(ctx, upload.id, upload.url);
    }
    const named = (product: Doc<'products'>) => ({ role: product.role, name: product.name, productId: product._id });
    return {
      created, updated,
      skipped: skipped.map(({ item, product }) => (product ? named(product) : { role: item.role, name: item.name.trim() })),
      // What still cannot be delivered in this language once the sheet is in.
      missing: (await offerProducts(ctx, offer._id)).filter(product => product.type !== 'app' && !hasFile(product)).map(named),
    };
  },
});

// Without its product there is no post-purchase offer to show: the offer stops showing it, so
// one added later is not offered until the seller turns it on.
async function hidePostPurchase(ctx: MutationCtx, offerId: Id<'offers'>) {
  const offer = await ctx.db.get(offerId);
  if (offer?.postPurchase.enabled) await ctx.db.patch(offerId, { postPurchase: { ...offer.postPurchase, enabled: false } });
}

// Saves a product as the form of the panel sends it back, with every field: the one way a product
// is edited, from that form and from the import alike. `textChanges` are the texts of the other
// languages the caller wrote (lib/product_texts.ts editedProductTexts).
async function updateProduct(ctx: MutationCtx, existing: Doc<'products'>, offer: Doc<'offers'>, args: ProductArgs, textChanges?: typeof productTexts.type) {
  const id = existing._id;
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
  // A cover or a file the seller took out or replaced goes from storage too.
  const kept = productUrls((await ctx.db.get(id))!);
  await releaseFiles(ctx, existing.offerId, [...productUrls(existing, true)].filter(url => !kept.has(url)));
  return id;
}

export const update = mutation({
  args: { id: v.id('products'), ...fields, textChanges: v.optional(productTexts) },
  handler: async (ctx, { id, textChanges, ...args }) => {
    await requireAdmin(ctx);
    const existing = await ctx.db.get(id);
    if (!existing) fail('El producto ya no existe.');
    const offer = await ctx.db.get(existing.offerId);
    if (!offer) fail('La oferta ya no existe.');
    return await updateProduct(ctx, existing, offer, args, textChanges);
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
    await releaseFiles(ctx, product.offerId, productUrls(product, true));
    return null;
  },
});
