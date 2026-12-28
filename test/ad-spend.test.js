import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { ADMIN, backend, mockMetaAds, openStore, rows, signedIn } from './helpers';
import { cleanAttribution } from '../shared/attribution.js';
import { dateKey, shiftDate, startOfDate, startOfHour } from '../shared/analytics.js';
import { campaignChoices } from '../src/lib/ad-spend.js';

const TOKEN = 'EAAtest-token';
// "Now" is 19:00 in Bangkok of the business day TODAY: early morning of the same date in Los
// Angeles. Two days ahead on purpose: the test backend never dates a document before one it
// already stored, and the admin's session is still open.
const HOUR = 3_600_000;
const ZONE = 'Asia/Bangkok';
const TODAY = shiftDate(dateKey(Date.now(), ZONE), 2);
const YESTERDAY = shiftDate(TODAY, -1);
const NOW = startOfDate(TODAY, ZONE) + 19 * HOUR;
const LA = { account_id: '111', name: 'Digital Books ', currency: 'USD', timezone_name: 'America/Los_Angeles' };
const BANGKOK = { account_id: '222', name: 'Ebooks', currency: 'USD', timezone_name: 'Asia/Bangkok' };
const DIRHAMS = { account_id: '333', name: 'GoldenSpark', currency: 'AED', timezone_name: 'UTC' };
// The campaigns the panel lists as still to be placed, out of what the import knows.
const toPlace = status => campaignChoices(status.campaigns).map(row => row.campaignId);
const spent = (campaign, day, hour, spend, extra = {}) => ({ account: '111', campaign, name: `Campaña ${campaign}`, day, hour, spend, impressions: 100, clicks: 5, ...extra });

beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('META_ADS_TOKENS', JSON.stringify({ principal: TOKEN }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Two markets of two offers, then the clock stops at NOW. `sync` imports like the panel does
// and lets the first import of a new account walk back to its first day. `assign` is the
// seller choosing the market of a campaign.
async function setup(meta = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const storeId = (await openStore(admin, { name: 'Uno' })).storeId;
  const other = (await openStore(admin, { name: 'Dos' })).storeId;
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const ads = mockMetaAds({ accounts: [LA], ...meta });
  const sync = async () => {
    const result = await admin.action(api.ad_spend.refresh, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return result;
  };
  let views = 0;
  const visit = (store, attribution) => t.run(ctx => ctx.db.insert('pageViews', { storeId: store, deviceType: 'desktop', day: YESTERDAY, page: 'landing', eventId: `view-${++views}`, attribution: cleanAttribution(attribution) }));
  // Absent fields come back as undefined, so a test can say a campaign has no market.
  const campaign = async id => {
    const row = (await rows(t, 'adCampaigns')).find(found => found.campaignId === id);
    return row && { storeId: undefined, unidentified: undefined, excluded: undefined, ...row };
  };
  const assign = (campaignId, store) => admin.mutation(api.ad_spend.assign, { campaignId, storeId: store });
  return { t, admin, storeId, other, ads, sync, visit, campaign, assign };
}

describe('importing Meta ad spend', () => {
  it('discovers the accounts of the token, skips other currencies and stores each hour at its instant', async () => {
    const { t, ads, sync, campaign } = await setup({
      accounts: [LA, BANGKOK, DIRHAMS],
      rows: [spent('c1', YESTERDAY, 19, 541, { impressions: 480, clicks: 7 }), spent('c1', YESTERDAY, 20, 100), { ...spent('c2', TODAY, 10, 200), account: '222' }, { ...spent('c3', TODAY, 1, 900), account: '333' }],
    });
    expect(await sync()).toEqual({ synced: 2, errors: [], usage: 0 });
    const accounts = await rows(t, 'adAccounts');
    expect(accounts.map(row => [row.accountId, row.name, row.currency, row.timeZone, row.visible])).toEqual([
      ['111', 'Digital Books', 'USD', 'America/Los_Angeles', true], ['222', 'Ebooks', 'USD', 'Asia/Bangkok', true], ['333', 'GoldenSpark', 'AED', 'UTC', true],
    ]);
    expect(accounts[0]).toMatchObject({ portfolio: 'principal', syncedAt: NOW, firstDay: YESTERDAY });
    expect(accounts.every(row => row.backfill === undefined || row.accountId === '333')).toBe(true);
    expect(ads.requests.some(request => request.path.includes('333'))).toBe(false);
    // The evening of yesterday in Los Angeles is the morning of today in Bangkok.
    const hours = (await rows(t, 'adSpend')).filter(row => row.campaignId === 'c1').sort((a, b) => a.start - b.start);
    expect(hours.map(row => [row.start, row.span, row.day, row.spend, row.impressions, row.clicks])).toEqual([
      [startOfHour(YESTERDAY, 19, LA.timezone_name), 'hour', YESTERDAY, 541, 480, 7], [startOfHour(YESTERDAY, 20, LA.timezone_name), 'hour', YESTERDAY, 100, 100, 5],
    ]);
    expect(dateKey(hours[0].start, ZONE)).toBe(TODAY);
    expect((await rows(t, 'adSpendDays')).map(row => [row.campaignId, row.day, row.spend]).sort()).toEqual([['c1', TODAY, 641], ['c2', TODAY, 200]]);
    expect(await campaign('c1')).toMatchObject({ accountId: '111', name: 'Campaña c1', cleanName: 'Campaña c1', spend: 641, impressions: 580, clicks: 12, storeId: undefined });
  });

  it('replaces a day instead of repeating it, moving the totals by what changed', async () => {
    const { t, ads, sync, campaign } = await setup({ rows: [spent('c1', YESTERDAY, 19, 541), spent('c1', YESTERDAY, 20, 100)] });
    await sync();
    await sync();
    expect(await rows(t, 'adSpend')).toHaveLength(2);
    ads.rows[0].spend = 600;
    ads.rows.pop();
    ads.rows.push(spent('c1', TODAY, 2, 50));
    await sync();
    expect((await rows(t, 'adSpend')).map(row => row.spend).sort((a, b) => a - b)).toEqual([50, 600]);
    expect(await campaign('c1')).toMatchObject({ spend: 650, impressions: 200, clicks: 10 });
    expect((await rows(t, 'adSpendDays')).map(row => [row.day, row.spend])).toEqual([[TODAY, 650]]);
    // A day Meta no longer reports is emptied, and its business day with it.
    ads.rows.length = 0;
    await sync();
    expect(await rows(t, 'adSpend')).toHaveLength(0);
    expect(await rows(t, 'adSpendDays')).toHaveLength(0);
    expect(await campaign('c1')).toMatchObject({ spend: 0 });
  });

  it('keeps what an account spent in a day beyond its listed campaigns, past a tolerance of USD 4', async () => {
    const { t, ads, sync, campaign } = await setup({ rows: [spent('c1', YESTERDAY, 19, 541), spent('gone', YESTERDAY, 19, 400, { unlisted: true })] });
    await sync();
    expect(await rows(t, 'adCampaigns')).toHaveLength(1);
    ads.rows[1].spend = 401;
    await sync();
    expect(await campaign('unidentified-111')).toMatchObject({ unidentified: true, storeId: undefined, spend: 401, cleanName: '', name: 'Gasto sin identificar · Digital Books' });
    expect((await rows(t, 'adSpend')).find(row => row.campaignId === 'unidentified-111')).toMatchObject({ span: 'day', spend: 401 });
    // Back within the tolerance, what had been kept is removed.
    ads.rows[1].spend = 399;
    await sync();
    expect(await campaign('unidentified-111')).toMatchObject({ spend: 0 });
  });

  it('reads every page with the cursor and walks a new account back to its first day', async () => {
    const days = [-24, -16, -8, -1].map(offset => shiftDate(TODAY, offset));
    const { t, ads, sync } = await setup({ pageSize: 1, rows: days.flatMap(day => [spent('c1', day, 3, 100), spent('c2', day, 4, 10)]) });
    await sync();
    expect((await rows(t, 'adSpend')).reduce((sum, row) => sum + row.spend, 0)).toBe(440);
    expect((await rows(t, 'adAccounts'))[0]).toMatchObject({ firstDay: shiftDate(TODAY, -24) });
    expect((await rows(t, 'adAccounts'))[0].backfill).toBeUndefined();
    expect(ads.requests.some(request => request.params.after)).toBe(true);
    expect(ads.requests.every(request => request.params.access_token === TOKEN)).toBe(true);
  });

  it('asks nothing else once Meta turns a request down, and never stores the token', async () => {
    const { t, ads, sync } = await setup({ accounts: [LA, BANGKOK], rows: [{ ...spent('c2', TODAY, 10, 200), account: '222' }] });
    const asked = () => ads.requests.splice(0).map(request => request.path);
    ads.failAccounts.add('111');
    expect(await sync()).toEqual({ synced: 0, errors: ['User request limit reached (Meta 17)'], usage: 0 });
    expect(asked()).toEqual(['me/adaccounts', 'act_111/insights']);
    let [failed, fine] = await rows(t, 'adAccounts');
    expect(failed).toMatchObject({ error: 'User request limit reached (Meta 17)', errorAt: NOW });
    expect(failed.syncedAt).toBeUndefined();
    expect(fine.syncedAt).toBeUndefined();
    // The next run starts with the accounts that did not fail, so one of them holds no other back.
    expect(await sync()).toMatchObject({ synced: 1, errors: ['User request limit reached (Meta 17)'] });
    expect(asked().slice(0, 3)).toEqual(['me/adaccounts', 'act_222/insights', 'act_222/insights']);
    [failed, fine] = await rows(t, 'adAccounts');
    expect(fine).toMatchObject({ syncedAt: NOW });
    expect(fine.error).toBeUndefined();
    // The list of accounts fails: no account is asked about, and none is taken for lost.
    ads.failAccounts.clear();
    ads.failList = true;
    expect(await sync()).toEqual({ synced: 0, errors: ['Invalid OAuth access token [token] (Meta 190)'], usage: 0 });
    expect(asked()).toEqual(['me/adaccounts']);
    expect((await rows(t, 'adAccounts')).map(row => [row.visible, row.error])).toEqual([[true, 'Invalid OAuth access token [token] (Meta 190)'], [true, 'Invalid OAuth access token [token] (Meta 190)']]);
    expect(JSON.stringify(await rows(t, 'adAccounts'))).not.toContain(TOKEN);
  });

  it('leaves a portfolio Meta turned down alone for longer each time, unless the seller asks', async () => {
    const { t, admin, ads, sync } = await setup({ rows: [spent('c1', YESTERDAY, 19, 541)] });
    vi.stubEnv('META_ADS_AUTO_SYNC', 'true');
    const MINUTE = 60_000;
    // What the scheduled sync asked Meta, run at a minute counted from now.
    const scheduled = async minute => {
      vi.setSystemTime(NOW + minute * MINUTE);
      ads.requests.length = 0;
      await t.action(api.ad_spend.sync, {});
      return ads.requests.length;
    };
    ads.failList = true;
    expect(await scheduled(0)).toBe(1);
    expect(await rows(t, 'adPortfolios')).toMatchObject([{ label: 'principal', failures: 1 }]);
    // The first refusal waits for the next run; the second one skips a run, the third three.
    expect(await scheduled(10)).toBe(0);
    expect(await scheduled(30)).toBe(1);
    expect(await scheduled(60)).toBe(0);
    expect(await scheduled(90)).toBe(1);
    expect([await scheduled(120), await scheduled(150), await scheduled(180)]).toEqual([0, 0, 0]);
    expect(await rows(t, 'adPortfolios')).toMatchObject([{ failures: 3, retryAt: NOW + (90 + 115) * MINUTE }]);
    expect((await admin.query(api.ad_spend.status, {})).restingUntil).toBe(NOW + (90 + 115) * MINUTE);
    // The button of the panel asks anyway, and an answer ends the rest.
    ads.failList = false;
    expect(await sync()).toMatchObject({ synced: 1, errors: [] });
    expect(await rows(t, 'adPortfolios')).toEqual([]);
    expect((await admin.query(api.ad_spend.status, {})).restingUntil).toBeNull();
  });

  it('keeps how the last pass of each kind went, and marks the import while one failed or it rests', async () => {
    const { t, admin, ads, sync } = await setup({ accounts: [LA, BANGKOK, DIRHAMS], rows: [spent('c1', YESTERDAY, 19, 541)] });
    vi.stubEnv('META_ADS_AUTO_SYNC', 'true');
    const state = async () => ({ ...(await admin.query(api.ad_spend.status, {})).runs, ...(await admin.query(api.ad_spend.health, {})) });
    expect(await state()).toEqual({ recent: null, daily: null, failing: false });
    ads.usage = 12.34;
    await sync();
    // The list of accounts and two requests for each account in the base currency.
    expect(await state()).toMatchObject({ recent: { at: NOW, manual: true, synced: 2, accounts: 2, requests: 5, usage: 12.3, errors: [] }, daily: null, failing: false });
    // The daily pass is kept apart: twenty-eight days are four weeks of two requests per account.
    vi.setSystemTime(NOW + HOUR);
    await t.action(api.ad_spend.sync, { days: 28 });
    expect(await state()).toMatchObject({ recent: { at: NOW }, daily: { at: NOW + HOUR, manual: false, synced: 2, accounts: 2, requests: 17, errors: [] } });
    // A pass that fails replaces the one of its kind, with what Meta said and never the token.
    ads.failList = true;
    vi.setSystemTime(NOW + 2 * HOUR);
    await t.action(api.ad_spend.sync, {});
    expect(await state()).toMatchObject({ recent: { at: NOW + 2 * HOUR, manual: false, synced: 0, accounts: 2, requests: 1, errors: ['Invalid OAuth access token [token] (Meta 190)'] }, failing: true });
    expect(JSON.stringify(await rows(t, 'adRuns'))).not.toContain(TOKEN);
    expect(await rows(t, 'adRuns')).toHaveLength(2);
    // Skipped while the portfolio rests, a scheduled pass asks nothing and changes nothing.
    await t.action(api.ad_spend.sync, {});
    vi.setSystemTime(NOW + 2 * HOUR + 10 * 60_000);
    ads.requests.length = 0;
    await t.action(api.ad_spend.sync, {});
    expect(ads.requests).toHaveLength(0);
    expect(await state()).toMatchObject({ recent: { at: NOW + 2 * HOUR, requests: 1 }, failing: true });
    // A good pass by hand clears the mark.
    ads.failList = false;
    await sync();
    expect(await state()).toMatchObject({ recent: { manual: true, synced: 2, errors: [] }, failing: false });
    await expect(t.query(api.ad_spend.health, {})).rejects.toThrow();
    // Without a token there is nothing to mark, whatever the last pass said.
    ads.failList = true;
    await sync();
    expect((await admin.query(api.ad_spend.health, {})).failing).toBe(true);
    vi.stubEnv('META_ADS_TOKENS', '');
    expect(await admin.query(api.ad_spend.health, {})).toEqual({ failing: false });
  });

  it('stops asking at half of the quota Meta reports, and rests', async () => {
    const { t, ads, sync } = await setup({ accounts: [LA, BANGKOK], rows: [spent('c1', YESTERDAY, 19, 541)] });
    ads.usage = 20;
    expect(await sync()).toMatchObject({ synced: 2, errors: [], usage: 20 });
    expect(await rows(t, 'adPortfolios')).toEqual([]);
    ads.usage = 55;
    ads.requests.length = 0;
    const result = await sync();
    expect(result).toMatchObject({ synced: 0, usage: 55 });
    expect(result.errors).toEqual([expect.stringMatching(/cupo de consultas al 55 %/)]);
    expect(ads.requests.map(request => request.path)).toEqual(['me/adaccounts']);
    expect(await rows(t, 'adPortfolios')).toMatchObject([{ failures: 1 }]);
  });

  it('walks the first import back one account week at a time, half a minute apart', async () => {
    const days = [-16, -9, -2].map(offset => shiftDate(TODAY, offset));
    const { t, ads, sync } = await setup({ accounts: [LA, BANGKOK], rows: days.flatMap(day => [spent('c1', day, 3, 100), { ...spent('c2', day, 4, 10), account: '222' }]) });
    await sync();
    expect((await rows(t, 'adAccounts')).map(row => row.backfill)).toEqual([undefined, undefined]);
    expect((await rows(t, 'adSpend')).reduce((sum, row) => sum + row.spend, 0)).toBe(330);
    // After the sync itself, every step asks about one account, and no two share an instant.
    const steps = new Map();
    for (const request of ads.requests.filter(request => request.at > NOW)) steps.set(request.at, (steps.get(request.at) ?? new Set()).add(request.path));
    expect([...steps.values()].every(paths => paths.size === 1)).toBe(true);
    const order = [...steps.values()].map(paths => [...paths][0]);
    expect(order.lastIndexOf('act_111/insights')).toBeLessThan(order.indexOf('act_222/insights'));
    const instants = [...steps.keys()];
    expect(instants.every((at, i) => i === 0 ? at - NOW >= 30_000 : at - instants[i - 1] >= 30_000)).toBe(true);
    // A walk in course is not started twice.
    await t.run(async ctx => ctx.db.patch((await ctx.db.query('adAccounts').first())._id, { backfill: shiftDate(TODAY, -5) }));
    await sync();
    expect((await rows(t, 'adAccounts'))[0].backfill).toBe(shiftDate(TODAY, -5));
  });

  it('marks an account the token no longer sees, keeps its spend and lets only that one be closed', async () => {
    const { t, admin, ads, sync } = await setup({ accounts: [LA, BANGKOK], rows: [spent('c1', YESTERDAY, 19, 541)] });
    await sync();
    await expect(admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: true })).rejects.toThrow(/sigue visible/);
    ads.accounts = [BANGKOK];
    vi.setSystemTime(NOW + 15 * 60_000);
    expect(await sync()).toEqual({ synced: 1, errors: [], usage: 0 });
    expect((await rows(t, 'adAccounts'))[0]).toMatchObject({ visible: false, syncedAt: NOW });
    expect(await rows(t, 'adSpend')).toHaveLength(1);
    await expect(admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: false })).rejects.toThrow(/todavía no volvió/);
    await admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: true });
    expect((await rows(t, 'adAccounts'))[0]).toMatchObject({ closedAt: NOW });
    // Back in sight, it stays closed until it is opened again by hand.
    ads.accounts = [LA, BANGKOK];
    expect(await sync()).toMatchObject({ synced: 1 });
    await admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: false });
    expect(await sync()).toMatchObject({ synced: 2 });
    expect(await rows(t, 'adSpend')).toHaveLength(1);
  });

  it('imports from the day of its last good sync, so a pause never leaves days out', async () => {
    const { t, ads, sync, campaign } = await setup({ rows: [spent('c1', YESTERDAY, 19, 100)] });
    await sync();
    // Four days without a sync, with spend on days no recent window would reach. No longer
    // than that: the admin's session, opened at the real time, has to be still open.
    vi.setSystemTime(NOW + 4 * 24 * HOUR);
    ads.rows.push(spent('c1', shiftDate(TODAY, 1), 3, 200), spent('c1', shiftDate(TODAY, 2), 3, 400), spent('c1', shiftDate(TODAY, 4), 1, 800));
    ads.requests.length = 0;
    await sync();
    expect(await campaign('c1')).toMatchObject({ spend: 1500 });
    const ranges = ads.requests.filter(request => request.params.level === 'campaign').map(request => JSON.parse(request.params.time_range));
    expect(ranges).toEqual([{ since: TODAY, until: shiftDate(TODAY, 4) }]);
    expect((await rows(t, 'adAccounts'))[0].syncedAt).toBe(NOW + 4 * 24 * HOUR);
  });

  it('stops seeing the accounts of a portfolio that is no longer configured, and never moves a walk forward', async () => {
    const { t, admin, sync } = await setup({ rows: [spent('c1', YESTERDAY, 19, 100)] });
    await sync();
    const walk = backfill => t.mutation(api.ad_spend.setBackfill, { accountId: '111', backfill });
    const cursor = async () => (await rows(t, 'adAccounts'))[0].backfill;
    // The walk is over: a late step does not open it again.
    await walk(shiftDate(TODAY, -3));
    expect(await cursor()).toBeUndefined();
    await t.run(async ctx => ctx.db.patch((await ctx.db.query('adAccounts').first())._id, { backfill: shiftDate(TODAY, -20) }));
    await walk(shiftDate(TODAY, -8));
    expect(await cursor()).toBe(shiftDate(TODAY, -20));
    await walk(shiftDate(TODAY, -27));
    expect(await cursor()).toBe(shiftDate(TODAY, -27));
    await walk(null);
    expect(await cursor()).toBeUndefined();
    vi.stubEnv('META_ADS_TOKENS', JSON.stringify({ otro: TOKEN }));
    mockMetaAds({ accounts: [] });
    await sync();
    expect((await rows(t, 'adAccounts'))[0]).toMatchObject({ portfolio: 'principal', visible: false });
    await admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: true });
  });

  it('syncs on its own only where META_ADS_AUTO_SYNC says so, and on demand only for an admin with a token', async () => {
    const { t, admin, ads } = await setup({ rows: [spent('c1', YESTERDAY, 19, 541)] });
    expect(await t.action(api.ad_spend.sync, {})).toBeNull();
    expect(ads.requests).toHaveLength(0);
    await expect(t.action(api.ad_spend.refresh, {})).rejects.toThrow();
    vi.stubEnv('META_ADS_AUTO_SYNC', 'true');
    expect(await t.action(api.ad_spend.sync, { days: 28 })).toEqual({ synced: 1, errors: [], usage: 0 });
    // Twenty-eight days, one week per request.
    expect(ads.requests.filter(request => request.params.level === 'campaign').map(request => JSON.parse(request.params.time_range)))
      .toEqual([-27, -20, -13, -6].map(offset => ({ since: shiftDate(TODAY, offset), until: shiftDate(TODAY, offset + 6) })));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.stubEnv('META_ADS_TOKENS', '');
    await expect(admin.action(api.ad_spend.refresh, {})).rejects.toThrow(/no está configurada/);
  });
});

