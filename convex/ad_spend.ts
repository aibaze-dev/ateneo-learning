import { v } from 'convex/values';
import { makeFunctionReference, paginationOptsValidator } from 'convex/server';
import { action, internalAction, internalMutation, internalQuery, mutation, query, type Doc, type MutationCtx, type QueryCtx } from './lib/functions';
import type { ActionCtx } from './_generated/server';
import { requireAdmin } from './lib/permissions';
import { fail } from './lib/validation';
import { adRun } from './schema';
import { addFigures, adsTokens, graphRows, noFigures, readInsight, sumFigures, MetaAdsError, FIGURES, HOURLY_BREAKDOWN, USAGE_LIMIT, type Figures, type MetaAccess, type SpendRow } from './lib/meta_ads';
import { cleanAttribution } from '../shared/attribution.js';
import { dateKey, shiftDate, startOfDate, SPEND_SYNC_MINUTES } from '../shared/analytics';
import { BASE_CURRENCY } from '../shared/currencies.js';
import business from '../src/config/businessData.json';

// The ad spend of Meta, imported by campaign and clock hour, and the market each campaign
// belongs to. The rules:
// - The ad accounts are not configured: every sync asks Meta which ones each token sees
//   (META_ADS_TOKENS). An account of another currency is not Ateneo's and is never imported.
// - An import replaces whole account days, so importing a day again never duplicates it. What
//   the account spent beyond its listed campaigns, past a tolerance, is kept as an unidentified
//   campaign.
// - The seller says which market each campaign belongs to, by hand (`assign`). Nothing is ever
//   assigned or moved on its own, so the spend of a market is exactly the campaigns chosen for
//   it. Until a campaign has a market its spend counts for Ateneo as a whole and for no market.
//   A campaign the seller marked as not applying (`exclude`) counts nowhere at all; it is still
//   imported, so it can be counted again with its whole history.
// - A market with imported campaigns uses their spend in every balance; the totals typed by
//   hand (ad_totals.ts) are only what a market without any falls back to.
// - A market without campaigns leaves its spend pending, unless the seller said it runs none
//   (`setNoCampaigns`): then it spent nothing, like a market whose campaigns add up to zero.
// - Meta blocks an app for little, so the import asks for as little as it can: one request at a
//   time, a run ends at the first answer that is not a yes, the first import walks back slowly
//   and one account at a time, and a portfolio Meta turned down rests longer each time.
const HOURLY_DAYS = 390; // Meta keeps hours for 13 months; before that the import is by day.
const RECENT_DAYS = 2;
const CHUNK_DAYS = 7;
// The first import asks for one account week, then waits this long before the next one.
const BACKFILL_PACE_MS = 30_000;
// A walk that took no step for this long has stopped, and a good sync may start it again.
const BACKFILL_RETRY_MS = 60 * 60_000;
// A portfolio Meta turned down, or whose quota is running out, is asked again by the next
// scheduled sync the first time, and after twice as long each time in a row, up to MAX_REST_MS.
// The slack lets the run that is due right then go ahead.
const SYNC_MS = SPEND_SYNC_MINUTES * 60_000;
const MAX_REST_MS = 6 * 60 * 60_000;
const REST_SLACK_MS = 5 * 60_000;
const restFor = (failures: number) => Math.min(SYNC_MS * 2 ** (failures - 1), MAX_REST_MS) - REST_SLACK_MS;
const STATUSES = ['ACTIVE', 'PAUSED', 'DELETED', 'ARCHIVED', 'IN_PROCESS', 'WITH_ISSUES'];
const UNIDENTIFIED = 'unidentified-';
// An account day may differ this much, in cents, from the sum of its campaigns before the
// difference counts as spend Meta did not list. The seller's choice: below it, it is noise.
const UNIDENTIFIED_TOLERANCE = 400;

