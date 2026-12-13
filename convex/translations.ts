import { v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalAction, internalMutation, internalQuery, mutation, query, type Doc, type Id, type MutationCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { translateTexts } from './lib/translator';
import { cleanText, cleanUrl, fail } from './lib/validation';
import { storeLanguage as language } from './schema';
import { keepsMarkers } from '../shared/translate.js';
import { videoSource } from '../shared/post-purchase.js';
import { sourceKey } from '../shared/localize.js';
import { offerSources, pendingFor, translationOf, type PendingProduct, type ProductField } from './lib/localize';
import { previousCopies, queueProducts } from './lib/product_texts';
import { pendingProductFields, PRODUCT_TEXT_FIELDS } from '../shared/product-copy.js';

// An offer's checkout, downsell and products are written in one language. Every other language
// its stores sell in has a translation: one text per text of the original, found by its hash.
// Opening a store in a new language fills it; editing the original leaves only the new texts
// pending. A quiz is not part of it: each market has its own (quizzes.ts).
type Language = typeof language.type;

async function loadOffer(ctx: { db: MutationCtx['db'] } | any, offerId: Id<'offers'>): Promise<Doc<'offers'>> {
  const offer = await ctx.db.get(offerId);
  if (!offer) fail('La oferta ya no existe.');
  return offer;
}

// The translation of an offer into a language, created empty the first time it is written to.
async function rowFor(ctx: MutationCtx, offer: Doc<'offers'>, target: Language) {
  if (target === offer.sourceLanguage) fail('Ese es el idioma original de la oferta: no se traduce.');
  const row = await ctx.db.query('translations').withIndex('by_offer_language', q => q.eq('offerId', offer._id).eq('language', target)).unique();
  return row ?? (await ctx.db.get(await ctx.db.insert('translations', { offerId: offer._id, language: target, texts: [], media: [] })))!;
}

// Every language the offer sells in besides its own, with what each still lacks.
export const status = query({
  args: { offerId: v.id('offers') },
  handler: async (ctx, { offerId }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) return null;
    const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
    const languages = [...new Set(stores.map(store => store.language))].filter(code => code !== offer.sourceLanguage);
    const sources = await offerSources(ctx, offer);
    return {
      sourceLanguage: offer.sourceLanguage,
      languages: await Promise.all(languages.map(async code => {
        const pending = await pendingFor(ctx, offer, code, sources);
        // `pending` is everything left to translate; `pendingProducts`, how many of those are products.
        return { language: code, texts: pending.total, pending: pending.texts.length + pending.products.length, pendingProducts: pending.products.length, stores: stores.filter(store => store.language === code).length };
      })),
    };
  },
});

// The original next to its translation, for the review table: every text and every image,
// video or link of the offer. `text` and `url` are absent where the language shows the original.
export const list = query({
  args: { offerId: v.id('offers'), language },
  handler: async (ctx, { offerId, language: target }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer || target === offer.sourceLanguage) return null;
    const row = await ctx.db.query('translations').withIndex('by_offer_language', q => q.eq('offerId', offerId).eq('language', target)).unique();
    const saved = new Map((row?.texts ?? []).map(entry => [entry.key, entry]));
    const media = (await translationOf(ctx, offer, target))?.media ?? new Map<string, string>();
    const sources = await offerSources(ctx, offer);
    return {
      // The products whose name or description this language still lacks: their texts are edited in each product.
      products: (await pendingFor(ctx, offer, target, sources)).products.map(({ productId, name, description }) => ({ productId, text: name ?? description ?? '' })),
      texts: [...sources.texts].map(([key, source]) => ({ key, source, text: saved.get(key)?.text, manual: Boolean(saved.get(key)?.manual) })),
      media: [...sources.media].map(([key, source]) => ({ key, source: source.url, kind: source.kind, url: media.get(key) })),
    };
  },
});

// A translation the seller writes. It is kept as theirs: translating again never replaces it.
// An empty text removes it, and the text counts as pending again.
export const saveText = mutation({
  args: { offerId: v.id('offers'), language, key: v.string(), text: v.string() },
  handler: async (ctx, { offerId, language: target, key, text }) => {
    await requireAdmin(ctx);
    const offer = await loadOffer(ctx, offerId);
    const source = (await offerSources(ctx, offer)).texts.get(key);
    if (source === undefined) fail('Ese texto ya no está en la oferta. Recargá la página.');
    const value = cleanText(text, 'Traducción', 6000);
    if (value && !keepsMarkers(source, value)) fail('La traducción tiene que conservar los marcadores entre llaves del original, como {nombre}.');
    const row = await rowFor(ctx, offer, target);
    const texts = row.texts.filter(entry => entry.key !== key);
    await ctx.db.patch(row._id, { texts: value ? [...texts, { key, text: value, manual: true }] : texts });
    return null;
  },
});

