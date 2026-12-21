import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backend, openStore, signedIn } from './helpers';
import { api } from './api';
import { adBalance, offerBalance, incomeSubtotal } from '../shared/profitability.js';
import { campaignKey, groupSources } from '../shared/attribution.js';

const ADMIN = 'balance@example.com';
beforeEach(() => vi.stubEnv('ADMIN_EMAILS', ADMIN));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const usd = amount => ({ amount, currency: 'USD' });
const income = USD => ({ revenue: { USD } });

it('sums markets before dividing, including losses, and keeps unreported spend distinct from zero', () => {
  const rows = [adBalance(income(100000), usd(40000)), adBalance(income(80000), usd(30000)), adBalance(income(50000), usd(25000))];
  expect(offerBalance(rows)).toMatchObject({ income: 230000, spend: 95000, profit: 135000, roas: 2300 / 950 });
  expect(adBalance(income(0), usd(500))).toMatchObject({ profit: -500, roas: 0 });
  expect(adBalance(income(500), usd(0))).toMatchObject({ profit: 500, roas: null, partialSpend: false });
  expect(adBalance(income(500), null)).toMatchObject({ profit: null, roas: null, partialSpend: true });
  const mixed = [rows[0], adBalance(income(80000), null), rows[2]];
  expect(offerBalance(mixed)).toMatchObject({ income: 230000, spend: 65000, profit: null, roas: null, partialSpend: true });
});

it('keeps exact break-even across FX and leaves real fractional cents intact', () => {
  const row = { ...income(10000), purchases: 5 };
  const mxn = amount => adBalance(row, { amount, currency: 'MXN' }, { rates: { MXN: 17.08 } });
  const expected = { spend: 10000, profit: 0, margin: 0, roas: 1, requiredSales: 5 };
  expect(mxn(170800)).toMatchObject(expected);
  expect(offerBalance([mxn(170800)])).toMatchObject(expected);
  expect(mxn(170801).requiredSales).toBe(6);
  expect(mxn(170801).profit).toBeLessThan(0);
  const tiny = adBalance(row, { amount: 1, currency: 'JPY' }, { rates: { JPY: 150 } });
  expect(tiny.spend).toBeCloseTo(2 / 3);
  expect(tiny.roas).toBeCloseTo(15000);
  expect(tiny.requiredSales).toBe(1);
});