describe('the market of a Meta campaign', () => {
  const promo = spent('c1', YESTERDAY, 19, 541, { name: 'Promo' });

  it('is the one the seller chose, whatever its visits say and whatever is imported later', async () => {
    const { t, admin, storeId, other, ads, sync, visit, campaign, assign } = await setup({ rows: [promo] });
    // Every visit it brought reached one market: that still assigns nothing.
    await visit(storeId, { campaign: 'Promo', campaignId: 'c1' });
    await sync();
    expect(await campaign('c1')).toMatchObject({ storeId: undefined, cleanName: 'Promo' });
    expect(toPlace(await admin.query(api.ad_spend.status, { storeId }))).toEqual(['c1']);
    await assign('c1', other);
    ads.rows.push(spent('c1', TODAY, 2, 100, { name: 'Promo renombrada' }));
    await sync();
    expect(await campaign('c1')).toMatchObject({ storeId: other, name: 'Promo renombrada', spend: 641 });
    const status = await admin.query(api.ad_spend.status, { storeId: other });
    expect(toPlace(status)).toEqual([]);
    expect(status.campaigns).toEqual([expect.objectContaining({ campaignId: 'c1', storeId: other, spend: 641 })]);
    expect(status.accounts[0].inMarket).toBe(true);
    // It moves to another market, or back to none, only when the seller says so.
    await assign('c1', storeId);
    expect(await campaign('c1')).toMatchObject({ storeId });
    await assign('c1', null);
    expect(await campaign('c1')).toMatchObject({ storeId: undefined });
    await expect(assign('nope', storeId)).rejects.toThrow(/ya no está en la importación/);
    await expect(t.mutation(api.ad_spend.assign, { campaignId: 'c1', storeId })).rejects.toThrow();
  });

  it('keeps the name as an ad link would carry it, to join the visits that only have the name', async () => {
    const name = `  🇬🇧 CBO\u0007 1-1   TEST [1] 24/12 ${'ñ'.repeat(200)}`;
    const { sync, campaign } = await setup({ rows: [{ ...promo, name }] });
    await sync();
    const saved = await campaign('c1');
    expect(Array.from(saved.cleanName)).toHaveLength(150);
    expect(saved.cleanName.startsWith('🇬🇧 CBO 1-1 TEST [1] 24/12 ñ')).toBe(true);
  });

  it('counts nowhere a campaign the seller said does not apply, until it is counted again', async () => {
    const { t, admin, storeId, sync, campaign, assign } = await setup({ rows: [promo, spent('old', YESTERDAY, 19, 900, { name: 'Vieja' })] });
    const exclude = (campaignId, excluded) => admin.mutation(api.ad_spend.exclude, { campaignId, excluded });
    const spentByAteneo = async () => (await admin.action(api.analytics.offerBalance, { offerId: null })).total.spend;
    await sync();
    await assign('old', storeId);
    expect(await spentByAteneo()).toBe(1441);
    // It leaves its market, the list of campaigns to place and the total of Ateneo.
    await exclude('old', true);
    await exclude('c1', true);
    expect(await campaign('old')).toMatchObject({ storeId: undefined, excluded: true });
    expect(await spentByAteneo()).toBeNull();
    let status = await admin.query(api.ad_spend.status, { storeId });
    expect(toPlace(status)).toEqual([]);
    expect(status.campaigns.map(row => [row.campaignId, row.excluded, row.storeId])).toEqual([['c1', true, null], ['old', true, null]]);
    expect((await admin.action(api.analytics.rollingActivity, { storeId, hours: 3 })).ads.profit).toMatchObject({ pending: 'none', spend: null });
    // The import keeps it up to date and never brings it back by itself.
    await sync();
    expect(await campaign('old')).toMatchObject({ excluded: true, spend: 900 });
    // Counted again, or given a market, it is back with all it spent.
    await exclude('c1', false);
    await assign('old', storeId);
    expect(await campaign('old')).toMatchObject({ storeId, excluded: undefined });
    status = await admin.query(api.ad_spend.status, { storeId });
    expect(toPlace(status)).toEqual(['c1']);
    expect(await spentByAteneo()).toBe(1441);
    await expect(exclude('nope', true)).rejects.toThrow(/ya no está en la importación/);
    await expect(t.mutation(api.ad_spend.exclude, { campaignId: 'c1', excluded: true })).rejects.toThrow();
  });

  it('takes a market the seller said runs no campaign as one that spent nothing, until it gets one', async () => {
    const { t, admin, storeId, other, sync, assign } = await setup({ rows: [promo] });
    const mark = (store, noCampaigns) => admin.mutation(api.ad_spend.setNoCampaigns, { storeId: store, noCampaigns });
    const profit = async () => (await admin.action(api.analytics.rollingActivity, { storeId, hours: 3 })).ads;
    const offerId = (await admin.query(api.stores.get, { id: storeId })).offerId;
    const balance = async () => (await admin.action(api.analytics.offerBalance, { offerId })).markets[0];
    await sync();
    // Without campaigns and without the seller's word, its spend is pending and so is its balance.
    expect(await profit()).toMatchObject({ noCampaigns: false, profit: { pending: 'none', spend: null } });
    expect(await balance()).toMatchObject({ spend: null, partialSpend: true, profit: null, noCampaigns: false });
    await mark(storeId, true);
    expect(await profit()).toMatchObject({ noCampaigns: true, profit: { pending: null, spend: 0, clicks: 0 } });
    expect(await balance()).toMatchObject({ spend: 0, importedSpend: 0, partialSpend: false, profit: 0, clicks: 0, noCampaigns: true });
    expect((await admin.action(api.analytics.report, { storeId })).ads.profit).toMatchObject({ pending: null, spend: 0 });
    // It is zero whatever had been typed by hand, like an imported spend.
    await admin.mutation(api.ad_totals.save, { storeId, campaign: '', spend: { amount: 1000, currency: 'USD' }, impressions: null, clicks: 40, expectedUpdatedAt: null });
    expect(await balance()).toMatchObject({ spend: 0, clicks: 0, savedSpend: { amount: 1000, currency: 'USD' } });
    // Once every market of Ateneo has a spend, its total is complete.
    const ateneo = async () => (await admin.action(api.analytics.offerBalance, { offerId: null })).total;
    expect(await ateneo()).toMatchObject({ partialSpend: true, profit: null });
    await mark(other, true);
    expect(await ateneo()).toMatchObject({ partialSpend: false, spend: 541, profit: -541 });
    // Giving it a campaign takes the mark away, so taking the campaign back leaves it pending.
    await assign('c1', storeId);
    expect((await admin.query(api.stores.get, { id: storeId })).noCampaigns).toBeUndefined();
    expect(await profit()).toMatchObject({ noCampaigns: false, profit: { pending: null } });
    expect(await balance()).toMatchObject({ spend: 541, noCampaigns: false });
    await expect(mark(storeId, true)).rejects.toThrow(/Quitalas antes/);
    await assign('c1', null);
    expect(await profit()).toMatchObject({ profit: { pending: 'none', spend: null } });
    // Unmarked, it falls back to what was typed for it.
    await mark(storeId, true);
    await mark(storeId, false);
    expect((await admin.query(api.stores.get, { id: storeId })).noCampaigns).toBeUndefined();
    expect(await balance()).toMatchObject({ spend: 1000, importedSpend: null, noCampaigns: false });
    await expect(t.mutation(api.ad_spend.setNoCampaigns, { storeId, noCampaigns: true })).rejects.toThrow();
    await admin.mutation(api.stores.remove, { id: other });
    await expect(mark(other, true)).rejects.toThrow(/El mercado ya no existe/);
  });

  it('leaves its campaigns without a market when the market is deleted', async () => {
    const { admin, sync, campaign, assign } = await setup({ rows: [promo] });
    const empty = (await openStore(admin, { name: 'Sin visitas' })).storeId;
    await sync();
    await assign('c1', empty);
    await admin.mutation(api.stores.remove, { id: empty });
    expect(await campaign('c1')).toMatchObject({ storeId: undefined });
    await expect(assign('c1', empty)).rejects.toThrow(/El mercado ya no existe/);
    expect(toPlace(await admin.query(api.ad_spend.status, {}))).toEqual(['c1']);
  });
});