// The image, video or link a language shows in place of one of the original. Empty: the original.
export const setMedia = mutation({
  args: { offerId: v.id('offers'), language, key: v.string(), url: v.string() },
  handler: async (ctx, { offerId, language: target, key, url }) => {
    await requireAdmin(ctx);
    const offer = await loadOffer(ctx, offerId);
    const sources = await offerSources(ctx, offer);
    const original = sources.media.get(key);
    if (!original) fail('Ese medio ya no está en la oferta. Recargá la página.');
    const value = cleanUrl(url, 'Medio');
    // The same rules the original passed when it was saved.
    if (value && !value.startsWith('https://')) fail('Medio: usá un link que empiece con https://.');
    if (value && original.kind === 'video' && !videoSource(value)) fail('Video: usá un link de YouTube, Vimeo o un video subido.');
    const row = await rowFor(ctx, offer, target);
    // Entries of images, videos and links the offer no longer has go with this save.
    const media = row.media.filter(entry => entry.key !== key && sources.media.has(entry.key));
    await ctx.db.patch(row._id, { media: value ? [...media, { key, url: value }] : media });
    return null;
  },
});

export const pending = internalQuery({
  args: { offerId: v.id('offers'), language, checkoutOnly: v.optional(v.boolean()) },
  handler: async (ctx, { offerId, language: target, checkoutOnly }) => {
    await requireAdmin(ctx);
    const offer = await loadOffer(ctx, offerId);
    const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
    if (!stores.some(store => store.language === target)) fail('La oferta no tiene ningún mercado en ese idioma.');
    const sources = await offerSources(ctx, offer, checkoutOnly);
    const todo = await pendingFor(ctx, offer, target, sources);
    return { ...todo, postPurchase: todo.texts.filter(text => sources.postPurchase?.has(text)) };
  },
});

const productFields = Object.fromEntries(PRODUCT_TEXT_FIELDS.map(field => [field, v.optional(v.string())]));
export const savePending = internalMutation({
  args: {
    offerId: v.id('offers'), language,
    texts: v.array(v.object({ key: v.string(), text: v.string() })),
    // Each product text with the original it was translated from (`source`).
    products: v.array(v.object({ productId: v.id('products'), ...productFields, source: v.object(productFields) })),
  },
  handler: async (ctx, { offerId, language: target, texts, products }) => {
    await requireAdmin(ctx);
    const offer = await loadOffer(ctx, offerId);
    const row = await rowFor(ctx, offer, target);
    // The translation holds one entry per text the offer has now, draft or live: the ones of
    // texts that were rewritten or removed go, so it never outgrows the offer. What the seller
    // wrote in the meantime stays, and so does anything translated since this started.
    const current = (await offerSources(ctx, offer)).texts;
    const kept = row.texts.filter(entry => current.has(entry.key));
    const taken = new Set(kept.map(entry => entry.key));
    await ctx.db.patch(row._id, { texts: [...kept, ...texts.filter(entry => current.has(entry.key) && !taken.has(entry.key))] });
    await applyProducts(ctx, offerId, target, products);
    return null;
  },
});

type Answer = PendingProduct & { source: Partial<Record<ProductField, string>> };

// Update the two fields atomically. A partial, obsolete or invalid response leaves the
// previous version on sale and the current revision pending for a retry.
async function applyProducts(ctx: MutationCtx, offerId: Id<'offers'>, target: Language, answers: Answer[]) {
  for (const { productId, source, ...translated } of answers) {
    const product = await ctx.db.get(productId);
    if (!product || product.offerId !== offerId) continue;
    const missing = pendingProductFields(product, target) as [ProductField, string][];
    if (!missing.length || !missing.every(([field, original]) => {
      const text = translated[field];
      return source[field] === original && text?.trim() && text.length <= (field === 'name' ? 120 : 2000) && keepsMarkers(original, text);
    })) continue;
    const own = product.texts?.[target];
    const next = { ...own, source: { ...own?.source } };
    for (const [field, original] of missing) {
      next[field] = translated[field]!.trim();
      next.source[field] = original;
    }
    const texts = { ...product.texts, [target]: next };
    const previousTexts = previousCopies(product, { ...product, texts });
    const remaining = [];
    for (const id of product.pendingBonusStores ?? []) {
      const market = await ctx.db.get(id);
      if (market && market.language !== target) remaining.push(id);
    }
    await ctx.db.patch(productId, { texts, previousTexts, pendingBonusStores: remaining.length ? remaining : undefined });
  }
}

