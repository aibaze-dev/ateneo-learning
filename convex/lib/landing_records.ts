import type { QueryCtx, MutationCtx, Id, Doc } from './functions';
import { cleanSubdomain, fail } from './validation';
import { liveSale } from './sale';
import { localized, translationOf } from './localize';
import { EMPTY_CONTENT } from '../../src/templates/content.js';
import { createQuizTemplate } from '../../shared/quiz.js';
import { customLandingColor, purchaseAccent, withPurchase } from '../../shared/purchase-content.js';
import { findLanguage } from '../../shared/languages.js';
import { NOTICE_REGION_BY_LANGUAGE } from '../../shared/landing-copy.js';
export type LandingType = 'classic' | 'quiz' | 'custom';
type Store = Pick<Doc<'stores'>, '_id' | 'offerId' | 'language'>;
type PurchaseOwner = Pick<Store, 'offerId' | 'language'>;
type Content = NonNullable<Doc<'offers'>['purchaseDraft']>;
// An offer has one classic row, one quiz row and a custom row per language. Any template that
// is neither quiz nor custom is the classic landing.
export const landingType = (row: Pick<Doc<'landings'>, 'template'>): LandingType => row.template === 'quiz' || row.template === 'custom' ? row.template : 'classic';
export const isClassic = (row: Pick<Doc<'landings'>, 'template'>) => landingType(row) === 'classic';
export const offerRows = (ctx: QueryCtx, offerId: Id<'offers'>) => ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
// The landing of a type a store shows: the offer's classic or quiz, or the custom one of its language.
const pick = (rows: Doc<'landings'>[], type: LandingType, language: string) => rows.find(row => landingType(row) === type && (type !== 'custom' || row.language === language)) ?? null;
export async function forOffer(ctx: QueryCtx, store: PurchaseOwner, type: LandingType = 'classic') {
  return pick(await offerRows(ctx, store.offerId), type, store.language);
}
export async function forStore(ctx: QueryCtx, storeId: Id<'stores'>, type: LandingType = 'classic') {
  const store = await ctx.db.get(storeId);
  return store ? await forOffer(ctx, store, type) : null;
}
export const isLiveSales = (row: Doc<'landings'>) => landingType(row) === 'custom' ? Boolean(row.customPublicationId) : isClassic(row) && Boolean(row.published);
// Takes a classic or custom landing off the address and keeps its draft. A custom landing's
// live HTML goes with it unless it is also the draft; the quiz's publication is never touched.
export async function takeDownSales(ctx: MutationCtx, row: Doc<'landings'>) {
  if (landingType(row) === 'custom') {
    if (row.customPublicationId && row.customPublicationId !== row.customDraftId) await ctx.db.delete(row.customPublicationId);
    await ctx.db.patch(row._id, { customPublicationId: undefined, customPublicationColor: undefined, publishedAt: undefined });
  } else await ctx.db.patch(row._id, { published: undefined, publishedAt: undefined });
}
export async function publicStore(ctx: QueryCtx, subdomain: string) {
  return await ctx.db.query('stores').withIndex('by_subdomain', q => q.eq('subdomain', subdomain.toLowerCase())).first();
}
// What a store's address shows, among what its offer has published: the custom landing of the
// store's language (pasted HTML replaces the classic one in that language), the classic
// landing, the quiz or, with none, a checkout the seller opened on its own.
export function homeOf(rows: Doc<'landings'>[], store: Pick<Doc<'stores'>, 'language' | 'directCheckout'>) {
  const custom = pick(rows, 'custom', store.language);
  if (custom?.customPublicationId) return { landing: custom, home: 'custom' as const };
  const classic = pick(rows, 'classic', store.language);
  if (classic?.published) return { landing: classic, home: 'landing' as const };
  const quiz = pick(rows, 'quiz', store.language);
  if (quiz?.publicationId) return { landing: quiz, home: 'quiz' as const };
  // Orders keep a landing ID: the checkout on its own uses the classic or quiz row, never the
  // custom one (stores.setDirectCheckout creates a classic draft row when there is none).
  const draft = store.directCheckout ? classic ?? quiz : null;
  return draft ? { landing: draft, home: 'checkout' as const } : null;
}
// A store that is selling (lib/sale.ts isSelling) does so through what its offer published; one
// that is paused or still lacks something is not public.
// The active store at an address that has something to show, without resolving what it sells:
// enough to count who is on it (visits, presence), which runs far more often than a sale.
export async function liveStore(ctx: QueryCtx, subdomain: string) {
  const store = await publicStore(ctx, subdomain);
  if (!store || store.status !== 'active') return null;
  return homeOf(await offerRows(ctx, store.offerId), store) ? store : null;
}
export async function checkoutRecord(ctx: QueryCtx, subdomain: string) {
  const store = await liveSale(ctx, await publicStore(ctx, subdomain));
  if (!store) return null;
  const shown = homeOf(await offerRows(ctx, store.offerId), store);
  return shown && { store, ...shown };
}
// The purchase texts as saved, in the offer's language, with the color of the landing draft
// they were copied from.
export async function storedPurchase(ctx: QueryCtx, store: PurchaseOwner, draft = false) {
  const offer = await ctx.db.get(store.offerId);
  const saved = draft ? offer?.purchaseDraft ?? offer?.purchasePublished : offer?.purchasePublished;
  const classic = saved ? null : await forOffer(ctx, store);
  // No region for the purchase notices: it follows the language of the store that shows them.
  const { noticeRegion: _region, ...activity } = EMPTY_CONTENT.activity;
  const empty = { ...EMPTY_CONTENT, activity, promotion: { ...EMPTY_CONTENT.promotion, enabled: false }, guarantee: { ...EMPTY_CONTENT.guarantee, enabled: false } } as Content;
  return saved ?? classic?.published ?? empty;
}
// Without a published landing the quiz is what sells: checkout, popups, /gracias and emails
// take its main color instead of the one of a landing nobody sees.
async function quizAccent(ctx: QueryCtx, rows: Doc<'landings'>[], store: Store, draft: boolean) {
  if (rows.some(row => isClassic(row) && row.published)) return null;
  const quiz = pick(rows, 'quiz', store.language);
  const live = quiz?.publicationId ? (await ctx.db.get(quiz.publicationId))?.content : null;
  const shown = draft ? quiz?.quizDraft ?? live : live;
  if (!shown) return null;
  const color = shown.identity?.color;
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : createQuizTemplate('').identity.color;
}
// A content of the offer as a store shows it: in the store's language. The example purchase
// notices of a store in another language come from where that language is spoken; the region
// saved with the content is the one of the offer's own.
export async function inStoreLanguage<T>(ctx: QueryCtx, store: Store, document: T, quiz = false): Promise<T> {
  const offer = await ctx.db.get(store.offerId);
  if (!offer || !document || store.language === offer.sourceLanguage) return document;
  const shown = localized(document, await translationOf(ctx, offer, store.language), quiz) as T & { activity?: { noticeRegion?: string } };
  return shown.activity ? { ...shown, activity: { ...shown.activity, noticeRegion: NOTICE_REGION_BY_LANGUAGE[store.language] } } : shown;
}
// The colors custom landings give the purchase pages of a store: `own`, sent with the custom
// landing of its language, and `original`, sent with the one of the offer's original market
// (null in that market itself). A market opened later has no landing or no color of its own:
// it is painted like the original one until its own landing sends a color.
export async function customColors(ctx: QueryCtx, rows: Doc<'landings'>[], store: Store, draft = false) {
  const classicLive = rows.some(row => isClassic(row) && row.published);
  const sent = (language: string): string | null => customLandingColor(pick(rows, 'custom', language), { draft, classicLive });
  const source = (await ctx.db.get(store.offerId))?.sourceLanguage;
  return { own: sent(store.language), original: source && source !== store.language ? sent(source) : null };
}
// What the purchase pages of a store show: the offer's saved texts in the store's language,
// painted with the checkout's color (its own, the one sent with the custom landing the store shows
// or with the original market's, the quiz's without a published landing, or the classic landing's).
export async function purchaseContent(ctx: QueryCtx, store: Store, draft = false) {
  const content = await inStoreLanguage(ctx, store, await storedPurchase(ctx, store, draft));
  const rows = await offerRows(ctx, store.offerId);
  const custom = await customColors(ctx, rows, store, draft);
  const { accentColor, source } = purchaseAccent({ own: content.purchaseStyle?.accentColor, customColor: custom.own ?? custom.original, quizColor: await quizAccent(ctx, rows, store, draft), landingAccent: content.style.accentColor });
  // The landing's own button color goes with its accent: it does not follow another one.
  return source === 'landing' ? content : { ...content, style: { ...content.style, accentColor, buttonColor: '' } };
}
// The checkout, /oferta and /gracias show the texts published here, whichever experience leads to them.
export async function publishPurchase(ctx: MutationCtx, store: PurchaseOwner) {
  const offer = await ctx.db.get(store.offerId);
  if (!offer) return;
  const classic = await forOffer(ctx, store);
  // With nothing saved to publish, the texts already live stay: the defaults never replace them.
  const saved = offer.purchaseDraft;
  if (!saved && offer.purchasePublished) return;
  const draft = saved ?? await storedPurchase(ctx, store, true);
  // What belongs to the landing stays as the landing published it: its draft does not go live from here.
  await ctx.db.patch(offer._id, { purchasePublished: classic?.published ? withPurchase(classic.published, draft) : draft });
}
// The landing, the quiz and the checkout are written in the offer's language, from a store that
// sells in it. The other stores show them translated.
export async function sourceStore(ctx: QueryCtx, storeId: Id<'stores'>) {
  const store = await ctx.db.get(storeId);
  const offer = store && await ctx.db.get(store.offerId);
  if (!store || !offer) fail('La tienda ya no existe.');
  if (store.language !== offer.sourceLanguage) fail(`Este contenido se edita desde una tienda en ${findLanguage(offer.sourceLanguage)?.name.toLowerCase() ?? offer.sourceLanguage}, el idioma original de la oferta. Esta tienda lo muestra traducido.`);
  return { store, offer };
}
export async function setAddress(ctx: MutationCtx, storeId: Id<'stores'>, address: string) {
  const subdomain = cleanSubdomain(address);
  const taken = await publicStore(ctx, subdomain);
  if (taken && taken._id !== storeId) fail('Subdominio: ya lo usa otra tienda.');
  await ctx.db.patch(storeId, { subdomain });
  return subdomain;
}

// The address is the store's, edited from its settings (`stores.setSubdomain`); the landing and
// the quiz are the offer's and are saved without one. A save that names an address may give it
// to a store that still has none; a different one is rejected.
export async function resolveAddress(ctx: MutationCtx, storeId: Id<'stores'>, requested?: string) {
  const store = await ctx.db.get(storeId);
  if (!store) fail('Tienda no disponible.');
  if (!store.subdomain) return requested?.trim() ? await setAddress(ctx, storeId, requested) : undefined;
  if (requested !== undefined && requested.trim() && cleanSubdomain(requested) !== store.subdomain) fail('El subdominio solo se puede cambiar desde Configuración.');
  return store.subdomain;
}