it('shares net ROAS across reports, paginates, isolates the offer and never writes into orders or transactions', async () => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const main = { key: 'main', name: 'Libro', price: 2000 };
  const { storeId, offerId } = await openStore(admin, { name: 'Una oferta', main });
  const other = await openStore(admin, { name: 'Otra oferta', main });
  const attribution = { campaign: 'Lanzamiento', campaignId: '123' };
  const key = campaignKey(attribution);
  const spend = { amount: 20000, currency: 'MXN' };
  const { second, fxId } = await t.run(async ctx => {
    const now = Date.now();
    const second = await ctx.db.insert('stores', { offerId, language: 'en', prices: [], status: 'draft' });
    const fxId = await ctx.db.insert('fxRates', { base: 'USD', date: '2026-12-12', rates: { MXN: 20, JPY: 150 }, fetchedAt: now });
    const payment = async (money, order = {}, tx = {}, status = 'paid') => {
      const orderId = await ctx.db.insert('orders', {
        storeId, offerId, attemptId: crypto.randomUUID(), status, currency: money.currency, total: money.amount, items: [], ...order,
      });
      await ctx.db.insert('transactions', { orderId, status, ...money, paidAt: now, deliveries: [], ...tx });
      return orderId;
    };
    // A historic payment without storeId or mode on the transaction. The original
    // base price must win even if today's quote changes.
    const parentOrderId = await payment({ amount: 40000, currency: 'MXN' },
      { base: { ...usd(2000), rate: 20 }, attribution }, { refundedAmount: 10000 });
    for (let i = 0; i < 101; i++) await payment(usd(700), {}, {}, 'pending');
    await payment(usd(1000), { parentOrderId }, { livemode: false });
    await payment(usd(900), {}, {}, 'refunded');
    await payment(usd(900), {}, { status: 'needs_review' });
    await payment(usd(3000), { offerId: other.offerId, storeId: other.storeId });
    await ctx.db.insert('adTotals', { storeId, campaign: '', spend, updatedAt: now });
    await ctx.db.insert('adTotals', { storeId, campaign: key, spend: usd(300), updatedAt: now });
    await ctx.db.insert('adTotals', { storeId: second, campaign: '', spend: { amount: 750, currency: 'JPY' }, updatedAt: now });
    return { second, fxId };
  });
  // Reports use an exclusive cutoff. Advance past the fixture transaction.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
  const snapshot = () => t.run(async ctx => Promise.all(['orders','transactions','adTotals','fxRates'].map(table => ctx.db.query(table).collect())));
  const before = await snapshot();
  await expect(t.action(api.analytics.offerBalance, { offerId })).rejects.toThrow();
  const read = () => admin.action(api.analytics.offerBalance, { offerId });
  const report = await read();
  expect(report.markets).toHaveLength(2);
  expect(report.markets.find(row => row.storeId === second)).toMatchObject({ income: 0, spend: 500, profit: -500, roas: 0 });
  expect(report.total).toMatchObject({ income: 2500, spend: 1500, profit: 1000, roas: 25 / 15 });
  const market = await admin.action(api.analytics.report, { storeId });
  expect(market.total.revenue).toEqual({ USD: 2500 });
  expect(report.total).toMatchObject({ purchases: 1, ticket: 2500, cpa: 1500, margin: 0.4 });
  expect(report.daily).toEqual([expect.objectContaining({ purchases: 1, revenue: { USD: 2500 }, partialIncome: false })]);
  expect(report.recent.map(row => row.usd).sort()).toEqual([1000, 1500]);
  expect(await admin.query(api.orders.recentSales, {})).toContainEqual(expect.objectContaining({ amount: 1500, currency: 'USD' }));
  const local = adBalance(market.total, spend, market.fx);
  expect(report.markets.find(row => row.storeId === storeId)).toMatchObject(local);
  expect(local).toMatchObject({ income: 2500, spend: 1000, profit: 1500, roas: 2.5 });
  expect(adBalance(groupSources(market.sources, 'campaign').find(row => row.key === key), usd(300), market.fx).roas).toBe(5);
  const global = await admin.action(api.analytics.offerBalance, { offerId: null });
  expect(global.offers).toHaveLength(2);
  expect(global.offers.find(row => row.offerId === offerId)).toEqual({ offerId, ...report.total });
  expect(global.total).toMatchObject({ income: 5500, purchases: 2, spend: 1500, partialSpend: true, roas: null, profit: null });
  expect(global.daily).toEqual([expect.objectContaining({ purchases: 2, revenue: { USD: 5500 } })]);
  expect(await snapshot()).toEqual(before);
  await t.run(ctx => ctx.db.insert('adTotals', { storeId: other.storeId, campaign: '', spend: usd(500), updatedAt: 1 }));
  const complete = await admin.action(api.analytics.offerBalance, { offerId: null });
  expect(complete.total).toMatchObject({ income: 5500, spend: 2000, profit: 3500, roas: 2.75, cpa: 1000, ticket: 2750 });
  await t.run(ctx => ctx.db.patch(fxId, { rates: { MXN: 40 } }));
  const changed = await read();
  expect(changed.total).toMatchObject({ income: 2500, spend: 500, partialSpend: true, profit: null, roas: null });
  expect(changed.markets.find(row => row.storeId === second).missingRate).toBe('JPY');
  expect(changed.markets.find(row => row.storeId === storeId).roas).toBe(5);
});

it('identifies missing original USD even with a current rate and preserves the available amounts', async () => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { storeId, offerId } = await openStore(admin, { name: 'Historial', main: { key: 'main', name: 'Libro', price: 900 } });
  await t.run(async ctx => {
    const paidAt = Date.now();
    await ctx.db.insert('fxRates', { base: 'USD', date: '2026-12-12', rates: { EUR: 1 }, fetchedAt: paidAt });
    for (const currency of ['USD', 'EUR']) {
      const orderId = await ctx.db.insert('orders', { storeId, offerId, attemptId: crypto.randomUUID(), status: 'paid', currency, total: 900, items: [] });
      await ctx.db.insert('transactions', { orderId, status: 'paid', amount: 900, currency, paidAt, deliveries: [] });
    }
  });
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
  const { total, markets, daily } = await admin.action(api.analytics.offerBalance, { offerId });
  expect(daily[0]).toMatchObject({ purchases: 2, revenue: { USD: 900 }, partialIncome: true });
  expect(total).toMatchObject({ income: 900, spend: null, partialIncome: true, partialSpend: true, profit: null, roas: null });
  expect(markets[0].missingIncome).toEqual(['EUR']);
  expect(total.ticket).toBeNull();
  const report = await admin.action(api.analytics.report, { storeId });
  expect(report.total).toMatchObject({ partialIncome: true, revenue: { USD: 900 } });
  expect(report.days.at(-1).partialIncome).toBe(true);
  expect(report.sources[0].partialIncome).toBe(true);
});