describe('profitability of a period', () => {
  // An instant by its UTC clock on the day "now" is 12:00 UTC: the business day starts at -7.
  const utc = (hour, minute = 0) => NOW + (hour - 12) * HOUR + minute * 60_000;
  // Spend of the Bangkok account in the clock hour that starts at `hour` of that UTC clock.
  const hourly = (campaign, hour, spend) => ({ ...spent(campaign, TODAY, hour + 7, spend), account: '222' });
  async function market(rows) {
    const context = await setup({ accounts: [BANGKOK], rows });
    const { t, storeId } = context;
    // The seller chose this market for c1 as soon as it was imported.
    const sync = async () => {
      const result = await context.sync();
      if (await context.campaign('c1') && !(await context.campaign('c1')).storeId) await context.assign('c1', storeId);
      return result;
    };
    const paid = (paidAt, usd, store = storeId) => t.run(async ctx => {
      const orderId = await ctx.db.insert('orders', { storeId: store, offerId: (await ctx.db.get(store)).offerId, attemptId: crypto.randomUUID(), deviceType: 'desktop', currency: 'USD', status: 'paid', total: usd, items: [] });
      await ctx.db.insert('transactions', { orderId, paidAt, status: 'paid', amount: usd, currency: 'USD', deliveries: [] });
    });
    const window = (hours = 3) => context.admin.action(api.analytics.rollingActivity, { storeId, hours });
    return { ...context, sync, paid, window };
  }

  it('sets the sales up to the moment against the spend of the last import, from a clock hour', async () => {
    const { ads, sync, paid, window } = await market([7, 8, 9, 10, 11].map((hour, i) => hourly('c1', hour, (i + 1) * 100)));
    for (const [at, usd] of [[utc(8, 59), 500], [utc(9), 1000], [utc(11, 59), 2000]]) await paid(at, usd);
    await sync();
    // At 12:20 the last three hours open at 09:00, the clock hour that holds 09:20. A sale after
    // the import of 12:00 counts at once; what Meta says of that hour waits for the next import.
    ads.rows.push(hourly('c1', 12, 600));
    await paid(utc(12, 10), 4000);
    vi.setSystemTime(utc(12, 20));
    let report = await window();
    expect(report.ads.profit).toMatchObject({ from: utc(9), pending: null, spend: 1200, clicks: 15, revenue: { USD: 7000 }, purchases: 3 });
    expect(report.hours.map(hour => [hour.start, hour.adSpend])).toEqual([[utc(9), 300], [utc(10), 400], [utc(11), 500], [utc(12), 0]]);
    // The profitability is the one of the window the charts show.
    expect(report.total).toMatchObject({ adSpend: 1200, revenue: { USD: 7000 }, purchases: 3 });
    expect(report.ads.campaigns).toEqual([expect.objectContaining({ campaignId: 'c1', cleanName: 'Campaña c1', spend: 1200 })]);
    vi.setSystemTime(utc(12, 35));
    await sync();
    expect((await window()).ads.profit).toMatchObject({ from: utc(9), spend: 1800, revenue: { USD: 7000 }, purchases: 3 });
    // A failed sync leaves the spend as it was. Past two hours without a good one, it is pending.
    ads.failAccounts.add('222');
    vi.setSystemTime(utc(12, 50));
    await sync();
    expect((await window()).ads.profit).toMatchObject({ pending: null, spend: 1800 });
    vi.setSystemTime(utc(14, 40));
    report = await window();
    expect(report.ads.profit).toMatchObject({ pending: 'stale', staleAccount: 'Ebooks', staleSince: utc(12, 35) });
    expect(report.ads.syncedAt).toBe(utc(12, 35));
  });

  it('measures today, and a range that includes today, up to this moment', async () => {
    const day = TODAY;
    const yesterday = { ...spent('c1', YESTERDAY, 10, 5000), account: '222' };
    const { t, admin, storeId, ads, sync, paid } = await market([yesterday, hourly('c1', -6, 100), hourly('c1', 10, 300), hourly('c1', 11, 700)]);
    await paid(utc(-10), 9000);
    await paid(utc(10, 30), 2000);
    await paid(utc(11, 30), 4000);
    await sync();
    vi.setSystemTime(utc(12, 20));
    const today = await admin.action(api.analytics.rollingActivity, { storeId, day });
    expect(today.ads.profit).toMatchObject({ from: utc(-7), pending: null, spend: 1100, revenue: { USD: 6000 }, purchases: 2 });
    expect(today.total).toMatchObject({ adSpend: 1100, revenue: { USD: 6000 } });
    const range = await admin.action(api.analytics.report, { storeId, from: YESTERDAY, to: day });
    expect(range.ads.profit).toMatchObject({ pending: null, spend: 6100, revenue: { USD: 15000 }, purchases: 3 });
    expect(range.days.map(row => [row.day, row.adSpend])).toEqual([[YESTERDAY, 5000], [day, 1100]]);
    // The whole history counts what the campaign spent before its market was opened, which no
    // day of the report can show.
    const early = shiftDate(TODAY, -40);
    ads.rows.push({ ...spent('c1', early, 10, 2500), account: '222' });
    await t.run(async ctx => ctx.db.patch((await ctx.db.query('adAccounts').first())._id, { backfill: shiftDate(TODAY, -30), backfillAt: 0, firstDay: early }));
    const walking = await admin.action(api.analytics.report, { storeId });
    expect(walking.ads.profit).toMatchObject({ pending: 'backfill' });
    await sync();
    const whole = await admin.action(api.analytics.report, { storeId });
    expect(whole.ads.profit).toMatchObject({ pending: null, spend: 8600, revenue: { USD: 15000 } });
    expect(whole.total.adSpend).toBe(6100);
    // A closed day is measured whole.
    expect((await admin.action(api.analytics.report, { storeId, from: YESTERDAY, to: YESTERDAY })).ads.profit)
      .toMatchObject({ pending: null, spend: 5000, revenue: { USD: 9000 } });
  });

  it('is pending without imported campaigns, while the first import has not reached the period, and never for an account of other markets', async () => {
    const { t, admin, storeId, other, ads, sync, assign } = await market([hourly('c1', 9, 300), { ...spent('c5', TODAY, 3, 800), account: '111' }]);
    ads.accounts = [BANGKOK, LA];
    await sync();
    await assign('c5', other);
    vi.setSystemTime(utc(12, 20));
    const profit = async (store, args = { hours: 3 }) => (await admin.action(api.analytics.rollingActivity, { storeId: store, ...args })).ads.profit;
    const empty = (await openStore(admin, { name: 'Tres' })).storeId;
    expect(await profit(empty)).toMatchObject({ pending: 'none', spend: null });
    // Los Angeles stops syncing: only the market with campaigns there goes pending.
    ads.failAccounts.add('111');
    vi.setSystemTime(utc(14, 20));
    await sync();
    vi.setSystemTime(utc(14, 25));
    expect(await profit(storeId)).toMatchObject({ pending: null });
    expect(await profit(other)).toMatchObject({ pending: 'stale', staleAccount: 'Digital Books' });
    // Out of sight for good and given up by hand, it is covered again, with what it had spent.
    ads.accounts = [BANGKOK];
    await sync();
    await admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: true });
    expect(await profit(other)).toMatchObject({ pending: null });
    // A day that closed before the account stopped syncing is complete, whatever came after.
    await admin.mutation(api.ad_spend.closeAccount, { accountId: '111', closed: false }).catch(() => {});
    await t.run(async ctx => {
      const account = (await ctx.db.query('adAccounts').collect()).find(row => row.accountId === '111');
      await ctx.db.patch(account._id, { closedAt: undefined, visible: true });
    });
    vi.setSystemTime(utc(40));
    expect(await profit(other, { day: TODAY })).toMatchObject({ pending: 'stale' });
    expect(await profit(other, { day: YESTERDAY })).toMatchObject({ pending: null });
    vi.setSystemTime(utc(14, 25));
    // The first import still walking back does not cover a period that starts before it.
    await t.run(async ctx => {
      const account = (await ctx.db.query('adAccounts').collect()).find(row => row.accountId === '222');
      await ctx.db.patch(account._id, { backfill: TODAY });
    });
    expect((await admin.action(api.analytics.report, { storeId, from: YESTERDAY, to: TODAY })).ads.profit).toMatchObject({ pending: 'backfill' });
    expect((await admin.action(api.analytics.report, { storeId, from: TODAY, to: TODAY })).ads.profit).toMatchObject({ pending: null });
  });

  it('counts in a market only the campaigns chosen for it, and shows the ones with the same name as one', async () => {
    const twin = { ...hourly('c2', 9, 50), name: 'Campaña c1' };
    const { admin, storeId, other, sync, visit, assign, window } = await market([hourly('c1', 9, 300), twin, hourly('c9', 9, 4210)]);
    // Visits never decide: c9 brought all of its own here and still belongs to no market.
    await visit(storeId, { campaignId: 'c9' });
    await sync();
    vi.setSystemTime(utc(12, 20));
    expect((await window()).ads).toMatchObject({ profit: { spend: 300 }, campaigns: [expect.objectContaining({ campaignId: 'c1', ids: ['c1'], spend: 300 })] });
    expect(campaignChoices((await admin.query(api.ad_spend.status, { storeId })).campaigns).map(row => [row.campaignId, row.spend])).toEqual([['c9', 4210], ['c2', 50]]);
    await assign('c2', storeId);
    await assign('c9', other);
    const report = await window();
    expect(report.ads.profit.spend).toBe(350);
    expect(report.ads.campaigns).toEqual([expect.objectContaining({ campaignId: 'c1', ids: ['c1', 'c2'], cleanName: 'Campaña c1', spend: 350 })]);
    expect((await admin.action(api.analytics.rollingActivity, { storeId: other, hours: 3 })).ads.profit).toMatchObject({ spend: 4210, pending: null });
  });

  it('replaces the typed totals of a market with its imported spend, and counts what has no market for all of Ateneo', async () => {
    const { admin, storeId, other, sync, paid } = await market([hourly('c1', 9, 300), hourly('loose', 9, 700), { ...hourly('idle', 9, 0), impressions: 40 }]);
    await paid(utc(10), 5000);
    const offerId = (await admin.query(api.stores.get, { id: storeId })).offerId;
    await admin.mutation(api.ad_totals.save, { storeId, campaign: '', spend: { amount: 1000, currency: 'USD' }, impressions: null, clicks: 40, expectedUpdatedAt: null });
    vi.setSystemTime(utc(12, 20));
    // Before anything is imported, the typed total is all there is.
    expect((await admin.action(api.analytics.offerBalance, { offerId })).markets[0]).toMatchObject({ spend: 1000, clicks: 40, importedSpend: null, profit: 4000 });
    await sync();
    const balance = await admin.action(api.analytics.offerBalance, { offerId });
    expect(balance.markets[0]).toMatchObject({ spend: 300, clicks: 5, importedSpend: 300, profit: 4700 });
    expect(balance.markets[0].savedSpend).toEqual({ amount: 1000, currency: 'USD' });
    // A market without imported campaigns keeps what was typed for it: here, that it spent nothing.
    await admin.mutation(api.ad_totals.save, { storeId: other, campaign: '', spend: { amount: 0, currency: 'USD' }, impressions: null, clicks: null, expectedUpdatedAt: null });
    const all = await admin.action(api.analytics.offerBalance, { offerId: null });
    // A campaign without a market that spent nothing moves no balance, and is still one to place.
    expect(toPlace(await admin.query(api.ad_spend.status, {}))).toEqual(['loose', 'idle']);
    expect(all.total).toMatchObject({ income: 5000, spend: 1000, profit: 4000 });
  });

  it('narrows the balance of an offer and of all of Ateneo to one business day, against the spend imported for it', async () => {
    const yesterday = { ...spent('c1', YESTERDAY, 10, 5000), account: '222' };
    const { admin, storeId, other, ads, sync, paid } = await market([yesterday, hourly('c1', 10, 300), hourly('loose', 9, 700)]);
    await paid(utc(-10), 9000);
    await paid(utc(10, 30), 2000);
    await paid(utc(11), 1000, other);
    await sync();
    vi.setSystemTime(utc(12, 20));
    const offerId = (await admin.query(api.stores.get, { id: storeId })).offerId;
    const balance = (scope, day) => admin.action(api.analytics.offerBalance, { offerId: scope, ...(day ? { day } : {}) });
    const today = await balance(offerId, TODAY);
    expect(today).toMatchObject({ day: TODAY, spendImport: { pending: null, syncedAt: expect.any(Number) } });
    expect(today.markets[0]).toMatchObject({ income: 2000, spend: 300, profit: 1700, purchases: 1, clicks: 5, pending: null });
    expect(today.daily.map(row => row.day)).toEqual([TODAY]);
    expect(today.recent.map(row => row.usd)).toEqual([2000]);
    expect((await balance(offerId, YESTERDAY)).total).toMatchObject({ income: 9000, spend: 5000, profit: 4000, purchases: 1 });
    // The whole history is what it was.
    expect(await balance(offerId)).toMatchObject({ day: null, spendImport: null, total: { income: 11000, spend: 5300, profit: 5700 } });
    // The embudo of a day reads the same payments as its balance.
    expect(await admin.action(api.analytics.offerDetail, { offerId, asOf: Date.now(), day: YESTERDAY })).toMatchObject({ purchases: 1, mainUsd: 9000 });
    expect(await admin.action(api.analytics.offerDetail, { offerId, asOf: Date.now(), day: TODAY })).toMatchObject({ purchases: 1, mainUsd: 2000 });
    // A total typed by hand has no dates: in a day, a market without campaigns is pending. What
    // has no market still counts for all of Ateneo.
    await admin.mutation(api.ad_totals.save, { storeId: other, campaign: '', spend: { amount: 0, currency: 'USD' }, impressions: null, clicks: null, expectedUpdatedAt: null });
    expect((await balance(null)).total).toMatchObject({ income: 12000, spend: 6000, profit: 6000 });
    const all = await balance(null, TODAY);
    expect(all.total).toMatchObject({ income: 3000, spend: 1000, partialSpend: true, profit: null });
    expect(all.offers.find(row => row.offerId !== offerId)).toMatchObject({ income: 1000, spend: null, partialSpend: true });
    expect((await balance(all.offers.find(row => row.offerId !== offerId).offerId, TODAY)).markets[0]).toMatchObject({ pending: 'none', spend: null });
    // Unless the seller said it runs none.
    await admin.mutation(api.ad_spend.setNoCampaigns, { storeId: other, noCampaigns: true });
    expect((await balance(null, TODAY)).total).toMatchObject({ income: 3000, spend: 1000, partialSpend: false, profit: 2000 });
    // Only a real day that has already started.
    await expect(balance(offerId, shiftDate(TODAY, 1))).rejects.toThrow('Elegí una fecha válida.');
    await expect(balance(offerId, 'hoy')).rejects.toThrow('Elegí una fecha válida.');
    // The account stops syncing: today shows what was imported, as partial, and its balance
    // waits. Yesterday closed before that and is complete.
    ads.failAccounts.add('222');
    vi.setSystemTime(utc(14, 20));
    await sync();
    vi.setSystemTime(utc(14, 25));
    const stale = await balance(offerId, TODAY);
    expect(stale.spendImport).toMatchObject({ pending: 'stale', staleAccount: 'Ebooks' });
    expect(stale.markets[0]).toMatchObject({ pending: 'stale', income: 2000, spend: 300, partialSpend: true, profit: null, roas: null });
    expect(stale.total).toMatchObject({ spend: 300, partialSpend: true, profit: null });
    expect((await balance(offerId, YESTERDAY)).markets[0]).toMatchObject({ pending: null, profit: 4000 });
  });
});

