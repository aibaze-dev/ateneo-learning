import { describe, it, expect } from 'vitest';
import { api } from './api';
import { signedIn, mockStripe, sendWebhook, content, product, openStore, rows } from './helpers';
import { campaign, campaignEnv, repriced, start, paidSession } from './campaign-fixture';

campaignEnv();

describe('panel access', () => {
  it('rejects anonymous visitors and accounts outside ADMIN_EMAILS on every panel function', async () => {
    const { t, admin, ids, offerId, storeId, prices } = await campaign();
    const stranger = await signedIn(t, 'stranger@example.com');
    const calls = client => [
      () => client.query(api.products.list, { offerId }),
      () => client.mutation(api.products.create, { offerId, ...product('Intruso', 'x', 'bonus') }),
      () => client.mutation(api.products.update, { id: ids.main, ...product('Intruso', 'x') }),
      () => client.query(api.stores.list, {}),
      () => client.query(api.stores.get, { id: storeId }),
      () => client.mutation(api.stores.create, { offerId, language: 'es', status: 'active', prices }),
      () => client.mutation(api.stores.setPrices, { id: storeId, prices }),
      () => client.query(api.landings.getForStore, { storeId, kind: 'quiz' }),
      () => client.query(api.offer_checkout.get, { offerId }),
      () => client.mutation(api.offer_checkout.saveDraft, { offerId, content }),
      () => client.mutation(api.offer_checkout.publish, { offerId }),
      () => client.query(api.orders.list, {}),
      () => client.query(api.orders.list, { storeId }),
      () => client.query(api.orders.recentSales, {}),
    ];
    for (const call of [...calls(t), ...calls(stranger)]) await expect(call()).rejects.toThrow();
    for (const call of calls(admin).filter((_, index) => [0, 3, 4, 7, 8, 11, 13].includes(index))) await expect(call()).resolves.toBeDefined();
    expect((await admin.query(api.auth.getCurrentUser, {})).isAdmin).toBe(true);
    expect((await stranger.query(api.auth.getCurrentUser, {})).isAdmin).toBe(false);
    expect(await rows(t, 'products')).toHaveLength(6);
  });

  it('does not expose internal checkout functions through public names', async () => {
    const { t } = await campaign();
    // Order creation and event handling are internal; a browser can only call the actions.
    const modules = await import('../convex/checkout.ts');
    for (const name of ['createOrder', 'createPostPurchaseOrder', 'attachSession', 'handleStripeEvent']) {
      expect(modules[name].isInternal).toBe(true);
    }
    expect(t).toBeDefined();
  });
});

describe('store validation', () => {
  it('rejects invalid prices and repeated products, and tells what an active store still lacks', async () => {
    const { admin, ids, offerId, prices } = await campaign();
    // Another market of the same offer, so only the change under test can fail.
    const create = change => admin.mutation(api.stores.create, { offerId, language: 'es', status: 'active', prices, ...change });
    await expect(create({ prices: repriced(prices, ids.main, { price: 0 }) })).rejects.toThrow('importe válido');
    await expect(create({ prices: repriced(prices, ids.main, { price: 19.99 }) })).rejects.toThrow('importe válido');
    await expect(create({ prices: [...prices, { productId: ids.main, price: 2700 }] })).rejects.toThrow('una sola vez');
    await expect(admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds: ['<script>'] } })).rejects.toThrow('Meta Pixel');
    // An offer whose main product has nothing to deliver: no post-purchase offer, and its store,
    // born active, says what it lacks before it sells.
    const emptyOffer = await admin.mutation(api.offers.create, { name: 'Sin links', sourceLanguage: 'en' });
    const empty = await admin.mutation(api.products.create, { offerId: emptyOffer, ...product('Sin links', 'x', 'main', []) });
    await expect(admin.mutation(api.offers.update, { id: emptyOffer, postPurchase: { enabled: true } })).rejects.toThrow('post-compra');
    const opened = await admin.mutation(api.stores.create, { offerId: emptyOffer, language: 'en', prices: [{ productId: empty, price: 2700 }] });
    expect(await admin.query(api.stores.get, { id: opened })).toMatchObject({ status: 'active', problems: ['«Sin links» no tiene archivo en Inglés.'] });
    await expect(admin.mutation(api.products.create, { offerId, ...product('Link malo', 'x', 'bonus'), files: [{ language: 'en', deliverables: [{ title: 'PDF', url: 'javascript:alert(1)' }] }] })).rejects.toThrow('Entregable 1');
  });

  it('serves every Meta Pixel of a store', async () => {
    const { t, admin, offerId } = await campaign();
    const save = metaPixelIds => admin.mutation(api.offers.update, { id: offerId, tracking: { metaPixelIds } });
    const saved = async () => (await admin.query(api.offers.get, { id: offerId })).tracking;
    const pixels = async () => (await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).store.metaPixelIds;
    expect(await pixels()).toEqual(['1234567890']);

    await save([' 1234567890 ', '', '9876543210', '1234567890']);
    expect(await pixels()).toEqual(['1234567890', '9876543210']);
    expect(await saved()).toEqual({ metaPixelIds: ['1234567890', '9876543210'] });
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).metaPixelIds).toEqual(['1234567890', '9876543210']);

    await expect(save(['11111', '22222', '33333', '44444', '55555', '66666'])).rejects.toThrow(/hasta 5/);
    await save([]);
    expect(await pixels()).toEqual([]);
    expect(await saved()).toEqual({ metaPixelIds: [] });
  });
});