it('keeps unknown USD distinct from no sales and measured zero across the entire offer', async () => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { storeId, offerId, ids } = await openStore(admin);
  await t.run(async ctx => {
    const items = ['main', 'upsell'].map(role => ({ role, price: 500, productId: ids.main, name: role }));
    const orderId = await ctx.db.insert('orders', { storeId, offerId, attemptId: crypto.randomUUID(), status: 'paid',
      currency: 'EUR', total: 1000, items, attribution: { campaign: 'A' } });
    await ctx.db.insert('transactions', { orderId, status: 'paid', amount: 1000, currency: 'EUR', paidAt: Date.now(), deliveries: [] });
    await ctx.db.insert('stores', { offerId, language: 'fr', prices: [], status: 'draft' });
  });
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
  const { markets, total, daily, asOf } = await admin.action(api.analytics.offerBalance, { offerId });
  expect(total).toMatchObject({ income: null, purchases: 1, partialIncome: true, ticket: null, roas: null });
  const global = await admin.action(api.analytics.offerBalance, { offerId: null });
  expect(global.total).toEqual(total);
  expect(global.offers).toEqual([{ offerId, ...total }]);
  expect(markets.find(row => row.storeId === storeId).income).toBeNull();
  expect(markets.find(row => row.storeId !== storeId).income).toBe(0);
  expect(incomeSubtotal(daily[0])).toBeNull();
  const detail = await admin.action(api.analytics.offerDetail, { offerId, asOf });
  expect(detail).toMatchObject({ mainUsd: null, extraUsd: null, postUsd: 0, partialExtras: true, partialMain: true });
  const history = await admin.action(api.analytics.report, { storeId });
  for (const row of [history.total, ...groupSources(history.sources, 'campaign')]) {
    expect(adBalance(row, usd(500))).toMatchObject({ income: null, missingIncome: ['EUR'], cpa: 500, roas: null });
  }
  expect(offerBalance([...markets, adBalance(income(0), usd(1))])).toMatchObject({ income: 0, partialIncome: true });
});

it('preserves legacy spend on count edits, and accepts only USD replacements', async () => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { storeId } = await openStore(admin, { name: 'Gasto', main: { key: 'main', name: 'Libro', price: 900 } });
  const spend = { amount: 62000, currency: 'MXN' };
  for (const campaign of ['', '["123"]']) {
    const args = { storeId, campaign, clicks: 0, impressions: 99 };
    const save = api.ad_totals.save;
    await expect(admin.mutation(save, { ...args, spend, expectedUpdatedAt: null })).rejects.toThrow();
    const id = await t.run(ctx => ctx.db.insert('adTotals', { storeId, campaign, spend, updatedAt: 1 }));
    const expectedUpdatedAt = await admin.mutation(save, { ...args, expectedUpdatedAt: 1 });
    expect(await t.run(ctx => ctx.db.get(id))).toMatchObject({ spend, impressions: 99, clicks: 0 });
    await admin.mutation(save, { ...args, expectedUpdatedAt, spend: usd(0) });
    expect((await t.run(ctx => ctx.db.get(id))).spend).toEqual(usd(0));
  }
});

it('uses the totals for the offer CPA, margin, ticket and ROAS', () => {
  const rows = [[100, 244500, 90000], [50, 120000, 50000], [30, 75000, 45000]]
    .map(([purchases, amount, spend]) => adBalance({ ...income(amount), purchases }, usd(spend)));
  expect(offerBalance(rows)).toMatchObject({ purchases: 180, income: 439500, spend: 185000, profit: 254500,
    roas: 4395 / 1850, cpa: 185000 / 180, ticket: 439500 / 180, margin: 2545 / 4395 });
});