describe('clock hours and coverage of the spend', () => {
  it('finds the instant of an account hour across time zones and DST', async () => {
    // Bangkok has no DST: 10:00 is 03:00 UTC.
    expect(startOfHour('2026-12-25', 10, 'Asia/Bangkok')).toBe(Date.UTC(2026, 11, 25, 3));
    // Los Angeles: winter is UTC-8, summer UTC-7.
    expect(startOfHour('2026-12-24', 19, 'America/Los_Angeles')).toBe(Date.UTC(2026, 11, 25, 3));
    expect(startOfHour('2026-07-01', 19, 'America/Los_Angeles')).toBe(Date.UTC(2026, 6, 2, 2));
    // Clocks go forward on March 8, 2026 (no 02:00) and back on November 1 (01:00 twice).
    expect(startOfHour('2026-03-08', 3, 'America/Los_Angeles')).toBe(Date.UTC(2026, 2, 8, 10));
    expect(startOfHour('2026-11-01', 1, 'America/Los_Angeles')).toBe(Date.UTC(2026, 10, 1, 8));
    expect(startOfHour('2026-11-01', 2, 'America/Los_Angeles')).toBe(Date.UTC(2026, 10, 1, 10));
  });

  it('takes the spend as of the last import and tolerates two hours without a good sync', async () => {
    const { spendCoverage } = await import('../shared/analytics.js');
    const at = (hour, minute = 0) => Date.UTC(2026, 11, 25, hour, minute);
    const account = { syncedAt: at(14, 20), closedAt: null, coveredFrom: null };
    expect(spendCoverage([], at(14, 20))).toEqual({ until: at(14, 20), from: -Infinity, stale: null });
    expect(spendCoverage([account], at(14, 25))).toEqual({ until: at(14, 20), from: -Infinity, stale: null });
    // The slowest account decides, and the one walking back says from when.
    const slow = { syncedAt: at(13, 10), closedAt: null, coveredFrom: at(2) };
    expect(spendCoverage([account, slow], at(14, 25))).toEqual({ until: at(13, 10), from: at(2), stale: null });
    expect(spendCoverage([account, slow], at(15, 9)).stale).toBeNull();
    expect(spendCoverage([account, slow], at(15, 11)).stale).toBe(slow);
    const never = { syncedAt: null, closedAt: null, coveredFrom: null };
    expect(spendCoverage([never], at(14))).toEqual({ until: -Infinity, from: -Infinity, stale: never });
    // Given up by hand, an account holds nothing back.
    expect(spendCoverage([account, { ...slow, syncedAt: at(1), closedAt: at(1) }], at(14, 25))).toEqual({ until: at(14, 20), from: -Infinity, stale: null });
  });
});
