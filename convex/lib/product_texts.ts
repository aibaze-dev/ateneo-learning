import type { Doc, MutationCtx } from './functions';
import { internal } from '../_generated/api';
import { pendingProductFields, storeProductCopy, storeProductCover } from '../../shared/product-copy.js';
import { cleanText, fail } from './validation';
import { STORE_LANGUAGE_CODES } from '../../shared/languages.js';
import type { productTexts } from '../schema';

type Language = typeof STORE_LANGUAGE_CODES[number];
type Texts = typeof productTexts.type;

// Merge only the fields the seller edited into the latest translation in this mutation.
// Older forms submit a full snapshot. Without the matching original they cannot
// safely replace an automatically translated field.
export function editedProductTexts(saved?: Texts, changes?: Texts, snapshot?: Texts) {
  if (!changes && !snapshot) return undefined;
  const result = { ...(changes ? saved : snapshot) };
  for (const code of STORE_LANGUAGE_CODES) {
    const before = saved?.[code];
    if (changes) {
      if (changes[code]) result[code] = { ...before, ...changes[code] };
    } else if (before?.source) {
      for (const field of ['name', 'description'] as const) {
        if (before.source[field] !== undefined && before.source[field] !== snapshot?.[code]?.source?.[field]) {
          result[code] = { ...result[code], [field]: before[field] };
        }
      }
    }
  }
  return result;
}

// Product form: keeps only the written texts of each store language. `saved` are the product's
// texts before this save: a translation the form sends back unchanged stays tied to its
// original (`source`), and one the seller rewrote becomes theirs. `original` is the offer's
// language: its texts are the product's own name and description, never an entry here.
export function cleanProductTexts(texts: Texts, saved?: Texts, original?: Language) {
  const result: Record<string, NonNullable<Texts[Language]>> = {};
  for (const code of Object.keys(texts)) {
    if (!(STORE_LANGUAGE_CODES as readonly string[]).includes(code)) fail('Textos por idioma: idioma no disponible.');
    if (code === original) continue;
    const text = texts[code as Language], before = saved?.[code as Language];
    const name = cleanText(text?.name ?? '', 'Nombre por idioma', 120);
    const description = cleanText(text?.description ?? '', 'Descripción por idioma', 2000);
    const source = {
      ...(name && before?.name === name && before.source?.name !== undefined ? { name: before.source.name } : {}),
      ...(description && before?.description === description && before.source?.description !== undefined ? { description: before.source.description } : {}),
    };
    if (name || description) result[code] = { ...(name && { name }), ...(description && { description }), ...(Object.keys(source).length ? { source } : {}) };
  }
  return result as Texts;
}

// Keep one complete version per affected language, even when a manual field is cleared or
// a description is added to a product that only had a name. Never mix two revisions.
export function previousCopies(before: Doc<'products'>, after: Doc<'products'>) {
  const copies = { ...before.previousTexts };
  for (const code of STORE_LANGUAGE_CODES) {
    if (!pendingProductFields(after, code).length) delete copies[code];
    else if (!copies[code] && !pendingProductFields(before, code).length) {
      copies[code] = { ...storeProductCopy(before, code), coverUrl: storeProductCover(before, code) };
    }
  }
  return Object.keys(copies).length ? copies : undefined;
}

// Do not spend a translation on an extra a market doesn't sell.
export function offeredIn(product: Doc<'products'>, market: Doc<'stores'>, offer: Doc<'offers'>) {
  if (product.role === 'main' || product.role === 'bonus') return true;
  if (product.role === 'post_purchase' && !offer.postPurchase.enabled) return false;
  return market.prices.some(row => row.productId === product._id && row.price);
}

// A scheduled job rechecks pending fields when it runs. Opening a market also translates
// synchronously in the panel, so give that request time to finish before the fallback.
export async function queueProducts(ctx: MutationCtx, offer: Doc<'offers'>, target?: Language, delay = 1000) {
  const markets = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offer._id)).collect();
  const products = await ctx.db.query('products').withIndex('by_offer', q => q.eq('offerId', offer._id)).collect();
  for (const market of markets) {
    const { language, _id, productTranslationJob } = market;
    if (language === offer.sourceLanguage || (target && target !== language)) continue;
    if (!products.some(product => offeredIn(product, market, offer) && pendingProductFields(product, language).length)) continue;
    // Rapid edits share a queued job. Once it starts, a later edit gets a new one.
    const queued = productTranslationJob && await ctx.db.system.get(productTranslationJob);
    if (queued?.state.kind === 'pending') {
      if (queued.scheduledTime <= Date.now() + delay) continue;
      await ctx.scheduler.cancel(queued._id);
    }
    const job = await ctx.scheduler.runAfter(delay, internal.translations.translateProducts, { offerId: offer._id, language });
    await ctx.db.patch(_id, { productTranslationJob: job });
  }
}
