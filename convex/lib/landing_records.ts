import type { QueryCtx, MutationCtx, Id, Doc } from './functions';
import { cleanSubdomain, fail } from './validation';
import { liveSale } from './sale';
import { findLanguage } from '../../shared/languages.js';

// What leads to an offer's checkout: its quiz, and a custom landing (pasted HTML) per language.
export type LandingKind = Doc<'landings'>['kind'];
type Market = Pick<Doc<'stores'>, 'offerId' | 'language'>;

export const offerRows = (ctx: QueryCtx, offerId: Id<'offers'>) => ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
// The row of a kind a store shows: the offer's quiz, or the custom landing of its language.
const pick = (rows: Doc<'landings'>[], kind: LandingKind, language: string) => rows.find(row => row.kind === kind && (kind !== 'custom' || row.language === language)) ?? null;
export async function forOffer(ctx: QueryCtx, store: Market, kind: LandingKind) {
  return pick(await offerRows(ctx, store.offerId), kind, store.language);
}
export async function forStore(ctx: QueryCtx, storeId: Id<'stores'>, kind: LandingKind) {
  const store = await ctx.db.get(storeId);
  return store ? await forOffer(ctx, store, kind) : null;
}
// Whether buyers can open it.
export const isLive = (row: Doc<'landings'>) => Boolean(row.kind === 'custom' ? row.customPublicationId : row.publicationId);

export async function publicStore(ctx: QueryCtx, subdomain: string) {
  return await ctx.db.query('stores').withIndex('by_subdomain', q => q.eq('subdomain', subdomain.toLowerCase())).first();
}
// What a store's address shows, among what its offer has published: the custom landing of the
// store's language, the quiz or, with neither, a checkout the seller opened on its own (which
// has no row: `landing` is null).
export function homeOf(rows: Doc<'landings'>[], store: Pick<Doc<'stores'>, 'language' | 'directCheckout'>) {
  const custom = pick(rows, 'custom', store.language);
  if (custom && isLive(custom)) return { landing: custom, home: 'custom' as const };
  const quiz = pick(rows, 'quiz', store.language);
  if (quiz && isLive(quiz)) return { landing: quiz, home: 'quiz' as const };
  return store.directCheckout ? { landing: null, home: 'checkout' as const } : null;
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
// The quiz is written in the offer's language, from a store that sells in it. The other stores
// show it translated.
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

// The address is the store's, edited from its settings (`stores.setSubdomain`); the quiz and the
// custom landing are saved without one. A save that names an address may give it to a store
// that still has none; a different one is rejected.
export async function resolveAddress(ctx: MutationCtx, storeId: Id<'stores'>, requested?: string) {
  const store = await ctx.db.get(storeId);
  if (!store) fail('Tienda no disponible.');
  if (!store.subdomain) return requested?.trim() ? await setAddress(ctx, storeId, requested) : undefined;
  if (requested !== undefined && requested.trim() && cleanSubdomain(requested) !== store.subdomain) fail('El subdominio solo se puede cambiar desde Configuración.');
  return store.subdomain;
}
