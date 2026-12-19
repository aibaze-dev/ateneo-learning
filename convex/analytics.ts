import { forStore, isLive, liveStore } from './lib/landing_records';
import { ConvexError, v } from 'convex/values';
import { type FunctionReturnType, makeFunctionReference, paginationOptsValidator } from 'convex/server';
import type { internal } from './_generated/api';
import { action, internalQuery, mutation, query, type Doc, type Id, type QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { hashIp, normalizeIp, requestIp } from './lib/analytics_ip';
import { markMissingPerson, createDeviceCounts, createIntervalReport, createReport, dateKey, shiftDate, startOfDate, validRange, PRESENCE_WINDOW_MS } from '../shared/analytics';
import business from '../src/config/businessData.json';
import type { ActionCtx } from './_generated/server';
import { addRevenue, incomeSubtotal, paymentAmounts, adBalance, offerBalance as sumMarkets } from '../shared/profitability.js';
import { cleanAttribution } from '../shared/attribution.js';
import { attribution as attributionArg, deviceType, saleOrigin, viewPage } from './schema';

export const recordView = mutation({
  args: { subdomain: v.string(), page: viewPage, eventId: v.string(), deviceType, origin:v.optional(saleOrigin), attribution: v.optional(attributionArg) },
  handler: async (ctx, { subdomain, page, eventId, deviceType, origin, attribution }) => {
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
    await ctx.db.insert('pageViews', { storeId: store._id, page, deviceType, day, ipHash, ...(ip ? { ip } : {}), eventId, origin:origin ?? 'direct', ...(campaign ? { attribution: campaign } : {}) });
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
        postPurchase: Boolean(order.parentOrderId), deviceType: order.deviceType, attribution: order.attribution,
      };
    }));
    return { ...result, page: dates.filter(row => row !== null) };
  },
});

// Snapshot the same rates for every market. Stripe's checkout currency restrictions
// don't apply to ad spend. Only the market-wide row belongs in the offer total.
type BalanceArgs = { offerId?: Id<'offers'>; storeId?: Id<'stores'> };
async function readBalanceInputs(ctx: QueryCtx, { offerId, storeId }: BalanceArgs) {
  await requireAdmin(ctx);
  const rates = await ctx.db.query('fxRates').first();
  const fx = rates?.base === business.currency ? { date: rates.date, rates: rates.rates } : null;
  if (!offerId) return { fx, stores: [] };
  if (!await ctx.db.get(offerId)) throw new ConvexError('La oferta ya no está disponible.');
  const selected = storeId && await ctx.db.get(storeId);
  if (storeId && selected?.offerId !== offerId) throw new ConvexError('El mercado no pertenece a la oferta.');
  const stores = selected ? [selected] : await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
  const markets = await Promise.all(stores.map(async store => {
    const ads = await ctx.db.query('adTotals').withIndex('by_store_campaign',
      q => q.eq('storeId', store._id).eq('campaign', '')).unique();
    return { storeId: store._id, language: store.language, from: dateKey(store._creationTime, business.timeZone),
      spend: ads?.spend ?? null, clicks: ads?.clicks ?? null, impressions: ads?.impressions ?? null };
  }));
  return { fx, stores: markets };
}

