import type { QueryCtx, Id, Doc } from './functions';
import { publicStore } from './address';
import { liveSale } from './sale';

// What leads to an offer's checkout in each market: the quiz and the custom landing (pasted
// HTML) of that market's language.
export type LandingKind = Doc<'landings'>['kind'];
type Market = Pick<Doc<'stores'>, 'offerId' | 'language'>;

export const offerRows = (ctx: QueryCtx, offerId: Id<'offers'>) => ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
// The row of a kind a store shows: the one of its language.
const pick = (rows: Doc<'landings'>[], kind: LandingKind, language: string) => rows.find(row => row.kind === kind && row.language === language) ?? null;
export async function forOffer(ctx: QueryCtx, store: Market, kind: LandingKind) {
  return pick(await offerRows(ctx, store.offerId), kind, store.language);
}
export async function forStore(ctx: QueryCtx, storeId: Id<'stores'>, kind: LandingKind) {
  const store = await ctx.db.get(storeId);
  return store ? await forOffer(ctx, store, kind) : null;
}
// Whether buyers can open it.
export const isLive = (row: Doc<'landings'>) => Boolean(row.kind === 'custom' ? row.customPublicationId : row.publicationId);

// What a store's address shows, among what its market has published: its custom landing, its
// quiz or, with neither, a checkout the seller opened on its own (which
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