it('separates net checkout extras and paid post-purchases, counting each person and accepting parent once per market', async () => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { storeId, offerId, ids } = await openStore(admin);
  const other = await openStore(admin, { name: 'Otra' });
  const second = await t.run(async ctx => {
    const fr = await ctx.db.insert('stores', { offerId, language: 'fr', prices: [], status: 'draft' });
    const paidAt = Date.now();
    const view = (owner, page, ipHash, day) => ctx.db.insert('pageViews', { page, ipHash, day, storeId: owner, deviceType: 'desktop', eventId: crypto.randomUUID() });
    for (let i = 0; i < 1001; i++) await view(storeId, 'landing', 'same', '2025-01-01');
    await view(storeId, 'landing', 'same', '2025-02-02');
    await view(storeId, 'landing', 'second', '2025-02-02');
    await view(fr, 'landing', 'same', '2025-02-02');
    await view(other.storeId, 'landing', 'same', '2025-02-02');
    for (const day of ['2025-01-01', '2025-02-02']) await view(storeId, 'checkout', 'same', day);
    await view(fr, 'checkout', undefined, '2025-02-02');
    const item = (role, price) => ({ role, price, productId: ids.main, name: role });
    async function pay(owner, items, refund, parentOrderId, base) {
      const total = items.reduce((sum, item) => sum + item.price, 0);
      const currency = base ? 'MXN' : 'USD';
      const orderId = await ctx.db.insert('orders', { storeId: owner, offerId, parentOrderId, status: 'paid',
        items, currency, total, base, attemptId: crypto.randomUUID() });
      await ctx.db.insert('transactions', { orderId, status: 'paid', amount: total, currency, paidAt, refundedAmount: refund, deliveries: [] });
      return orderId;
    }
    const parent = await pay(storeId, [item('main', 40000), item('upsell', 7000), item('upsell', 3000)], 10000, undefined, { ...usd(2500), rate: 20 });
    await pay(storeId, [item('post_purchase', 800)], 100, parent);
    await pay(storeId, [item('post_purchase', 500)], 0, parent);
    await pay(storeId, [item('main', 1000)], 0);
    // Half a cent goes to the extra. Main + extra still equals the net.
    await pay(fr, [item('main', 500), item('upsell', 500)], 1);
    await ctx.db.insert('adTotals', { storeId, campaign: '', spend: usd(800), clicks: 0, impressions: 120, updatedAt: paidAt });
    await ctx.db.insert('adTotals', { storeId: fr, campaign: '', spend: usd(100), impressions: 80, updatedAt: paidAt });
    return fr;
  });
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000);
  const { total, asOf, markets } = await admin.action(api.analytics.offerBalance, { offerId });
  expect(total).toMatchObject({ purchases: 3, income: 5199, clicks: null, impressions: 200 });
  expect(markets.find(row => row.storeId === storeId).clicks).toBe(0);
  const action = api.analytics.offerDetail;
  const params = { offerId, asOf };
  await expect(t.action(action, params)).rejects.toThrow();
  await expect(admin.action(action, { ...params, storeId: other.storeId })).rejects.toThrow(/pertenece/);
  const market = await admin.action(action, { ...params, storeId });
  expect(market).toMatchObject({ landing: 2, checkout: 1, missingCheckout: false, purchases: 2, withExtras: 1, withPost: 1,
    mainUsd: 2600, extraUsd: 400, postUsd: 1200 });
  const fr = await admin.action(action, { ...params, storeId: second });
  expect(fr).toMatchObject({ landing: 1, checkout: 0, missingCheckout: true, mainUsd: 499, extraUsd: 500, postUsd: 0, withPost: 0 });
  const all = await admin.action(action, params);
  expect(all).toMatchObject({ landing: 3, checkout: 1, missingCheckout: true, withExtras: 2, withPost: 1, purchases: 3 });
  expect(all.mainUsd + all.extraUsd + all.postUsd).toBe(total.income);
  await expect(admin.action(action, { offerId: null, storeId, asOf })).rejects.toThrow(/pertenece/);
  const global = await admin.action(action, { offerId: null, asOf });
  // The other offer adds exactly one visitor and no payments.
  expect(all.systems.unknown).toEqual({ people: 3, views: 1007, checkoutPurchases: 3, purchases: 5 });
  const expected = structuredClone(all);
  expected.landing++;
  for (const group of [expected.devices.desktop, expected.systems.unknown, expected.browsers.unknown]) {
    group.people++;
    group.views++;
  }
  expect(global).toEqual(expected);
});

it('protects both global reads and returns an empty breakdown without markets', async () => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const stranger = await signedIn(t, 'stranger@example.com');
  for (const client of [t, stranger]) {
    await expect(client.action(api.analytics.offerBalance, { offerId: null })).rejects.toThrow();
    await expect(client.action(api.analytics.offerDetail, { offerId: null, asOf: Date.now() })).rejects.toThrow();
  }
  expect(await admin.action(api.analytics.offerBalance, { offerId: null })).toMatchObject({
    offers: [], daily: [], total: { purchases: 0, income: 0 },
  });
});