type Account = Doc<'adAccounts'>;
type Listed = { account_id?: string; name?: string; currency?: string; timezone_name?: string };
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);
const slow = (error: unknown) => error instanceof MetaAdsError && error.slow;
// The accounts whose spend is imported, the ones that failed last time at the end: a run ends
// at the first failure, and that way it has imported the others by then.
const importable = (rows: Account[]) => rows.filter(row => row.visible && !row.closedAt && row.currency === BASE_CURRENCY)
  .sort((a, b) => Number(Boolean(a.error)) - Number(Boolean(b.error)));
const cleanName = (name: string) => cleanAttribution({ campaign: name })?.campaign ?? '';

const refs = {
  saveAccounts: makeFunctionReference<'mutation', { portfolio: string; accounts: { accountId: string; name: string; currency: string; timeZone: string }[] | null; error?: string }, Account[]>('ad_spend:saveAccounts'),
  saveDay: makeFunctionReference<'mutation', { accountId: string; day: string; rows: SpendRow[] }, null>('ad_spend:saveDay'),
  markSynced: makeFunctionReference<'mutation', { accountId: string; at: number; since: string }, null>('ad_spend:markSynced'),
  keepPortfolios: makeFunctionReference<'mutation', { portfolios: string[] }, null>('ad_spend:keepPortfolios'),
  markError: makeFunctionReference<'mutation', { accountId: string; error: string }, null>('ad_spend:markError'),
  setBackfill: makeFunctionReference<'mutation', { accountId: string; firstDay?: string; backfill?: string | null }, null>('ad_spend:setBackfill'),
  walk: makeFunctionReference<'query', Record<string, never>, { next: Account | null; walkedAt: number }>('ad_spend:walk'),
  backfill: makeFunctionReference<'action', Record<string, never>, null>('ad_spend:backfill'),
  resting: makeFunctionReference<'query', { portfolio: string }, boolean>('ad_spend:resting'),
  rest: makeFunctionReference<'mutation', { portfolio: string; failed: boolean }, null>('ad_spend:rest'),
  saveRun: makeFunctionReference<'mutation', Omit<Doc<'adRuns'>, '_id' | '_creationTime'>, null>('ad_spend:saveRun'),
};

// Every account day from `since` to `until`, with its campaign rows. A day Meta says nothing
// about comes back empty, so what was stored for it is removed.
async function fetchDays(account: Account, access: MetaAccess, since: string, until: string, today: string) {
  const path = `act_${account.accountId}/insights`;
  const range = { time_range: JSON.stringify({ since, until }), time_increment: 1, limit: 500 };
  const hourly = since >= shiftDate(today, -HOURLY_DAYS);
  const campaigns = await graphRows<Record<string, unknown>>(path, {
    ...range, level: 'campaign', fields: 'campaign_id,campaign_name,spend,impressions,inline_link_clicks',
    // Archived and deleted campaigns spent too.
    filtering: JSON.stringify([{ field: 'campaign.effective_status', operator: 'IN', value: STATUSES }]),
    ...(hourly ? { breakdowns: HOURLY_BREAKDOWN } : {}),
  }, access);
  const totals = await graphRows<Record<string, unknown>>(path, { ...range, level: 'account', fields: 'spend,impressions,inline_link_clicks' }, access);
  const days = new Map<string, SpendRow[]>();
  for (let day = since; day <= until; day = shiftDate(day, 1)) days.set(day, []);
  for (const raw of campaigns) {
    const row = readInsight(raw, account.timeZone);
    if (!row.campaignId) throw new Error('Meta sent a row without its campaign');
    days.get(row.day)?.push(row);
  }
  for (const raw of totals) {
    const total = readInsight(raw, account.timeZone);
    const rows = days.get(total.day);
    if (!rows) continue;
    const listed = sumFigures(rows);
    const missing = total.spend - listed.spend;
    if (missing <= UNIDENTIFIED_TOLERANCE) continue;
    rows.push({
      campaignId: UNIDENTIFIED + account.accountId, name: 'Gasto sin identificar · ' + account.name, unidentified: true,
      day: total.day, start: startOfDate(total.day, account.timeZone), span: 'day', spend: missing,
      impressions: Math.max(0, total.impressions - listed.impressions), clicks: Math.max(0, total.clicks - listed.clicks),
    });
  }
  return days;
}

