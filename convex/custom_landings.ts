import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery, mutation, query, type Doc, type Id, type MutationCtx, type QueryCtx } from './lib/functions';
import { internal } from './_generated/api';
import { briefFailure, briefRejections, landingSummary } from './schema';
import { landingSource, summarizeLanding, type AnalysisFailure } from './lib/landing_ai';
import { requireAdmin } from './lib/permissions';
import { dropLiveHtml, forStore, liveBrief, panelLanding } from './lib/landing_records';
import { mainOffer } from './lib/sale_view';
import { marketName, resolveSale } from './lib/sale';
import { fail } from './lib/validation';
import { storeProductCover, storeProductName } from '../shared/product-copy.js';
import { BASE_CURRENCY } from '../shared/currencies.js';
import { cleanCustomHtml, customPending, customPriceValues, discountParts, validateCustomHtml } from '../shared/custom-landing.js';

// Custom landing: HTML pasted by the seller (shared/custom-landing.js holds its contract).
// The HTML itself lives in customLandingHtml: the row points to its draft and to what is live, and both
// point to the same document while there is nothing new to publish.

// A pasted answer may come inside a Markdown code fence: only the HTML in it is kept.
const checked = (pasted: string) => {
  const html = cleanCustomHtml(pasted);
  const errors = validateCustomHtml(html);
  if (errors.length) fail(errors.join(' '));
  return html;
};

// The prices the page is filled with. `sale` is null while the store has no main product or no price for it.
async function storePrices(ctx: QueryCtx, store: Doc<'stores'>) {
  const sale = await resolveSale(ctx, store);
  const offer = sale && await mainOffer(ctx, sale);
  return { sale, offer, price: sale?.offer.price ?? 0, compareAtPrice: offer?.compareAtPrice ?? null };
}

// Everything the editor needs: the row, the address and the store's data for the prompt and the preview.
export const get = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    if (!store) return null;
    const landing = await forStore(ctx, storeId, 'custom');
    const { sale, offer, price, compareAtPrice } = await storePrices(ctx, store);
    const bonuses = [];
    // Images the store already has, for the prompt: the agent uses them instead of leaving gaps.
    const images: { label: string; url: string }[] = [];
    const cover = offer && storeProductCover(offer.product, store.language);
    if (cover) images.push({ label: `Portada de ${storeProductName(offer.product, store.language) ?? offer.product.name}`, url: cover });
    for (const bonus of sale?.offer.bonuses ?? []) {
      const product = await ctx.db.get(bonus.productId);
      if (!product) continue;
      const name = storeProductName(product, store.language) ?? product.name;
      bonuses.push(name);
      const bonusCover = storeProductCover(product, store.language);
      if (bonusCover) images.push({ label: `Portada del bono ${name}`, url: bonusCover });
    }
    const draft = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
    return {
      landing: landing && await panelLanding(ctx, landing, storeId),
      html: draft?.html ?? '',
      live: Boolean(landing?.customPublicationId),
      pending: customPending(landing),
      // The language the prompt asks for: each language of the offer has its own HTML.
      language: store.language,
      subdomain: store.subdomain ?? '',
      store: { id: store._id, name: sale?.mainProductName ?? '', language: store.language ?? 'en', currency: BASE_CURRENCY },
      productName: sale?.mainProductName ?? '',
      bonuses,
      images,
      price,
      compareAtPrice,
    };
  },
});

// Saves the HTML as the store's draft. What buyers see only changes on publish.
async function saveDraft(ctx: MutationCtx, storeId: Id<'stores'>, pasted: string) {
  const html = checked(pasted);
  const store = await ctx.db.get(storeId);
  if (!store) fail('Mercado no disponible.');
  // Pasted HTML is not translated: each language of the offer has its own block.
  const landing = await forStore(ctx, storeId, 'custom');
  const landingId = landing?._id ?? await ctx.db.insert('landings', { offerId: store.offerId, language: store.language, kind: 'custom' });
  const draft = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
  if (draft?.html === html) return landingId;
  const live = landing?.customPublicationId ? await ctx.db.get(landing.customPublicationId) : null;
  const ownDraft = draft && draft._id !== live?._id ? draft : null;
  if (live?.html === html) {
    // Back to what is live: nothing is left to publish.
    if (ownDraft) await ctx.db.delete(ownDraft._id);
    await ctx.db.patch(landingId, { customDraftId: live._id });
  } else {
    // Even an unpublished draft may have been live: never reuse its publication id.
    if (ownDraft) await ctx.db.delete(ownDraft._id);
    await ctx.db.patch(landingId, { customDraftId: await ctx.db.insert('customLandingHtml', { offerId: store.offerId, landingId, html }) });
  }
  return landingId;
}

