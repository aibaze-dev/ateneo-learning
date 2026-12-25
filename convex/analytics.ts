import { createPlatformReport, platformFields } from '../shared/platform.js';
import { forStore, isLive, liveStore } from './lib/landing_records';
import { ConvexError, v } from 'convex/values';
import { type FunctionReturnType, makeFunctionReference, paginationOptsValidator } from 'convex/server';
import type { internal } from './_generated/api';
import { action, internalQuery, mutation, query, type Doc, type Id, type QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { hashIp, normalizeIp, requestIp } from './lib/analytics_ip';
import { markMissingPerson, createIntervalReport, createReport, dateKey, floorHour, shiftDate, spendCoverage, startOfDate, validRange, HOUR_MS, PRESENCE_WINDOW_MS } from '../shared/analytics';
import business from '../src/config/businessData.json';
import type { ActionCtx } from './_generated/server';
import { addRevenue, incomeSubtotal, paymentAmounts, adBalance, offerBalance as sumMarkets } from '../shared/profitability.js';
import { cleanAttribution } from '../shared/attribution.js';
import { addFigures, noFigures, sumFigures, type Figures } from './lib/meta_ads';
import { attribution as attributionArg, platform, saleOrigin, viewPage } from './schema';

export const recordView = mutation({
  args: { subdomain: v.string(), page: viewPage, eventId: v.string(), ...platform, origin:v.optional(saleOrigin), attribution: v.optional(attributionArg) },
  handler: async (ctx, { subdomain, page, eventId, origin, attribution, ...visitor }) => {
    if (!/^[a-z0-9-]{1,63}$/.test(subdomain) || !/^[a-zA-Z0-9-]{16,64}$/.test(eventId)) return null;
    const store=await liveStore(ctx,subdomain);
    if(!store)return null;
    // A landing view counts while that landing is live: the quiz's or the custom one's.
    if(page==='landing'){const landing=origin==='quiz'||origin==='custom'?await forStore(ctx,store._id,origin):null;if(!landing || !isLive(landing))return null;}
    const exists = await ctx.db.query('pageViews').withIndex('by_store_event', q => q.eq('storeId', store._id).eq('eventId', eventId)).first();
    if (exists) return { status: 'duplicate' as const, day: exists.day };
    // A separate key is optional; the existing server secret is domain-separated above.
    const secret = process.env.ANALYTICS_IP_SECRET || process.env.BETTER_AUTH_SECRET;
    if (!secret) throw new ConvexError('La medición de visitas no está configurada.');
    const ip = normalizeIp(await requestIp(ctx));
    const ipHash = await hashIp(ip, store._id, secret);
    const now = Date.now();
    // Bound accidental loops/abuse without a second table. Missing IPs share a bucket.
    const recent = await ctx.db.query('pageViews').withIndex('by_store_ip', q => q.eq('storeId', store._id).eq('ipHash', ipHash).gte('_creationTime', now - 60_000)).take(120);
    if (recent.length >= 120) return null;
    const day = dateKey(now, business.timeZone);
    const campaign = cleanAttribution(attribution);
    await ctx.db.insert('pageViews', { storeId: store._id, page, ...visitor, day, ipHash, ...(ip ? { ip } : {}), eventId, origin:origin ?? 'direct', ...(campaign ? { attribution: campaign } : {}) });
    return { status: 'recorded' as const, day };
  },
});

// A new sample key also refreshes the query after all visitors stop sending heartbeats.
export const liveSessions = query({
  // Without storeId it counts the sessions of every store (the global report).
  args: { storeId: v.optional(v.id('stores')), sample: v.number() },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const cutoff = Date.now() - PRESENCE_WINDOW_MS;
    const active = await (storeId
      ? ctx.db.query('checkoutPresence').withIndex('by_store_seen', q => q.eq('storeId', storeId).gt('seenAt', cutoff))
      : ctx.db.query('checkoutPresence').withIndex('by_seen', q => q.gt('seenAt', cutoff))).collect();
    const counts = { total: active.length, landing: 0, checkout: 0, offer: 0, thanks: 0 };
    for (const row of active) counts[row.page ?? 'checkout']++;
    return counts;
  },
});