// Imports a stretch of account days, one week per request.
async function importDays(ctx: ActionCtx, account: Account, access: MetaAccess, since: string, until: string, today: string) {
  for (let from = since; from <= until; from = shiftDate(from, CHUNK_DAYS)) {
    const last = shiftDate(from, CHUNK_DAYS - 1);
    const days = await fetchDays(account, access, from, last < until ? last : until, today);
    for (const [day, rows] of days) await ctx.runMutation(refs.saveDay, { accountId: account.accountId, day, rows });
  }
}

// One pass over every portfolio: discover its accounts and import their last `days` account
// days. An account that went without a good sync for longer than that is imported from the day
// of its last one, so no day is ever skipped.
// The first answer of Meta that is not a yes ends the pass of that portfolio: nothing else is
// asked until the next one. A `patient` pass, the scheduled one, also leaves a portfolio alone
// while it rests. How the pass went is kept as the state of its kind (adRuns), unless it asked
// Meta nothing: then what the last one that did found is still what there is to know.
async function runSync(ctx: ActionCtx, days: number, patient: boolean) {
  const errors: string[] = [];
  let synced = 0;
  let expected = 0;
  let clean = true;
  const tokens = adsTokens();
  await ctx.runMutation(refs.keepPortfolios, { portfolios: tokens.map(entry => entry.label) });
  for (const access of tokens) {
    if (patient && await ctx.runQuery(refs.resting, { portfolio: access.label })) { clean = false; continue; }
    let listed: Listed[] | null = null;
    let failure: unknown;
    try { listed = await graphRows<Listed>('me/adaccounts', { fields: 'account_id,name,currency,timezone_name', limit: 100 }, access); }
    catch (error) { failure = error; }
    const accounts = await ctx.runMutation(refs.saveAccounts, {
      portfolio: access.label, ...(failure ? { error: message(failure) } : {}),
      accounts: listed && listed.flatMap(row => row.account_id && row.currency && row.timezone_name
        ? [{ accountId: row.account_id, name: (row.name ?? '').trim() || row.account_id, currency: row.currency, timeZone: row.timezone_name }] : []),
    });
    expected += accounts.length;
    for (const account of listed ? accounts : []) {
      const at = Date.now();
      const today = dateKey(at, account.timeZone);
      const recent = shiftDate(today, 1 - days);
      const last = account.syncedAt ? dateKey(account.syncedAt, account.timeZone) : recent;
      const since = last < recent ? last : recent;
      try {
        await importDays(ctx, account, access, since, today, today);
        await ctx.runMutation(refs.markSynced, { accountId: account.accountId, at, since });
        synced++;
      } catch (error) {
        failure = error;
        await ctx.runMutation(refs.markError, { accountId: account.accountId, error: message(error) });
        break;
      }
    }
    if (failure) { clean = false; errors.push(message(failure)); }
    // A refusal that is about the whole token, not about one account, makes the portfolio rest.
    await ctx.runMutation(refs.rest, { portfolio: access.label, failed: !listed || slow(failure) || access.used >= USAGE_LIMIT });
  }
  // The first import of the accounts walks back on its own; a walk that stopped starts again.
  const walk = clean ? await ctx.runQuery(refs.walk, {}) : null;
  if (walk?.next && Date.now() - walk.walkedAt > BACKFILL_RETRY_MS) {
    await ctx.runMutation(refs.setBackfill, { accountId: walk.next.accountId });
    await ctx.scheduler.runAfter(BACKFILL_PACE_MS, refs.backfill, {});
  }
  // With one decimal: the share of the quota a few requests use is a fraction of one percent.
  const usage = Math.round(Math.max(0, ...tokens.map(entry => entry.used)) * 10) / 10;
  const requests = tokens.reduce((total, entry) => total + entry.requests, 0);
  if (requests) {
    await ctx.runMutation(refs.saveRun, {
      kind: days > RECENT_DAYS ? 'daily' : 'recent', at: Date.now(), manual: !patient, synced, accounts: expected, requests, usage, errors,
    });
  }
  return { synced, errors, usage };
}