export const save = mutation({
  args: { storeId: v.id('stores'), html: v.string() },
  handler: async (ctx, { storeId, html }) => {
    await requireAdmin(ctx);
    return saveDraft(ctx, storeId, html);
  },
});

// The store an upload's address names. The id comes from a URL: null when it is not a store.
async function storeAt(ctx: QueryCtx, storeId: string) {
  const id = ctx.db.normalizeId('stores', storeId);
  return id ? ctx.db.get(id) : null;
}

// Direct upload (POST CUSTOM_UPLOAD_PATH<storeId> in http.ts, which checks the upload token): the
// agent that built the landing sends its file, so the HTML is never retyped. It only saves the
// draft; publishing stays in the panel.
// `hidden`: what this store does not show today for lack of a regular price, so a missing
// banner is explained to the sender instead of looking like lost content.
export const upload = internalMutation({
  args: { storeId: v.string(), html: v.string() },
  handler: async (ctx, { storeId, html }) => {
    const store = await storeAt(ctx, storeId);
    if (!store) return null;
    const landing = await ctx.db.get(await saveDraft(ctx, store._id, html));
    const { hasDiscount } = customPriceValues({ ...await storePrices(ctx, store), currency: BASE_CURRENCY });
    return {
      live: Boolean(landing?.customPublicationId),
      pending: customPending(landing),
      hidden: hasDiscount ? [] : discountParts(cleanCustomHtml(html)),
    };
  },
});

// The draft read back by whoever uploads (GET on the same address): the file itself, to keep
// polishing from what the store has, and what the store fills it with, to see it as the buyer
// would. `html` is null while the store has no custom draft.
export const draft = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, { storeId }) => {
    const store = await storeAt(ctx, storeId);
    if (!store) return null;
    const landing = await forStore(ctx, store._id, 'custom');
    const saved = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
    const { offer, price, compareAtPrice } = await storePrices(ctx, store);
    return {
      html: saved?.html ?? null,
      language: store.language,
      currency: BASE_CURRENCY,
      price,
      compareAtPrice,
      title: offer ? storeProductName(offer.product, store.language) ?? offer.product.name : '',
    };
  },
});

export const publish = mutation({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const landing = await forStore(ctx, storeId, 'custom');
    const draft = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
    if (!landing || !draft) fail('Guardá el HTML antes de publicar.');
    checked(draft.html);
    await dropLiveHtml(ctx, landing);
    const publishedAt = Date.now();
    const brief = await prepareBrief(ctx, storeId, landing.language, draft, publishedAt);
    await ctx.db.patch(landing._id, { customPublicationId: draft._id, publishedAt, ...brief });
    return landing._id;
  },
});

// Retry only the version the seller saw. Never publish a newer draft as a side effect.
export const retryBrief = mutation({
  args: { storeId: v.id('stores'), briefId: v.id('landingBriefs') },
  handler: async (ctx, { storeId, briefId }) => {
    await requireAdmin(ctx);
    const row = await forStore(ctx, storeId, 'custom');
    const brief = row && await liveBrief(ctx, row);
    if (!row || !brief || brief._id !== briefId || brief.storeId !== storeId) fail('La publicación cambió. Revisá la versión actual.');
    if (brief.status !== 'failed') return;
    const page = await ctx.db.get(brief.publicationId);
    if (!page) fail('No se encontró la versión publicada.');
    // Immediate failures are results too. Throwing here would roll back the new diagnosis.
    await ctx.db.patch(row._id, await prepareBrief(ctx, storeId, row.language, page, Date.now()));
  },
});