export const balanceInputs = internalQuery({
  args: { offerId: v.optional(v.id('offers')), storeId: v.optional(v.id('stores')) },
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

export const offerBalance = action({
  args: { offerId: v.id('offers') },
  handler: async (ctx, { offerId }) => {
    await requireAdmin(ctx);
    const before = Date.now();
    const to = dateKey(before, business.timeZone);
    const inputs = await ctx.runQuery(inputsRef, { offerId });
    const markets = [];
    // Reuse the payments already read for the balance. Spend has no daily dates.
    const days = new Map<string, ReturnType<typeof income>>();
    const recent: { storeId: Id<'stores'>; language: string; paidAt: number; usd: number | null; postPurchase: boolean }[] = [];
    for (const { storeId, language, from, spend, clicks, impressions } of inputs.stores) {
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
          if (recent.length < 20 || paidAt > recent[19].paidAt) {
            recent.push({ storeId, language, paidAt, usd, postPurchase });
            recent.sort((a, b) => b.paidAt - a.paidAt);
            recent.splice(20);
          }
        }
      }
      markets.push({ storeId, language, clicks, impressions, ...adBalance(net, spend, inputs.fx) });
    }
    const daily = Array.from(days, ([day, counts]) => ({ day, ...counts }));
    return { asOf: before, rateDate: inputs.fx?.date ?? null, markets, recent, daily, total: sumMarkets(markets) };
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
  args: { offerId: v.id('offers'), storeId: v.optional(v.id('stores')), asOf: v.number() },
  handler: async (ctx, { offerId, storeId, asOf }) => {
    await requireAdmin(ctx);
    const before = Math.min(asOf, Date.now());
    const to = dateKey(before, business.timeZone);
    const inputs = await ctx.runQuery(inputsRef, { offerId, storeId });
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
          if (view.ipHash) people[view.page].add(view.ipHash);
          else markMissingPerson(detail, view.page);
        }
      }
      detail.landing += people.landing.size;
      detail.checkout += people.checkout.size;
      const principals = new Set<Id<'orders'>>();
      const parents = new Set<Id<'orders'>>();
      for await (const page of purchasePages(ctx, { ...range, detail: true })) {
        for (const { items, usd } of page) {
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
      ...detail, mainUsd: incomeSubtotal(main), extraUsd: incomeSubtotal(extras), postUsd: incomeSubtotal(post),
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
    for await (const page of purchasePages(ctx, { ...args, before })) report.addPurchases(page);
    // Reserve attribution slots for paid orders before the public links can fill them.
    for await (const page of viewPages(ctx, { ...args, before })) report.add(page);
    const result = { ...report.finish(), timeZone: business.timeZone, asOf: before };
    if (!lifetime) return result;
    const inputs = await ctx.runQuery(inputsRef, {});
    return { ...result, fx: inputs.fx };
  },
});

// Use payment time even for orders opened before the window. The time index
// also covers existing transactions that predate this dashboard.
export const readActivityTimes = internalQuery({
  args: {
    storeId: v.optional(v.id('stores')), start: v.number(), end: v.number(),
    series: v.union(v.literal('visits'), v.literal('purchases')), paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { storeId, start, end, series, paginationOpts }) => {
    await requireAdmin(ctx);
    if (series === 'visits') {
      const views = ctx.db.query('pageViews');
      const inRange = storeId
        ? views.withIndex('by_store', q => q.eq('storeId', storeId).gte('_creationTime', start).lt('_creationTime', end))
        : views.withIndex('by_creation_time', q => q.gte('_creationTime', start).lt('_creationTime', end));
      const result = await inRange.paginate(paginationOpts);
      if (storeId) return result;
      return { ...result, page: result.page.map(({ storeId, page, day, deviceType, ipHash }) => ({ storeId, page, day, deviceType, ipHash })) };
    }
    const result = await ctx.db.query('transactions')
      .withIndex('by_status_paid_at', q => q.eq('status', 'paid').gte('paidAt', start).lt('paidAt', end))
      .paginate(paginationOpts);
    const times = await Promise.all(result.page.map(async row => {
      const order = await ctx.db.get(row.orderId);
      return order?.status === 'paid' && (!storeId || order.storeId === storeId)
        ? { storeId: order.storeId, at: row.paidAt, usd: paymentAmounts(order, row).usd, postPurchase: Boolean(order.parentOrderId), deviceType: order.deviceType, attribution: order.attribution } : null;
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
    const hour = 3_600_000;
    const start = day ? startOfDate(day, business.timeZone) : asOf - windowHours * hour;
    const end = day ? Math.min(asOf, startOfDate(shiftDate(day, 1), business.timeZone)) : asOf;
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
        const result: FunctionReturnType<typeof internal.analytics.readActivityTimes> = await ctx.runQuery(read, { storeId, start, end, series, paginationOpts: { cursor, numItems: 250 } });
        if (series === 'visits') report.add(result.page);
        else report.addPurchases(result.page);
        if (result.isDone) break;
        cursor = result.continueCursor;
      }
    }
    const { total, buckets, sources, devices } = report.finish();
    const hours = buckets.map(({ key, ...counts }) => ({ ...counts, start: key, end: Math.min(end, key + hour), visits: counts.views }));
    return { asOf, hours, total, sources, devices, day: day ?? null };
  },
});

// Totals are bounded by days, stores and currencies, independently of traffic volume.
// Each store also gets its visits, people and purchases per day, in the order of `days`.
// People are counted per store (the IP hash is store-scoped): someone who visits two stores
// counts in both, and the total adds them up.
export const globalReport = action({
  args: { from: v.string(), to: v.string() },
  handler: async (ctx, { from, to }) => {
    await requireAdmin(ctx);
    if (!validRange(from, to)) throw new ConvexError('Elegí un rango válido de hasta 366 días.');
    const asOf = Date.now();
    const start = startOfDate(from, business.timeZone);
    const end = Math.min(asOf, startOfDate(shiftDate(to, 1), business.timeZone));
    const counts = () => ({
      views: 0, landingViews: 0, checkoutViews: 0, purchases: 0, checkoutPurchases: 0,
      revenue: {} as Record<string, number>, partialIncome: false,
      ips: new Set<string>(), landingIps: new Set<string>(), checkoutIps: new Set<string>(),
    });
    const serialize = ({ ips, landingIps, checkoutIps, ...rest }: ReturnType<typeof counts>) =>
      ({ ...rest, uniques: ips.size, landingUniques: landingIps.size, checkoutUniques: checkoutIps.size });
    const total = counts();
    const devices = createDeviceCounts();
    const days = new Map<string, ReturnType<typeof counts>>();
    const stores = new Map<string, ReturnType<typeof counts>>();
    for (let day = from; day <= to; day = shiftDate(day, 1)) days.set(day, counts());
    const dayIndex = new Map(Array.from(days.keys(), (day, index) => [day, index]));
    const daily = new Map<string, { views: number[]; people: Set<string>[]; purchases: number[] }>();
    const read = makeFunctionReference<'query'>('analytics:readActivityTimes');
    for (const series of ['visits', 'purchases'] as const) {
      if (start >= end) break;
      let cursor: string | null = null;
      for (;;) {
        const result: FunctionReturnType<typeof internal.analytics.readActivityTimes> = await ctx.runQuery(read, { start, end, series, paginationOpts: { cursor, numItems: 250 } });
        for (const row of result.page) {
          const dayKey = 'day' in row ? row.day : dateKey(row.at, business.timeZone);
          const day = days.get(dayKey);
          if (!day) continue;
          const device = row.deviceType ?? 'unknown';
          devices[device as keyof typeof devices][series === 'visits' ? 'views' : 'purchases']++;
          if (!stores.has(row.storeId)) {
            stores.set(row.storeId, counts());
            daily.set(row.storeId, { views: Array(days.size).fill(0), people: Array.from({ length: days.size }, () => new Set<string>()), purchases: Array(days.size).fill(0) });
          }
          daily.get(row.storeId)![series === 'visits' ? 'views' : 'purchases'][dayIndex.get(dayKey)!]++;
          // The hash is already scoped to its store; the prefix keeps that true for any hash.
          const person = 'ipHash' in row && row.ipHash ? `${row.storeId}:${row.ipHash}` : null;
          if (person) {
            // Like each store's own report: a person counts in the device of their first visit.
            if (!total.ips.has(person)) devices[device as keyof typeof devices].people++;
            daily.get(row.storeId)!.people[dayIndex.get(dayKey)!].add(person);
          }
          for (const target of [total, day, stores.get(row.storeId)!]) {
            if ('page' in row) {
              target.views++;
              if (row.page === 'landing') target.landingViews++;
              else target.checkoutViews++;
              if (person) { target.ips.add(person); target[row.page === 'landing' ? 'landingIps' : 'checkoutIps'].add(person); }
              else markMissingPerson(target, row.page);
            } else {
              target.purchases++;
              if (!row.postPurchase) target.checkoutPurchases++;
              addRevenue(target, row);
            }
          }
        }
        if (result.isDone) break;
        cursor = result.continueCursor;
      }
    }
    return {
      asOf, total: serialize(total), devices,
      days: Array.from(days, ([day, metrics]) => ({ day, ...serialize(metrics) })),
      stores: Array.from(stores, ([storeId, metrics]) => {
        const { views, people, purchases } = daily.get(storeId)!;
        return { storeId, ...serialize(metrics), daily: { views, people: people.map(ips => ips.size), purchases } };
      }),
    };
  },
});