// Small reads avoid Convex's per-query read limit. Only aggregates leave the action.
export const readPage = internalQuery({
  args: { storeId: v.id('stores'), from: v.string(), to: v.string(), before: v.number(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { storeId, from, to, before, paginationOpts }) => {
    await requireAdmin(ctx);
    if (!await ctx.db.get(storeId)) throw new ConvexError('El mercado ya no está disponible.');
    const result = await ctx.db.query('pageViews').withIndex('by_store_day', q => q.eq('storeId', storeId).gte('day', from).lte('day', to)).paginate(paginationOpts);
    return { ...result, page: result.page.filter(row => row._creationTime < before) };
  },
});

function itemBreakdown(order: Doc<'orders'>, usd: number | null) {
  const extras = order.items.filter(item => item.role === 'upsell');
  const price = extras.reduce((sum, item) => sum + item.price, 0);
  // Round the combined extras once. The principal gets the remaining cents.
  const extraUsd = usd != null && order.total > 0 ? Math.round(usd * price / order.total) : 0;
  return { orderId: order._id, parent: order.parentOrderId, hasExtras: extras.length > 0, extraUsd };
}

// Scan each store's orders in bounded pages: a payment may settle long after
// the order was created.
export const readPurchases = internalQuery({
  args: { detail: v.optional(v.boolean()), storeId: v.id('stores'), from: v.string(), to: v.string(), before: v.number(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { detail, storeId, from, to, before, paginationOpts }) => {
    await requireAdmin(ctx);
    if (!await ctx.db.get(storeId)) throw new ConvexError('El mercado ya no está disponible.');
    const result = await ctx.db.query('orders').withIndex('by_store', q => q.eq('storeId', storeId).lt('_creationTime', before)).paginate(paginationOpts);
    const dates = await Promise.all(result.page.map(async order => {
      if (order.status !== 'paid') return null;
      const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
      if (transaction?.status !== 'paid' || transaction.paidAt === undefined || transaction.paidAt >= before) return null;
      const day = dateKey(transaction.paidAt, business.timeZone);
      if (day < from || day > to) return null;
      const { usd } = paymentAmounts(order, transaction);
      return {
        day, paidAt: transaction.paidAt, usd, currency: transaction.currency,
        items: detail ? itemBreakdown(order, usd) : null,
        postPurchase: Boolean(order.parentOrderId), ...platformFields(order), attribution: order.attribution,
      };
    }));
    return { ...result, page: dates.filter(row => row !== null) };
  },
});

// Snapshot the same rates for every market. Stripe's checkout currency restrictions
// don't apply to ad spend. Only the market-wide row belongs in the offer total.
// null selects all markets. Omit the scope for the FX-only market report.
const balanceScope = v.union(v.id('offers'), v.null());
type BalanceArgs = { offerId?: Id<'offers'> | null; storeId?: Id<'stores'> };
async function readBalanceInputs(ctx: QueryCtx, { offerId, storeId }: BalanceArgs) {
  await requireAdmin(ctx);
  const rates = await ctx.db.query('fxRates').first();
  const fx = rates?.base === business.currency ? { date: rates.date, rates: rates.rates } : null;
  if (offerId === undefined) return { fx, stores: [], unassigned: null };
  if (offerId && !await ctx.db.get(offerId)) throw new ConvexError('La oferta ya no está disponible.');
  const selected = storeId && await ctx.db.get(storeId);
  if (storeId && selected?.offerId !== offerId) throw new ConvexError('El mercado no pertenece a la oferta.');
  const stores = selected ? [selected] : offerId
    ? await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect()
    : await ctx.db.query('stores').collect();
  const campaignsOf = (store: Id<'stores'> | undefined) => ctx.db.query('adCampaigns').withIndex('by_store', q => q.eq('storeId', store)).collect();
  const markets = await Promise.all(stores.map(async store => {
    const ads = await ctx.db.query('adTotals').withIndex('by_store_campaign',
      q => q.eq('storeId', store._id).eq('campaign', '')).unique();
    const campaigns = await campaignsOf(store._id);
    return { offerId: store.offerId, storeId: store._id, language: store.language, from: dateKey(store._creationTime, business.timeZone),
      spend: ads?.spend ?? null, updatedAt: ads?.updatedAt ?? null, clicks: ads?.clicks ?? null, impressions: ads?.impressions ?? null,
      // The spend imported from Meta for its campaigns, which replaces the typed totals.
      imported: campaigns.length ? sumFigures(campaigns) : null };
  }));
  // Every ad account spends on Ateneo alone, so what has no market yet still counts in its
  // total, except the campaigns the seller said do not apply.
  const loose = offerId === null ? (await campaignsOf(undefined)).filter(campaign => campaign.spend > 0 && !campaign.excluded) : [];
  return { fx, stores: markets, unassigned: loose.length ? { campaigns: loose.length, ...sumFigures(loose) } : null };
}

export const balanceInputs = internalQuery({
  args: { offerId: v.optional(balanceScope), storeId: v.optional(v.id('stores')) },
  handler: readBalanceInputs,
});

const inputsRef = makeFunctionReference<'query', BalanceArgs, Awaited<ReturnType<typeof readBalanceInputs>>>('analytics:balanceInputs');

type Range = { storeId: Id<'stores'>; from: string; to: string; before: number };
async function* purchasePages(ctx: ActionCtx, range: Range & { detail?: boolean }) {
  let cursor: string | null = null;
  for (;;) {
    const result: FunctionReturnType<typeof internal.analytics.readPurchases> = await ctx.runQuery(
      makeFunctionReference<'query'>('analytics:readPurchases'), { ...range, paginationOpts: { cursor, numItems: 100 } });
    yield result.page;
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
}

const income = () => ({ revenue: {} as { USD?: number }, purchases: 0, partialIncome: false });

// Imported ad spend of one market (ad_spend.ts) in a report.
type AdInputs = {
  campaigns: AdCampaign[];
  accounts: { accountId: string; name: string; syncedAt: number | null; closedAt: number | null; coveredFrom: number | null }[];
};
type AdCampaign = Figures & { campaignId: string; name: string; cleanName: string };
const adInputsRef = makeFunctionReference<'query', { storeId: Id<'stores'> }, AdInputs>('ad_spend:inputs');

async function adRows<Row>(ctx: ActionCtx, name: 'ad_spend:hours' | 'ad_spend:days', args: Record<string, string | number>) {
  const rows: Row[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: Row[]; isDone: boolean; continueCursor: string } = await ctx.runQuery(makeFunctionReference<'query'>(name), { ...args, paginationOpts: { cursor, numItems: 1000 } });
    rows.push(...result.page);
    if (result.isDone) return rows;
    cursor = result.continueCursor;
  }
}
type SpendHour = Figures & { start: number };
type SpendDay = Figures & { day: string };

// The profitability of a period: income and spend over the same stretch, which ends at the last
// clock hour the import covers, never at "now". `pending` says why the spend cannot be trusted:
// the market has no imported campaign, an account went too long without a good sync, the first
// import has not reached the start of the period, or no hour of it is complete yet.
// `periodEnd` is where the period itself ends: a period that closed before the last covered
// hour is complete whatever the accounts did afterwards. `whole` is the whole history, which
// counts the spend of a campaign from its first day, so it waits for every first import.
function adsResult(ads: AdInputs, cover: ReturnType<typeof spendCoverage>, window: { start: number; end: number; whole?: boolean }, periodEnd: number,
  profit: ReturnType<typeof income> & { missingIncome?: string[] }, spent: Map<string, Figures>) {
  const pending = !ads.campaigns.length ? 'none' as const : cover.stale && periodEnd > cover.until ? 'stale' as const
    : cover.from > (window.whole ? -Infinity : window.start) ? 'backfill' as const : window.end <= window.start ? 'hours' as const : null;
  const view = ({ campaignId, name, cleanName }: AdCampaign) => ({ campaignId, ids: [campaignId], name, cleanName, ...(spent.get(campaignId) ?? noFigures()) });
  // Campaigns of the market with the same name are shown as one, under the lowest of their IDs.
  const joined = new Map<string, ReturnType<typeof view>>();
  for (const campaign of ads.campaigns.map(view).sort((a, b) => a.campaignId < b.campaignId ? -1 : 1)) {
    const first = joined.get(campaign.cleanName || campaign.campaignId);
    if (!first) { joined.set(campaign.cleanName || campaign.campaignId, campaign); continue; }
    first.ids.push(campaign.campaignId);
    addFigures(first, campaign);
  }
  const campaigns = [...joined.values()];
  const total = sumFigures(campaigns);
  const synced = ads.accounts.filter(account => account.closedAt == null).map(account => account.syncedAt ?? 0);
  return {
    syncedAt: synced.length ? Math.min(...synced) || null : null,
    profit: {
      from: window.start, until: Math.max(window.start, window.end), pending,
      staleAccount: cover.stale?.name ?? null, staleSince: cover.stale?.syncedAt ?? null,
      revenue: profit.revenue, partialIncome: profit.partialIncome, missingIncome: profit.missingIncome ?? [], purchases: profit.purchases,
      spend: pending === 'none' ? null : total.spend, clicks: total.clicks, impressions: total.impressions,
    },
    campaigns,
  };
}

export const offerBalance = action({
  args: { offerId: balanceScope },
  handler: async (ctx, { offerId }) => {
    await requireAdmin(ctx);
    const before = Date.now();
    const to = dateKey(before, business.timeZone);
    const inputs = await ctx.runQuery(inputsRef, { offerId });
    const markets = [];
    // Reuse the payments already read for the balance. Spend has no daily dates.
    const days = new Map<string, ReturnType<typeof income>>();
    const recent: (Pick<Doc<'orders'>, 'deviceType' | 'operatingSystem' | 'browser'> & { storeId: Id<'stores'>; language: string; paidAt: number; usd: number | null; postPurchase: boolean })[] = [];
    for (const { offerId: owner, storeId, language, from, spend, updatedAt, clicks, impressions, imported } of inputs.stores) {
      const net = income();
      for await (const page of purchasePages(ctx, { storeId, from, to, before })) {
        for (const row of page) {
          const day = days.get(row.day) ?? income();
          for (const target of [net, day]) {
            addRevenue(target, row);
            if (!row.postPurchase) target.purchases++;
          }
          days.set(row.day, day);
          const { paidAt, usd, postPurchase } = row;
          // Todo Ateneo already streams the latest payments through orders:recentSales.
          if (offerId && (recent.length < 20 || paidAt > recent[19].paidAt)) {
            recent.push({ storeId, language, paidAt, usd, postPurchase, ...platformFields(row) });
            recent.sort((a, b) => b.paidAt - a.paidAt);
            recent.splice(20);
          }
        }
      }
      // A market with imported campaigns uses their spend; the typed totals are its fallback.
      markets.push({
        offerId: owner, storeId, language, savedSpend: spend, updatedAt, importedSpend: imported?.spend ?? null,
        clicks: imported ? imported.clicks : clicks, impressions: imported ? imported.impressions : impressions,
        ...adBalance(net, imported ? { amount: imported.spend, currency: business.currency } : spend, inputs.fx),
      });
    }
    const daily = Array.from(days, ([day, counts]) => ({ day, ...counts }));
    const { unassigned } = inputs;
    const loose = unassigned && { ...adBalance(income(), { amount: unassigned.spend, currency: business.currency }, inputs.fx), clicks: unassigned.clicks, impressions: unassigned.impressions };
    const balance = { asOf: before, rateDate: inputs.fx?.date ?? null, daily, total: sumMarkets(loose ? [...markets, loose] : markets), unassigned };
    if (offerId) return { ...balance, markets, recent };

    // Use the original market rows at both levels, including their missing-data flags.
    const groups = new Map<Id<'offers'>, typeof markets>();
    for (const market of markets) {
      const group = groups.get(market.offerId) ?? [];
      group.push(market);
      groups.set(market.offerId, group);
    }
    const offers = Array.from(groups, ([offerId, group]) => ({ offerId, ...sumMarkets(group) }));
    return { ...balance, offers };
  },
});

async function* viewPages(ctx: ActionCtx, range: Range) {
  let cursor: string | null = null;
  for (;;) {
    const result: FunctionReturnType<typeof internal.analytics.readPage> = await ctx.runQuery(
      makeFunctionReference<'query'>('analytics:readPage'), { ...range, paginationOpts: { cursor, numItems: 1000 } });
    yield result.page;
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
}

// Only an explicit expansion scans traffic. Identity and order sets stay inside
// the action and are discarded after each market, even for the whole offer.
export const offerDetail = action({
  args: { offerId: balanceScope, storeId: v.optional(v.id('stores')), asOf: v.number() },
  handler: async (ctx, { offerId, storeId, asOf }) => {
    await requireAdmin(ctx);
    const before = Math.min(asOf, Date.now());
    const to = dateKey(before, business.timeZone);
    const inputs = await ctx.runQuery(inputsRef, { offerId, storeId });
    const platforms = createPlatformReport();
    const detail = {
      landing: 0, checkout: 0, missingLanding: false, missingCheckout: false,
      purchases: 0, withExtras: 0, withPost: 0,
    };
    const main = income(), extras = income(), post = income();
    for (const market of inputs.stores) {
      const range = { storeId: market.storeId, from: market.from, to, before };
      const people = { landing: new Set<string>(), checkout: new Set<string>() };
      for await (const page of viewPages(ctx, { ...range, from: '' })) {
        for (const view of page) {
          platforms.visit(view, view.ipHash && !people.landing.has(view.ipHash) && !people.checkout.has(view.ipHash));
          if (view.ipHash) people[view.page].add(view.ipHash);
          else markMissingPerson(detail, view.page);
        }
      }
      detail.landing += people.landing.size;
      detail.checkout += people.checkout.size;
      const principals = new Set<Id<'orders'>>();
      const parents = new Set<Id<'orders'>>();
      for await (const page of purchasePages(ctx, { ...range, detail: true })) {
        for (const row of page) {
          platforms.payment(row);
          const { items, usd } = row;
          if (!items) continue;
          if (items.parent) {
            parents.add(items.parent);
            addRevenue(post, { usd });
          } else {
            principals.add(items.orderId);
            addRevenue(main, { usd: usd == null ? null : usd - items.extraUsd });
            if (items.hasExtras) {
              detail.withExtras++;
              addRevenue(extras, { usd: usd == null ? null : items.extraUsd });
            }
          }
        }
      }
      detail.purchases += principals.size;
      for (const parent of parents) if (principals.has(parent)) detail.withPost++;
    }
    return {
      ...detail, ...platforms.data, mainUsd: incomeSubtotal(main), extraUsd: incomeSubtotal(extras), postUsd: incomeSubtotal(post),
      partialMain: main.partialIncome, partialExtras: extras.partialIncome, partialPost: post.partialIncome,
    };
  },
});

export const report = action({
  args: { storeId: v.id('stores'), from: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, { storeId, from, to }) => {
    await requireAdmin(ctx);
    const before = Date.now();
    const lifetime = from === undefined && to === undefined;
    if (lifetime) {
      const store = await ctx.runQuery(makeFunctionReference<'query'>('stores:get'), { id: storeId });
      if (!store) throw new ConvexError('El mercado ya no está disponible.');
      from = dateKey(store._creationTime, business.timeZone);
      to = dateKey(before, business.timeZone);
    } else if (!from || !to || !validRange(from, to)) {
      throw new ConvexError('Elegí un rango válido de hasta 366 días.');
    }
    const args = { storeId, from, to };
    const report = createReport(from, to);
    const zone = business.timeZone;
    const ads = await ctx.runQuery(adInputsRef, { storeId });
    const cover = spendCoverage(ads.accounts, before, startOfDate(dateKey(before, zone), zone));
    const periodEnd = Math.min(before, startOfDate(shiftDate(to, 1), zone));
    const window = { start: startOfDate(from, zone), end: Math.min(periodEnd, cover.until), whole: lifetime };
    const profit = income();
    for await (const page of purchasePages(ctx, { ...args, before })) {
      report.addPurchases(page);
      for (const row of page) {
        if (row.paidAt >= window.end) continue;
        addRevenue(profit, row);
        if (!row.postPurchase) profit.purchases++;
      }
    }
    // Reserve attribution slots for paid orders before the public links can fill them.
    for await (const page of viewPages(ctx, { ...args, before })) report.add(page);
    // Whole business days come added up; the day the window ends in is read by the hour.
    const open = window.end > window.start;
    const cut = open ? dateKey(window.end, zone) : from;
    const cutStart = Math.max(window.start, startOfDate(cut, zone));
    const spent = new Map<string, Figures>();
    for (const campaign of ads.campaigns) {
      const total = noFigures();
      // A campaign may have spent before its market was opened: the whole history counts it.
      const days = await adRows<SpendDay>(ctx, 'ad_spend:days', { campaignId: campaign.campaignId, from: lifetime ? '' : from, to });
      report.addSpend(days, (row: SpendDay) => row.day);
      for (const row of days) if (open && row.day < cut) addFigures(total, row);
      if (open && window.end > cutStart) {
        for (const row of await adRows<SpendHour>(ctx, 'ad_spend:hours', { campaignId: campaign.campaignId, from: cutStart, to: window.end })) addFigures(total, row);
      }
      spent.set(campaign.campaignId, total);
    }
    const result = { ...report.finish(), timeZone: business.timeZone, asOf: before, ads: adsResult(ads, cover, window, periodEnd, profit, spent) };
    if (!lifetime) return result;
    const inputs = await ctx.runQuery(inputsRef, {});
    return { ...result, fx: inputs.fx };
  },
});

// Use payment time even for orders opened before the window. The time index
// also covers existing transactions that predate this dashboard.
export const readActivityTimes = internalQuery({
  args: {
    storeId: v.id('stores'), start: v.number(), end: v.number(),
    series: v.union(v.literal('visits'), v.literal('purchases')), paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { storeId, start, end, series, paginationOpts }) => {
    await requireAdmin(ctx);
    if (series === 'visits') {
      return ctx.db.query('pageViews')
        .withIndex('by_store', q => q.eq('storeId', storeId).gte('_creationTime', start).lt('_creationTime', end))
        .paginate(paginationOpts);
    }
    const result = await ctx.db.query('transactions')
      .withIndex('by_status_paid_at', q => q.eq('status', 'paid').gte('paidAt', start).lt('paidAt', end))
      .paginate(paginationOpts);
    const times = await Promise.all(result.page.map(async row => {
      const order = await ctx.db.get(row.orderId);
      return order?.status === 'paid' && order.storeId === storeId
        ? { storeId: order.storeId, at: row.paidAt, usd: paymentAmounts(order, row).usd, postPurchase: Boolean(order.parentOrderId), ...platformFields(order), attribution: order.attribution } : null;
    }));
    return { ...result, page: times.filter(row => row !== null) };
  },
});

export const rollingActivity = action({
  args: { storeId: v.id('stores'), day: v.optional(v.string()), hours: v.optional(v.union(v.literal(3), v.literal(12))) },
  handler: async (ctx, { storeId, day, hours: windowHours = 12 }) => {
    await requireAdmin(ctx);
    if (day !== undefined && !validRange(day, day)) throw new ConvexError('Elegí una fecha válida.');
    const asOf = Date.now();
    const hour = HOUR_MS;
    const zone = business.timeZone;
    // Clock hours, like the imported spend: the window opens at the hour that holds
    // "`windowHours` ago" and its last interval is the hour in course.
    const anchor = startOfDate(dateKey(asOf, zone), zone);
    const start = day ? startOfDate(day, zone) : floorHour(asOf - windowHours * hour, anchor);
    const end = day ? Math.min(asOf, startOfDate(shiftDate(day, 1), zone)) : asOf;
    // Profitability is measured apart, over complete covered hours only: the whole day so far,
    // or the last `windowHours` of them, which may start before the window of the charts.
    const ads = await ctx.runQuery(adInputsRef, { storeId });
    const cover = spendCoverage(ads.accounts, asOf, anchor);
    const covered = day ? Math.min(cover.until, startOfDate(shiftDate(day, 1), zone)) : cover.until;
    const window = { start: day ? start : covered - windowHours * hour, end: covered };
    const open = window.end > window.start;
    const readFrom = open ? Math.min(start, window.start) : start;
    const profit = income();
    const starts = Array.from({ length: Math.max(0, Math.ceil((end - start) / hour)) }, (_, i) => start + i * hour);
    const hourStart = (at: number) => start + Math.floor((at - start) / hour) * hour;
    const report = createIntervalReport(starts,
      (view: { _creationTime: number }) => hourStart(view._creationTime),
      (payment: { at: number }) => hourStart(payment.at),
    );
    const read = makeFunctionReference<'query'>('analytics:readActivityTimes');
    for (const series of ['purchases', 'visits'] as const) {
      if (!starts.length) break;
      let cursor: string | null = null;
      for (;;) {
        const from = series === 'visits' ? start : readFrom;
        const result: FunctionReturnType<typeof internal.analytics.readActivityTimes> = await ctx.runQuery(read, { storeId, start: from, end, series, paginationOpts: { cursor, numItems: 250 } });
        if (series === 'visits') report.add(result.page);
        else {
          report.addPurchases(result.page);
          for (const row of result.page as { at: number; usd: number | null; currency?: string; postPurchase: boolean }[]) {
            if (!open || row.at < window.start || row.at >= window.end) continue;
            addRevenue(profit, row);
            if (!row.postPurchase) profit.purchases++;
          }
        }
        if (result.isDone) break;
        cursor = result.continueCursor;
      }
    }
    const spent = new Map<string, Figures>();
    for (const campaign of ads.campaigns) {
      const total = noFigures();
      const rows = starts.length ? await adRows<SpendHour>(ctx, 'ad_spend:hours', { campaignId: campaign.campaignId, from: readFrom, to: end }) : [];
      report.addSpend(rows, (row: SpendHour) => hourStart(row.start));
      for (const row of rows) if (open && row.start >= window.start && row.start < window.end) addFigures(total, row);
      spent.set(campaign.campaignId, total);
    }
    const { total, buckets, sources, devices, systems, browsers } = report.finish();
    const hours = buckets.map(({ key, ...counts }) => ({ ...counts, start: key, end: Math.min(end, key + hour), visits: counts.views }));
    return { asOf, hours, total, sources, devices, systems, browsers, day: day ?? null, ads: adsResult(ads, cover, window, end, profit, spent) };
  },
});