function noticeCandidates(ctx: QueryCtx) {
  return ctx.db.query('landings').withIndex('by_brief_notice', q => q.gt('briefNoticeAt', undefined)).order('desc');
}

// One-time cleanup for successes recorded before ready briefs stopped being indexed.
export const clearReadyNotices = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const batch = await noticeCandidates(ctx).paginate({ cursor: cursor ?? null, numItems: 50 });
    for (const row of batch.page) {
      if ((await liveBrief(ctx, row))?.status === 'ready') await ctx.db.patch(row._id, { briefNoticeAt: undefined });
    }
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.custom_landings.clearReadyNotices, { cursor: batch.continueCursor });
    }
  },
});

// Only unread failures count toward the limit, including immediate failures
// that never run the analysis action.
export const briefNotices = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const notices = [];
    for await (const row of noticeCandidates(ctx)) {
      const brief = await liveBrief(ctx, row);
      if (brief?.status !== 'failed') continue;
      const store = await ctx.db.get(brief.storeId);
      if (!store || store.offerId !== row.offerId || store.language !== row.language) continue;
      notices.push({
        landingId: row._id, briefId: brief._id, noticeAt: row.briefNoticeAt, status: brief.status,
        storeId: store._id, name: await marketName(ctx, store),
      });
      if (notices.length === 20) break;
    }
    return notices;
  },
});

export const readBriefNotice = mutation({
  args: { landingId: v.id('landings'), briefId: v.id('landingBriefs'), noticeAt: v.number(), status: v.union(v.literal('ready'), v.literal('failed')) },
  handler: async (ctx, { landingId, briefId, noticeAt, status }) => {
    await requireAdmin(ctx);
    const row = await ctx.db.get(landingId);
    if (row?.briefNoticeAt !== noticeAt || row.landingBriefId !== briefId) return;
    if ((await liveBrief(ctx, row))?.status === status) await ctx.db.patch(landingId, { briefNoticeAt: undefined });
  },
});

// Snapshot the bounded commercial text in the publishing transaction. The action never has
// to fetch HTML, which can already be gone by the time this transaction's job runs.
type Brief = Doc<'landingBriefs'>;
function logBriefFailure(briefId: Id<'landingBriefs'>, storeId: Id<'stores'>, language: string,
  failure: NonNullable<Brief['failure']>, diagnostic: NonNullable<Brief['diagnostic']>) {
  console.error('landingBrief.failed', { briefId, storeId, language, failure, ...diagnostic });
}

function sameText(ctx: QueryCtx, { storeId, language, fingerprint }: Pick<Brief, 'storeId' | 'language' | 'fingerprint'>) {
  return ctx.db.query('landingBriefs').withIndex('by_store_fingerprint', q =>
    q.eq('storeId', storeId).eq('language', language).eq('fingerprint', fingerprint));
}

async function prepareBrief(ctx: MutationCtx, storeId: Id<'stores'>, language: Brief['language'], page: Doc<'customLandingHtml'>, noticeAt?: number) {
  // Backfills never opt in. A cached success doesn't need to wait for finishBrief.
  const link = (landingBriefId: Brief['_id'], status: Brief['status']) =>
    ({ landingBriefId, briefNoticeAt: status === 'ready' ? undefined : noticeAt });
  const existing = await ctx.db.query('landingBriefs').withIndex('by_store_publication', q =>
    q.eq('storeId', storeId).eq('publicationId', page._id)).unique();
  if (existing && existing.status !== 'failed') return link(existing._id, existing.status);

  const { text, fingerprint, characters, truncated } = await landingSource(page.html);
  const source = { storeId, publicationId: page._id, language, fingerprint };
  const match = await sameText(ctx, source).filter(q => q.neq(q.field('status'), 'failed')).first();
  // Identical text in two publications shares an analysis, never a publication id.
  const failure: Brief['failure'] = match ? undefined : !text ? 'noText' : !process.env.ANTHROPIC_API_KEY?.trim() ? 'missingKey' : undefined;
  const schedule = !match && !failure;
  const state = match ? { status: match.status, summary: match.summary }
    : schedule ? { status: 'pending' as const, text } : { status: 'failed' as const };
  const diagnostic = state.status === 'ready' ? undefined : { at: Date.now(), characters, truncated };
  const values = { fingerprint, ...state, failure, diagnostic };
  const id = existing?._id ?? await ctx.db.insert('landingBriefs', { ...source, ...values });
  if (existing) await ctx.db.patch(id, values);
  if (failure && diagnostic) logBriefFailure(id, storeId, language, failure, diagnostic);
  if (schedule) await ctx.scheduler.runAfter(0, internal.custom_landings.analyzeBrief, { id });
  return link(id, state.status);
}