describe('store workspace', () => {
  it('filters orders by store before applying the latest-100 limit', async () => {
    const { t, admin, storeId } = await campaign();
    const { storeId: secondId, offerId: secondOffer } = await openStore(admin, { name: 'Segunda campaña' });
    mockStripe();
    await start(t);
    const [first] = await rows(t, 'orders');
    await t.run(async ctx => {
      const { _id, _creationTime, ...data } = first;
      for (let i = 0; i < 105; i++) await ctx.db.insert('orders', { ...data, storeId: secondId, offerId: secondOffer, attemptId: `second-${i}` });
    });
    const firstOrders = await admin.query(api.orders.list, { storeId });
    expect(firstOrders.map(order => order._id)).toEqual([first._id]);
    const secondOrders = await admin.query(api.orders.list, { storeId: secondId });
    expect(secondOrders).toHaveLength(100);
    expect(secondOrders.every(order => order.storeId === secondId)).toBe(true);
  });

  it('lists the latest paid sales of every store by payment time, without unpaid orders', async () => {
    const { t, admin, ids, storeId } = await campaign();
    const { storeId: secondId, offerId: secondOffer } = await openStore(admin, { name: 'Segunda campaña' });
    mockStripe();
    expect(await admin.query(api.orders.recentSales, {})).toEqual([]);
    await start(t, [ids.upsellA]);
    await sendWebhook(t, paidSession('cs_test_1', 3600));
    await start(t);
    const [order] = await rows(t, 'orders');
    const [transaction] = await rows(t, 'transactions');
    // The same sale in the other store, paid one second later.
    await t.run(async ctx => {
      const { _id, _creationTime, ...sale } = order;
      const orderId = await ctx.db.insert('orders', { ...sale, storeId: secondId, offerId: secondOffer, attemptId: 'second-store' });
      const { _id: chargeId, _creationTime: chargedAt, ...charge } = transaction;
      await ctx.db.insert('transactions', { ...charge, orderId, stripeCheckoutSessionId: 'cs_test_2', paidAt: transaction.paidAt + 1000 });
    });
    const sales = await admin.query(api.orders.recentSales, {});
    expect(sales.map(sale => [sale.storeName, sale.storeId, sale.paidAt])).toEqual([
      ['Segunda campaña · EN', secondId, transaction.paidAt + 1000],
      ['Campaña inversión · EN', storeId, transaction.paidAt],
    ]);
    expect(sales[1]).toMatchObject({ _id: order._id, amount: 3600, currency: 'USD', isPostPurchase: false, buyer: { email: 'buyer@example.com', name: 'Compradora' } });
    expect(sales[1].items.map(item => item.name)).toEqual(expect.arrayContaining(['Ebook principal', 'Audiolibro']));
    expect(Object.keys(sales[1]).sort()).toEqual(['_id', 'amount', 'buyer', 'country', 'currency', 'isPostPurchase', 'items', 'paidAt', 'storeId', 'storeName']);
  });

  it('publishes the checkout separately from the live store offer', async () => {
    const { t, admin, ids, offerId, storeId, prices } = await campaign();
    const draft = { ...content, guarantee: { enabled: true, text: ' Probalo 30 días. ', days: 30 }, footer: { brandName: ' Finanzas claras ', termsUrl: '', privacyUrl: '' } };
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: draft });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).content.guarantee).toEqual({ enabled: true, text: '7 días.' });
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft.guarantee).toEqual({ enabled: true, text: 'Probalo 30 días.', days: 30 });
    await admin.mutation(api.offer_checkout.publish, { offerId });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.main, { price: 4200 }) });
    await admin.mutation(api.products.remove, { id: ids.bonus });
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.content.guarantee).toEqual({ enabled: true, text: 'Probalo 30 días.', days: 30 });
    expect(view.store.name).toBe('Finanzas claras');
    expect(view.offer.main.price).toBe(4200);
    expect(view.offer.bonuses).toEqual([]);
    expect(JSON.stringify(view)).not.toContain('files.example.com');
  });
});