// The cron runs in every environment, and only production sets META_ADS_AUTO_SYNC, so a
// development deployment does not spend the quota of the same ad accounts.
// `force` is for a run by hand from the command line, where no cron passes it: like the button
// of the panel, it also asks a portfolio that is resting.
export const sync = internalAction({
  args: { days: v.optional(v.number()), force: v.optional(v.boolean()) },
  handler: async (ctx, { days, force }) => force || process.env.META_ADS_AUTO_SYNC === 'true' ? runSync(ctx, days ?? RECENT_DAYS, !force) : null,
});

export const refresh = action({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    if (!adsTokens().length) fail('La importación del gasto de Meta no está configurada.');
    return runSync(ctx, RECENT_DAYS, false);
  },
});

// The first import: one account week further back each step, one account at a time and
// BACKFILL_PACE_MS apart, until every account got to the first day it spent. A failure ends
// the walk, and the next good sync starts it again.
export const backfill = internalAction({
  args: {},
  handler: async ctx => {
    const { next: account } = await ctx.runQuery(refs.walk, {});
    const access = account && adsTokens().find(entry => entry.label === account.portfolio);
    if (!account?.backfill || !access || await ctx.runQuery(refs.resting, { portfolio: account.portfolio })) return null;
    const { accountId } = account;
    await ctx.runMutation(refs.setBackfill, { accountId });
    try {
      let { firstDay } = account;
      if (!firstDay) {
        const delivered = await graphRows<{ date_start?: string }>(`act_${accountId}/insights`, { level: 'account', date_preset: 'maximum', time_increment: 1, fields: 'spend', limit: 500 }, access);
        firstDay = delivered.map(row => row.date_start ?? '').filter(Boolean).sort()[0];
      }
      const until = shiftDate(account.backfill, -1);
      if (!firstDay || until < firstDay) {
        await ctx.runMutation(refs.setBackfill, { accountId, ...(firstDay ? { firstDay } : {}), backfill: null });
      } else {
        const start = shiftDate(until, 1 - CHUNK_DAYS);
        const since = start < firstDay ? firstDay : start;
        await importDays(ctx, account, access, since, until, dateKey(Date.now(), account.timeZone));
        await ctx.runMutation(refs.setBackfill, { accountId, firstDay, backfill: since <= firstDay ? null : since });
      }
      await ctx.scheduler.runAfter(BACKFILL_PACE_MS, refs.backfill, {});
    } catch (error) {
      await ctx.runMutation(refs.markError, { accountId, error: message(error) });
      if (slow(error)) await ctx.runMutation(refs.rest, { portfolio: account.portfolio, failed: true });
    }
    return null;
  },
});

const runOf = (ctx: QueryCtx, kind: Doc<'adRuns'>['kind']) => ctx.db.query('adRuns').withIndex('by_kind', q => q.eq('kind', kind)).unique();

export const saveRun = internalMutation({
  args: adRun,
  handler: async (ctx, run) => {
    const previous = await runOf(ctx, run.kind);
    if (previous) await ctx.db.replace(previous._id, run);
    else await ctx.db.insert('adRuns', run);
    return null;
  },
});

// Until when the scheduled sync leaves Meta alone after being turned down, or null.
async function restingUntil(ctx: QueryCtx) {
  const rest = Math.max(0, ...(await ctx.db.query('adPortfolios').collect()).map(row => row.retryAt));
  return rest > Date.now() ? rest : null;
}

// How the last pass of each kind went, or null for one that never ran.
async function lastRuns(ctx: QueryCtx) {
  const view = (run: Doc<'adRuns'> | null) => run && { at: run.at, manual: run.manual, synced: run.synced, accounts: run.accounts, requests: run.requests, usage: run.usage, errors: run.errors };
  return { recent: view(await runOf(ctx, 'recent')), daily: view(await runOf(ctx, 'daily')) };
}

