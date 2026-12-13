import { offeredIn } from './product_texts';
import type { Doc, Id, QueryCtx } from './functions';
import { collectMedia, followsLanguage, localize, localizeContent, sourceKey, sourceTexts } from '../../shared/localize.js';
import { DOWNSELL_TEXT_KEYS } from '../../shared/purchase-copy.js';
import { PURCHASE_KEYS } from '../../shared/purchase-content.js';
import { pendingProductFields } from '../../shared/product-copy.js';

type Language = Doc<'stores'>['language'];
export type Translation = { texts: Map<string, string>; media: Map<string, string>; source: Language };
export type ProductField = 'name' | 'description';
export type PendingProduct = { productId: Id<'products'> } & Partial<Record<ProductField, string>>;
const DOWNSELL_KEYS = DOWNSELL_TEXT_KEYS as (keyof NonNullable<Doc<'offers'>['downsell']>)[];

// The popup and page texts of an offer's downsell, as a part of the content (`backPopup`).
export const downsellTexts = (downsell: NonNullable<Doc<'offers'>['downsell']>) => Object.fromEntries(DOWNSELL_KEYS.map(key => [key, downsell[key]]));

// What an offer says in `language`: null in its own language, where nothing is replaced.
export async function translationOf(ctx: QueryCtx, offer: Doc<'offers'>, language: Language): Promise<Translation | null> {
  if (language === offer.sourceLanguage) return null;
  const row = await ctx.db.query('translations').withIndex('by_offer_language', q => q.eq('offerId', offer._id).eq('language', language)).unique();
  return { texts: new Map((row?.texts ?? []).map(entry => [entry.key, entry.text])), media: new Map((row?.media ?? []).map(entry => [entry.key, entry.url])), source: offer.sourceLanguage };
}

// A document of the offer in the language of a translation. `quiz`: every text of it is the seller's.
export const localized = <T>(document: T, translation: Translation | null, quiz = false): T =>
  translation ? (quiz ? localize(document, translation) : localizeContent(document, translation)) : document;

// The classic landing's own parts: its copy of the checkout's is never shown (the checkout
// reads the offer's purchase texts), so it is not worth a translation.
const landingParts = (content: Record<string, unknown> | undefined) => content && Object.fromEntries(Object.entries(content).filter(([key]) => !PURCHASE_KEYS.includes(key)));

// Checkout renders the guarantee from the catalog and the number of days.
// Only the landing itself displays its written conditions.
// A checkout snapshot can also contain a complete old landing.
function purchaseParts(content: Doc<'offers'>['purchaseDraft']) {
  return content && Object.fromEntries(Object.entries(content).filter(([key]) =>
    ['postPurchaseBenefits', 'postPurchaseVideo', 'footer'].includes(key)));
}

// Everything an offer says, in its own language: each document that is being edited or is live.
async function offerDocuments(ctx: QueryCtx, offer: Doc<'offers'>) {
  const rows = await ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offer._id)).collect();
  const contents: unknown[] = [purchaseParts(offer.purchaseDraft), purchaseParts(offer.purchasePublished)];
  const quizzes: unknown[] = [];
  for (const row of rows) {
    if (row.template === 'custom') continue;
    if (row.template === 'quiz') {
      quizzes.push(row.quizDraft);
      if (row.publicationId) quizzes.push((await ctx.db.get(row.publicationId))?.content);
    } else contents.push(landingParts(row.draft), landingParts(row.published));
  }
  const downsell = offer.downsell && { backPopup: downsellTexts(offer.downsell), videoUrl: offer.downsell.videoUrl };
  return { contents: [...contents, downsell].filter(Boolean), quizzes: quizzes.filter(Boolean) };
}

export type Sources = { postPurchase?: Set<string>; texts: Map<string, string>; media: Map<string, { url: string; kind: 'image' | 'video' | 'link' }> };
// The texts of an offer a translation has to cover, each once, and its images, videos and links.
export async function offerSources(ctx: QueryCtx, offer: Doc<'offers'>, checkoutOnly = false): Promise<Sources> {
  const { contents, quizzes } = checkoutOnly
    ? { contents: [purchaseParts(offer.purchaseDraft)].filter(Boolean), quizzes: [] }
    : await offerDocuments(ctx, offer);
  const skip = followsLanguage(offer.sourceLanguage);
  const sources: Sources = { texts: new Map(), media: new Map() };
  const add = (document: unknown, filter?: typeof skip) => {
    for (const { text, path } of sourceTexts(document, filter)) {
      sources.texts.set(sourceKey(text.trim()), text.trim());
      if (path[0] === 'postPurchaseBenefits' || path[0] === 'postPurchaseVideo') {
        (sources.postPurchase ??= new Set()).add(text.trim());
      }
    }
    for (const { url, kind } of collectMedia(document)) sources.media.set(sourceKey(url), { url, kind });
  };
  for (const content of contents) add(content, skip);
  for (const quiz of quizzes) add(quiz);
  return sources;
}

// What a language still lacks: the texts without a translation, and the product texts that are
// missing in it or were translated from an original that changed since. A text the seller wrote
// for that language is theirs and is never asked for again. `sources`: the offer's, when the
// caller already has them (one read for every language).
export async function pendingFor(ctx: QueryCtx, offer: Doc<'offers'>, language: Language, sources?: Sources, catalog?: { stores: Doc<'stores'>[]; products: Doc<'products'>[] }) {
  if (language === offer.sourceLanguage) return { texts: [] as string[], products: [] as PendingProduct[], total: 0 };
  const translation = await translationOf(ctx, offer, language);
  const all = sources ?? await offerSources(ctx, offer);
  const texts = [...all.texts].filter(([key]) => !translation?.texts.has(key)).map(([, text]) => text);
  const markets = catalog ? catalog.stores.filter(store => store.language === language) : await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offer._id))
    .filter(q => q.eq(q.field('language'), language)).collect();
  const available = catalog?.products ?? await ctx.db.query('products').withIndex('by_offer', q => q.eq('offerId', offer._id)).collect();
  const products = available.flatMap(product => {
    if (!markets.some(market => offeredIn(product, market, offer))) return [];
    const missing = Object.fromEntries(pendingProductFields(product, language));
    return Object.keys(missing).length ? [{ productId: product._id, ...missing } as PendingProduct] : [];
  });
  return { texts, products, total: all.texts.size };
}
