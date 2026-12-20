import { afterEach, expect, it, vi } from 'vitest';
import { ADMIN, backend, openStore, signedIn } from './helpers';
import { api } from './api';

afterEach(() => vi.unstubAllEnvs());

it('saves only edited market totals together, retaining counters, campaigns and historical currencies', async () => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { storeId, offerId } = await openStore(admin);
  const { storeId: outside } = await openStore(admin);
  const usd = amount => ({ currency: 'USD', amount });
  const legacy = { currency: 'MXN', amount: 2000 };
  const [second, third] = await t.run(async ctx => {
    const create = language => ctx.db.insert('stores', { offerId, language, prices: [], status: 'draft' });
    const ids = [await create('es'), await create('pt')];
    await ctx.db.insert('adTotals', { storeId, campaign: '', spend: usd(1000), clicks: 0, impressions: 18, updatedAt: 1 });
    await ctx.db.insert('adTotals', { storeId, campaign: 'ads', spend: usd(500), updatedAt: 1 });
    await ctx.db.insert('adTotals', { storeId: ids[1], campaign: '', spend: legacy, updatedAt: 5 });
    return ids;
  });
  const read = () => admin.action(api.analytics.offerBalance, { offerId });
  const list = storeId => admin.query(api.ad_totals.list, { storeId });
  const save = changes => admin.mutation(api.ad_totals.saveOfferSpend, { offerId, changes });
  const first = { storeId, spend: usd(1200), expectedUpdatedAt: 1 };
  const next = { storeId: second, spend: usd(0), expectedUpdatedAt: null };
  await expect(t.mutation(api.ad_totals.saveOfferSpend, { offerId, changes: [first] })).rejects.toThrow();
  await expect(save([first, first])).rejects.toThrow(/repetidos/);
  await expect(save([first, { ...next, storeId: outside }])).rejects.toThrow(/pertenece/);
  await expect(save([first, { ...next, spend: usd(-1) }])).rejects.toThrow(/gasto/);
  await expect(save([next, { ...first, expectedUpdatedAt: null }])).rejects.toThrow(/cambiaron/);
  expect(await list(second)).toEqual([]);
  expect((await list(storeId))[0].spend).toEqual(usd(1000));

  await save([first, next]);
  const { markets, total } = await read();
  const row = id => markets.find(m => m.storeId === id);
  expect(row(storeId)).toMatchObject({ savedSpend: usd(1200), spend: 1200, clicks: 0, impressions: 18 });
  expect(row(second)).toMatchObject({ spend: 0, partialSpend: false });
  expect(row(third)).toMatchObject({ savedSpend: legacy, updatedAt: 5 });
  expect(total.spend).toBe(1200);
  expect((await list(storeId))[1]).toMatchObject({ campaign: 'ads', spend: usd(500), updatedAt: 1 });

  await save(markets.filter(m => m.storeId !== third).map(m => ({
    storeId: m.storeId, expectedUpdatedAt: m.updatedAt, spend: null,
  })));
  expect(await list(second)).toEqual([]);
  expect((await list(storeId))[0]).toMatchObject({ clicks: 0, impressions: 18 });
  expect((await list(storeId))[0].spend).toBeUndefined();
});