// Whether the import needs the seller's attention, for the mark of the menu: the scheduled sync
// is resting, or the last pass of either kind ended in an error. Not while it is not configured.
export const health = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    if (!adsTokens().length) return { failing: false };
    const { recent, daily } = await lastRuns(ctx);
    return { failing: Boolean(await restingUntil(ctx)) || [recent, daily].some(run => run && run.errors.length > 0) };
  },
});

const accountOf = (ctx: QueryCtx, accountId: string) => ctx.db.query('adAccounts').withIndex('by_account', q => q.eq('accountId', accountId)).unique();

// The account whose first import walks back next, and when the walk last took a step.
export const walk = internalQuery({
  args: {},
  handler: async ctx => {
    const accounts = await ctx.db.query('adAccounts').collect();
    return { next: importable(accounts).find(row => row.backfill) ?? null, walkedAt: Math.max(0, ...accounts.map(row => row.backfillAt ?? 0)) };
  },
});

const portfolioOf = (ctx: QueryCtx, label: string) => ctx.db.query('adPortfolios').withIndex('by_label', q => q.eq('label', label)).unique();

export const resting = internalQuery({
  args: { portfolio: v.string() },
  handler: async (ctx, { portfolio }) => ((await portfolioOf(ctx, portfolio))?.retryAt ?? 0) > Date.now(),
});

// What a pass says about a portfolio: turned down again, or answered and free of its rest.
export const rest = internalMutation({
  args: { portfolio: v.string(), failed: v.boolean() },
  handler: async (ctx, { portfolio, failed }) => {
    const row = await portfolioOf(ctx, portfolio);
    if (!failed) { if (row) await ctx.db.delete(row._id); return null; }
    const failures = (row?.failures ?? 0) + 1;
    const state = { failures, retryAt: Date.now() + restFor(failures) };
    if (row) await ctx.db.patch(row._id, state);
    else await ctx.db.insert('adPortfolios', { label: portfolio, ...state });
    return null;
  },
});

// `accounts` is what Meta listed for the portfolio, or null when the list failed: then no
// account is taken for lost, and none is asked about either. Returns the ones to import.
export const saveAccounts = internalMutation({
  args: {
    portfolio: v.string(), error: v.optional(v.string()),
    accounts: v.union(v.null(), v.array(v.object({ accountId: v.string(), name: v.string(), currency: v.string(), timeZone: v.string() }))),
  },
  handler: async (ctx, { portfolio, accounts, error }) => {
    const now = Date.now();
    const listed = new Set<string>();
    for (const found of accounts ?? []) {
      listed.add(found.accountId);
      const row = await accountOf(ctx, found.accountId);
      if (row) await ctx.db.patch(row._id, { ...found, portfolio, visible: true });
      else await ctx.db.insert('adAccounts', { ...found, portfolio, visible: true, backfill: dateKey(now, found.timeZone) });
    }
    const known = (await ctx.db.query('adAccounts').collect()).filter(row => row.portfolio === portfolio);
    for (const row of known) {
      if (accounts && !listed.has(row.accountId) && row.visible) { await ctx.db.patch(row._id, { visible: false }); row.visible = false; }
      if (!accounts && error) await ctx.db.patch(row._id, { error, errorAt: now });
    }
    return importable(known);
  },
});

// An account of a portfolio that is no longer configured has no token to be seen with.
export const keepPortfolios = internalMutation({
  args: { portfolios: v.array(v.string()) },
  handler: async (ctx, { portfolios }) => {
    for (const row of await ctx.db.query('adAccounts').collect()) {
      if (row.visible && !portfolios.includes(row.portfolio)) await ctx.db.patch(row._id, { visible: false });
    }
    return null;
  },
});

export const markSynced = internalMutation({
  args: { accountId: v.string(), at: v.number(), since: v.string() },
  handler: async (ctx, { accountId, at, since }) => {
    const row = await accountOf(ctx, accountId);
    if (!row) return null;
    await ctx.db.patch(row._id, { syncedAt: at, error: undefined, errorAt: undefined, ...(row.backfill && since < row.backfill ? { backfill: since } : {}) });
    return null;
  },
});