// Preflight for markets created before automatic translation. The default is a read-only
// report. Running with schedule=true is safe to repeat, and never publishes an offer draft.
export const prepareExisting = internalMutation({
  args: { offerId: v.id('offers'), schedule: v.optional(v.boolean()) },
  handler: async (ctx, { offerId, schedule }) => {
    const offer = await ctx.db.get(offerId);
    if (!offer) fail('La oferta ya no existe.');
    const markets = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
    const pending = [];
    for (const { language } of markets) {
      const work = await pendingFor(ctx, offer, language, { texts: new Map(), media: new Map() });
      if (work.products.length) pending.push({ language, productIds: work.products.map(item => item.productId) });
    }
    if (schedule && pending.length) await queueProducts(ctx, offer);
    return pending;
  },
});

// Scheduled by the authenticated product/market mutations. These internal functions can
// only refresh the outstanding product fields, never edit offer content or manual reviews.
const jobArgs = { offerId: v.id('offers'), language };
export const productWork = internalQuery({
  args: jobArgs,
  handler: async (ctx, { offerId, language: target }) => {
    const offer = await ctx.db.get(offerId);
    if (!offer || !(await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId))
      .filter(q => q.eq(q.field('language'), target)).first())) return [];
    return (await pendingFor(ctx, offer, target, { texts: new Map(), media: new Map() })).products;
  },
});

export const applyProductWork = internalMutation({
  args: { ...jobArgs, products: v.array(v.object({ productId: v.id('products'), ...productFields, source: v.object(productFields) })) },
  handler: async (ctx, { offerId, language: target, products }) => {
    await applyProducts(ctx, offerId, target, products);
  },
});

export const translateProducts = internalAction({
  args: jobArgs,
  handler: async (ctx, args): Promise<void> => {
    const products: PendingProduct[] = await ctx.runQuery(internal.translations.productWork, args);
    if (!products.length) return;
    const titles = new Set(products.flatMap(product => product.name ? [product.name] : []));
    const fields = PRODUCT_TEXT_FIELDS as ProductField[];
    const originals = products.flatMap(product => fields.flatMap(field => product[field] ? [product[field]!] : []));
    const results = await translateTexts(originals, args.language, titles);
    const answers = new Map(originals.map((value, i) => [value, results[i]]));
    await ctx.runMutation(internal.translations.applyProductWork, {
      ...args, products: products.map(({ productId, ...source }) => ({
        productId, source, ...Object.fromEntries(fields.flatMap(field => {
          const text = source[field] && answers.get(source[field]!);
          return typeof text === 'string' && text.trim() ? [[field, text.trim()]] : [];
        })),
      })),
    });
  },
});

// Translates what a language still lacks: the texts of the checkout and the downsell without a
// translation, and the names and descriptions of the products. What is already
// translated, by the model or by the seller, is not sent again. `kept` counts the texts that
// stay as written because the model changed their {markers}; a text the model left out of its
// answer is not saved at all, so it stays pending for the next run.
export const translatePending = action({
  args: { offerId: v.id('offers'), language, checkoutOnly: v.optional(v.boolean()) },
  handler: async (ctx, { offerId, language: target, checkoutOnly }): Promise<{ translated: number; kept: number }> => {
    await requireAdmin(ctx);
    const todo: { texts: string[]; products: PendingProduct[]; postPurchase: string[] } = await ctx.runQuery(internal.translations.pending, { offerId, language: target, checkoutOnly });
    const fields = PRODUCT_TEXT_FIELDS as ProductField[];
    const names = todo.products.flatMap(product => product.name ? [product.name] : []);
    const sources = [...todo.texts, ...todo.products.flatMap(product => fields.flatMap(field => product[field] ? [product[field]!] : []))];
    if (sources.length === 0) return { translated: 0, kept: 0 };
    if (sources.length > 4000) fail('Hay demasiados textos para traducir de una vez.');
    const results = await translateTexts(sources, target, new Set(names));
    let kept = 0, translated = 0;
    const answers = new Map<string, string>();
    const invalid = new Set<string>();
    const postPurchase = new Set(todo.postPurchase);
    sources.forEach((source, index) => {
      const candidate = results[index];
      if (typeof candidate !== 'string' || !candidate.trim()) return;
      if (keepsMarkers(source, candidate)) { translated += 1; answers.set(source, candidate.trim()); }
      else {
        kept += 1;
        invalid.add(source);
        // Never count the original as a translation of a post-purchase text, even
        // during the full translation run that opens a market.
        if (!checkoutOnly && !postPurchase.has(source)) answers.set(source, source);
      }
    });
    await ctx.runMutation(internal.translations.savePending, {
      offerId, language: target,
      texts: todo.texts.flatMap(source => answers.has(source) ? [{ key: sourceKey(source), text: answers.get(source)! }] : []),
      products: todo.products.map(({ productId, ...source }) => ({
        productId, source,
        ...Object.fromEntries(fields.flatMap(field => source[field] && !invalid.has(source[field]!) && answers.has(source[field]!) ? [[field, answers.get(source[field]!)]] : [])),
      })),
    });
    return { translated, kept };
  },
});
