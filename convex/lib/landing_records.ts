import type { QueryCtx, MutationCtx, Id, Doc } from './functions';
import { publicStore } from './address';
import { liveSale } from './sale';
import { isLive } from '../../shared/landing-rows.js';

// What leads to an offer's checkout in each market: the quiz and the custom landing (pasted
// HTML) of that market's language.
export type LandingKind = Doc<'landings'>['kind'];
type Market = Pick<Doc<'stores'>, 'offerId' | 'language'>;

export const offerRows = (ctx: QueryCtx, offerId: Id<'offers'>) => ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
// The rows of one market among those of its offer, and the one of a kind.
export const marketRows = (rows: Doc<'landings'>[], language: string) => rows.filter(row => row.language === language);
const pick = (rows: Doc<'landings'>[], kind: LandingKind, language: string) => marketRows(rows, language).find(row => row.kind === kind) ?? null;
export async function marketRow(ctx: QueryCtx, market: Market, kind: LandingKind) {
  return pick(await offerRows(ctx, market.offerId), kind, market.language);
}
export async function forStore(ctx: QueryCtx, storeId: Id<'stores'>, kind: LandingKind) {
  const store = await ctx.db.get(storeId);
  return store ? await marketRow(ctx, store, kind) : null;
}
export { isLive };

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
// A store that is selling (lib/sale.ts isSelling) does so through what its market published;
// one that is paused or still lacks something is not public.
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

// The publications of a quiz row, newest first. One is added each time the quiz is published and
// they stay for the sessions that started on them.
export const quizPublications = (ctx: QueryCtx, landingId: Id<'landings'>) =>
  ctx.db.query('quizPublications').withIndex('by_landing', q => q.eq('landingId', landingId)).order('desc');
// Deletes the live HTML of a custom landing unless it is also its draft: what is published is
// replaced or taken down, and the draft stays.
export async function dropLiveHtml(ctx: MutationCtx, row: Doc<'landings'>) {
  if (row.landingBriefId) await ctx.db.patch(row._id, { landingBriefId: undefined, briefNoticeAt: undefined });
  if (row.customPublicationId && row.customPublicationId !== row.customDraftId) await ctx.db.delete(row.customPublicationId);
}

// The draft can already be another document when the published analysis finishes.
export async function liveBrief(ctx: QueryCtx, row: Doc<'landings'>) {
  if (row.kind !== 'custom' || !row.customPublicationId || !row.landingBriefId) return null;
  const brief = await ctx.db.get(row.landingBriefId);
  return brief?.publicationId === row.customPublicationId && brief.language === row.language ? brief : null;
}

export async function panelLanding(ctx: QueryCtx, row: Doc<'landings'>, storeId: Id<'stores'>) {
  const brief = await liveBrief(ctx, row);
  return brief?.storeId === storeId ? {
    ...row, briefStatus: brief.status, briefFailure: brief.failure, briefDiagnostic: brief.diagnostic,
  } : row;
}
// A market that is removed takes its quiz and its custom landing with it: the rows, the HTML
// documents and the quiz publications.
export async function removeMarketRows(ctx: MutationCtx, market: Market & Pick<Doc<'stores'>, '_id'>) {
  const briefs = ctx.db.query('landingBriefs').withIndex('by_store_publication', q => q.eq('storeId', market._id));
  for await (const brief of briefs) await ctx.db.delete(brief._id);
  for (const row of marketRows(await offerRows(ctx, market.offerId), market.language)) {
    for (const html of new Set([row.customDraftId, row.customPublicationId])) if (html) await ctx.db.delete(html);
    for (const publication of await quizPublications(ctx, row._id).collect()) await ctx.db.delete(publication._id);
    await ctx.db.delete(row._id);
  }
}

// The browser can still be on an earlier version. A missing, foreign or invalid reference
// must never silently select the current publication.
export async function verifiedLandingBriefId(ctx: QueryCtx, store: Pick<Doc<'stores'>, '_id' | 'language'>, value?: string) {
  const id = value && ctx.db.normalizeId('landingBriefs', value);
  const brief = id && await ctx.db.get(id);
  return brief && brief.storeId === store._id && brief.language === store.language ? brief._id : undefined;
}