export const markError = internalMutation({
  args: { accountId: v.string(), error: v.string() },
  handler: async (ctx, { accountId, error }) => {
    const row = await accountOf(ctx, accountId);
    if (row) await ctx.db.patch(row._id, { error, errorAt: Date.now() });
    return null;
  },
});

// Without `backfill` it only notes that a walk is running; null says the walk got to the end.
// The walk only moves back: a sync that meanwhile imported further is not undone.
export const setBackfill = internalMutation({
  args: { accountId: v.string(), firstDay: v.optional(v.string()), backfill: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { accountId, firstDay, backfill }) => {
    const row = await accountOf(ctx, accountId);
    if (!row) return null;
    const reached = typeof backfill === 'string' && row.backfill && row.backfill < backfill ? row.backfill : backfill;
    await ctx.db.patch(row._id, {
      backfillAt: Date.now(), ...(firstDay ? { firstDay } : {}),
      ...(reached === undefined || !row.backfill ? {} : { backfill: reached ?? undefined }),
    });
    return null;
  },
});

const spendRow = v.object({
  campaignId: v.string(), name: v.string(), day: v.string(), start: v.number(), span: v.union(v.literal('hour'), v.literal('day')),
  spend: v.number(), impressions: v.number(), clicks: v.number(), unidentified: v.optional(v.boolean()),
});

// Replaces one account day. Only the rows that changed are written; the campaign totals move by
// the difference and the business days those hours fall in are added up again.
export const saveDay = internalMutation({
  args: { accountId: v.string(), day: v.string(), rows: v.array(spendRow) },
  handler: async (ctx, { accountId, day, rows }) => {
    const key = (row: { campaignId: string; start: number }) => row.campaignId + '|' + row.start;
    const stored = new Map((await ctx.db.query('adSpend').withIndex('by_account_day', q => q.eq('accountId', accountId).eq('day', day)).collect()).map(row => [key(row), row]));
    const changes = new Map<string, Figures & { days: Set<string> }>();
    const change = (row: { campaignId: string; start: number }) => {
      const entry = changes.get(row.campaignId) ?? { ...noFigures(), days: new Set<string>() };
      changes.set(row.campaignId, entry);
      entry.days.add(dateKey(row.start, business.timeZone));
      return entry;
    };
    const campaigns = new Map<string, Doc<'adCampaigns'>>();
    for (const { name, unidentified, ...row } of rows) {
      if (!campaigns.has(row.campaignId)) {
        const found = await ctx.db.query('adCampaigns').withIndex('by_campaign', q => q.eq('campaignId', row.campaignId)).unique();
        const clean = unidentified ? '' : cleanName(name);
        const id = found?._id ?? await ctx.db.insert('adCampaigns', {
          accountId, campaignId: row.campaignId, name, cleanName: clean, spend: 0, impressions: 0, clicks: 0, ...(unidentified ? { unidentified } : {}),
        });
        if (found && (found.name !== name || found.cleanName !== clean)) await ctx.db.patch(id, { name, cleanName: clean });
        campaigns.set(row.campaignId, (await ctx.db.get(id))!);
      }
      const previous = stored.get(key(row));
      stored.delete(key(row));
      if (previous && FIGURES.every(field => previous[field] === row[field]) && previous.span === row.span) continue;
      const entry = change(row);
      addFigures(entry, row);
      if (previous) addFigures(entry, previous, -1);
      if (previous) await ctx.db.patch(previous._id, row);
      else await ctx.db.insert('adSpend', { accountId, ...row });
    }
    for (const gone of stored.values()) {
      addFigures(change(gone), gone, -1);
      await ctx.db.delete(gone._id);
    }
    for (const [campaignId, entry] of changes) {
      const campaign = campaigns.get(campaignId) ?? await ctx.db.query('adCampaigns').withIndex('by_campaign', q => q.eq('campaignId', campaignId)).unique();
      if (campaign) await ctx.db.patch(campaign._id, Object.fromEntries(FIGURES.map(field => [field, campaign[field] + entry[field]])));
      for (const businessDay of entry.days) await addUpDay(ctx, campaignId, businessDay);
    }
    return null;
  },
});