export const pendingBrief = internalQuery({
  args: { id: v.id('landingBriefs') },
  handler: async (ctx, { id }): Promise<Brief | null> => {
    const row = await ctx.db.get(id);
    return row?.status === 'pending' && row.text ? row : null;
  },
});

export const analyzeBrief = internalAction({
  args: { id: v.id('landingBriefs') },
  handler: async (ctx, { id }): Promise<void> => {
    const row = await ctx.runQuery(internal.custom_landings.pendingBrief, { id });
    if (!row?.text) return;
    console.info('landingBrief.started', { briefId: id, storeId: row.storeId, language: row.language });
    let error: AnalysisFailure = { failure: 'unexpected' };
    const summary = await summarizeLanding(row.language, row.text, details => { error = details; }).catch(() => null);
    await ctx.runMutation(internal.custom_landings.finishBrief, {
      id, fingerprint: row.fingerprint, summary, ...(!summary && error),
    });
  },
});

export const finishBrief = internalMutation({
  args: {
    id: v.id('landingBriefs'), fingerprint: v.string(), summary: v.union(landingSummary, v.null()),
    failure: v.optional(briefFailure), httpStatus: v.optional(v.number()), rejected: v.optional(briefRejections),
  },
  handler: async (ctx, { id, fingerprint, summary, failure, httpStatus, rejected }) => {
    const source = await ctx.db.get(id);
    if (!source?.text || source.status !== 'pending' || source.fingerprint !== fingerprint) return;
    // The scheduled job can belong to an older publication sharing the same text.
    const landing = summary && await forStore(ctx, source.storeId, 'custom');
    const waiting = sameText(ctx, source).filter(q => q.eq(q.field('status'), 'pending'));
    for await (const row of waiting) {
      if (summary) {
        await ctx.db.patch(row._id, { text: undefined, status: 'ready', summary, failure: undefined, diagnostic: undefined });
        if (landing?.landingBriefId === row._id && landing.customPublicationId === row.publicationId && landing.briefNoticeAt !== undefined) {
          await ctx.db.patch(landing._id, { briefNoticeAt: undefined });
        }
        continue;
      }
      const diagnostic = {
        at: Date.now(), characters: row.diagnostic?.characters ?? Array.from(source.text).length,
        truncated: row.diagnostic?.truncated, httpStatus, rejected,
      };
      const reason = failure ?? 'unusable';
      await ctx.db.patch(row._id, { text: undefined, status: 'failed', summary: undefined, failure: reason, diagnostic });
      logBriefFailure(row._id, row.storeId, row.language, reason, diagnostic);
    }
  },
});

// Internal deployment task. Start with cursor:null and preview:true, sum count and resume at
// continueCursor until isDone. Running again skips ready and already queued publications.
export const backfillBriefs = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), preview: v.boolean() },
  handler: async (ctx, { cursor, preview }) => {
    const { page, isDone, continueCursor } = await ctx.db.query('landings').paginate({ cursor, numItems: 5 });
    let count = 0;
    for (const row of page) {
      if (row.kind !== 'custom' || !row.customPublicationId) continue;
      const brief = row.landingBriefId && await ctx.db.get(row.landingBriefId);
      if (brief && brief.status !== 'failed') continue;
      const store = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', row.offerId))
        .filter(q => q.eq(q.field('language'), row.language)).first();
      const live = await ctx.db.get(row.customPublicationId);
      if (!store || !live) continue;
      count++;
      if (!preview) await ctx.db.patch(row._id, await prepareBrief(ctx, store._id, row.language, live, row.briefNoticeAt));
    }
    return { count, isDone, continueCursor };
  },
});