async function addUpDay(ctx: MutationCtx, campaignId: string, day: string) {
  const from = startOfDate(day, business.timeZone);
  const to = startOfDate(shiftDate(day, 1), business.timeZone);
  const hours = await ctx.db.query('adSpend').withIndex('by_campaign_start', q => q.eq('campaignId', campaignId).gte('start', from).lt('start', to)).collect();
  const saved = await ctx.db.query('adSpendDays').withIndex('by_campaign_day', q => q.eq('campaignId', campaignId).eq('day', day)).unique();
  if (!hours.length) { if (saved) await ctx.db.delete(saved._id); return; }
  const total = sumFigures(hours);
  if (saved) await ctx.db.patch(saved._id, total);
  else await ctx.db.insert('adSpendDays', { campaignId, day, ...total });
}

// The seller's word on which market a campaign belongs to; null leaves it without one. It
// stays until the seller changes it: no import touches it.
export const assign = mutation({
  args: { campaignId: v.string(), storeId: v.union(v.id('stores'), v.null()) },
  handler: async (ctx, { campaignId, storeId }) => {
    await requireAdmin(ctx);
    const campaign = await ctx.db.query('adCampaigns').withIndex('by_campaign', q => q.eq('campaignId', campaignId)).unique();
    if (!campaign) fail('La campaña ya no está en la importación.');
    const store = storeId && await ctx.db.get(storeId);
    if (storeId && !store) fail('El mercado ya no existe.');
    // Choosing a market for it says it applies, and that the market has a campaign.
    await ctx.db.patch(campaign._id, { storeId: storeId ?? undefined, ...(storeId ? { excluded: undefined } : {}) });
    if (store?.noCampaigns) await ctx.db.patch(store._id, { noCampaigns: undefined });
    return null;
  },
});

// The seller's word that a market runs no ad campaign: it spent nothing, so its balances stop
// waiting for a spend, whatever was typed for it by hand. Only a market without campaigns can
// be marked, and it stays marked until the seller unmarks it or gives it a campaign.
export const setNoCampaigns = mutation({
  args: { storeId: v.id('stores'), noCampaigns: v.boolean() },
  handler: async (ctx, { storeId, noCampaigns }) => {
    await requireAdmin(ctx);
    if (!await ctx.db.get(storeId)) fail('El mercado ya no existe.');
    if (noCampaigns && await ctx.db.query('adCampaigns').withIndex('by_store', q => q.eq('storeId', storeId)).first()) {
      fail('Este mercado tiene campañas de Meta. Quitalas antes de marcarlo sin campaña.');
    }
    await ctx.db.patch(storeId, { noCampaigns: noCampaigns || undefined });
    return null;
  },
});

// The seller's word that a campaign does not apply: it leaves its market and every balance,
// until the seller counts it again.
export const exclude = mutation({
  args: { campaignId: v.string(), excluded: v.boolean() },
  handler: async (ctx, { campaignId, excluded }) => {
    await requireAdmin(ctx);
    const campaign = await ctx.db.query('adCampaigns').withIndex('by_campaign', q => q.eq('campaignId', campaignId)).unique();
    if (!campaign) fail('La campaña ya no está en la importación.');
    await ctx.db.patch(campaign._id, excluded ? { excluded: true, storeId: undefined } : { excluded: undefined });
    return null;
  },
});

// Only an account the token no longer sees can be given up; it comes back by hand once it is
// seen again. Closed, it counts as covered with no spend from its last good import on.
export const closeAccount = mutation({
  args: { accountId: v.string(), closed: v.boolean() },
  handler: async (ctx, { accountId, closed }) => {
    await requireAdmin(ctx);
    const row = await accountOf(ctx, accountId);
    if (!row) fail('La cuenta publicitaria ya no está en la importación.');
    if (closed && row.visible) fail('La cuenta sigue visible para el token. Solo se puede dar de baja una cuenta que dejó de verse.');
    if (!closed && !row.visible) fail('La cuenta todavía no volvió a verse.');
    await ctx.db.patch(row._id, { closedAt: closed ? row.syncedAt ?? Date.now() : undefined });
    return null;
  },
});

const campaignView = (row: Doc<'adCampaigns'>) => ({
  campaignId: row.campaignId, accountId: row.accountId, name: row.name, cleanName: row.cleanName, storeId: row.storeId ?? null,
  excluded: Boolean(row.excluded), unidentified: Boolean(row.unidentified), spend: row.spend, impressions: row.impressions, clicks: row.clicks,
});

// What a report of one market needs before it reads any spend: its campaigns, or the seller's
// word that it runs none, and how far each of its ad accounts is imported.
export const inputs = internalQuery({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    const campaigns = await ctx.db.query('adCampaigns').withIndex('by_store', q => q.eq('storeId', storeId)).collect();
    const own = new Set(campaigns.map(row => row.accountId));
    const accounts = (await ctx.db.query('adAccounts').collect()).filter(row => own.has(row.accountId)).map(row => ({
      accountId: row.accountId, name: row.name, syncedAt: row.syncedAt ?? null, closedAt: row.closedAt ?? null,
      coveredFrom: row.backfill ? startOfDate(row.backfill, row.timeZone) : null,
    }));
    return { campaigns: campaigns.map(campaignView), noCampaigns: Boolean((await ctx.db.get(storeId))?.noCampaigns), accounts };
  },
});

// A campaign's spend by clock hour between two instants, and by business day between two dates.
export const hours = internalQuery({
  args: { campaignId: v.string(), from: v.number(), to: v.number(), paginationOpts: paginationOptsValidator },
  handler: (ctx, { campaignId, from, to, paginationOpts }) => ctx.db.query('adSpend')
    .withIndex('by_campaign_start', q => q.eq('campaignId', campaignId).gte('start', from).lt('start', to)).paginate(paginationOpts),
});

export const days = internalQuery({
  args: { campaignId: v.string(), from: v.string(), to: v.string(), paginationOpts: paginationOptsValidator },
  handler: (ctx, { campaignId, from, to, paginationOpts }) => ctx.db.query('adSpendDays')
    .withIndex('by_campaign_day', q => q.eq('campaignId', campaignId).gte('day', from).lte('day', to)).paginate(paginationOpts),
});

// What the import knows, for the panel: the accounts, each marked when the given market has
// campaigns in it, every campaign with its market, for the seller to choose, and the ones still
// without a market. One of those that spent nothing changes no balance, so it is not listed,
// and neither is one the seller said does not apply.
// `restingUntil`: until when the scheduled sync leaves Meta alone after being turned down.
// `runs`: how the last pass of each kind went.
export const status = query({
  args: { storeId: v.optional(v.id('stores')) },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const campaigns = await ctx.db.query('adCampaigns').collect();
    const own = storeId ? campaigns.filter(row => row.storeId === storeId) : [];
    const ownAccounts = new Set(own.map(row => row.accountId));
    const accounts = (await ctx.db.query('adAccounts').collect()).map(row => ({
      accountId: row.accountId, name: row.name, visible: row.visible, closedAt: row.closedAt ?? null, syncedAt: row.syncedAt ?? null, error: row.error ?? null, errorAt: row.errorAt ?? null,
      ignored: row.currency !== BASE_CURRENCY, backfilling: row.currency === BASE_CURRENCY && Boolean(row.backfill),
      inMarket: ownAccounts.has(row.accountId),
    }));
    return {
      configured: adsTokens().length > 0, autoSync: process.env.META_ADS_AUTO_SYNC === 'true', accounts,
      restingUntil: await restingUntil(ctx), runs: await lastRuns(ctx),
      campaigns: campaigns.map(campaignView),
      unassigned: campaigns.filter(row => !row.storeId && !row.excluded && row.spend > 0).map(campaignView),
    };
  },
});
