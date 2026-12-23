import { STORE_LANGUAGES } from '../shared/languages.js';
import { checkoutConfig, CHECKOUT_VERSION } from '../shared/checkout-copy.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, sendWebhook, content, product, openCheckout, ADMIN, rows } from './helpers';
import { campaign, campaignEnv, repriced, attempt, start, paidSession } from './campaign-fixture';

campaignEnv();

describe('guarantee, footer and reference values of the checkout', () => {
  it('upgrades a legacy guarantee immediately but leaves the new footer in the draft until publication', async () => {
    const { t, admin, offerId } = await campaign();
    const draft = {
      ...content,
      guarantee: { enabled: true, text: 'Podés solicitar un reembolso.', days: 7 },
      footer: { brandName: 'Mi marca', termsUrl: 'https://example.com/terms', privacyUrl: '', refundUrl: 'https://example.com/refunds', statementDescriptor: 'MI MARCA' },
    };
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: draft });
    const before = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(before.content.guarantee.days).toBeUndefined();
    expect(before.store.name).toBe('Ebook principal');
    const editor = await admin.query(api.offer_checkout.get, { offerId });
    expect(editor.draft).toMatchObject({ version: CHECKOUT_VERSION, guarantee: { enabled: true, mode: 'lifetime', text: '' }, footer: draft.footer });
    expect(editor.published.footer.brandName).toBe('');
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const published = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(published.content.guarantee).toEqual(editor.draft.guarantee);
    expect(published.content.footer).toEqual(draft.footer);
    expect(published.store.name).toBe('Mi marca');
  });

  it('rejects an invalid guarantee or footer on the server', async () => {
    const { admin, offerId } = await campaign();
    for (const patch of [
      { guarantee: { ...content.guarantee, days: -1 } },
      { guarantee: { ...content.guarantee, days: 0 } },
      { guarantee: { ...content.guarantee, days: 366 } },
      { guarantee: { ...content.guarantee, days: 1.5 } },
      { guarantee: { ...content.guarantee, text: 'x'.repeat(1201) } },
      { footer: { brandName: '', termsUrl: 'data:text/html,x', privacyUrl: '' } },
      { footer: { brandName: 'x'.repeat(121), termsUrl: '', privacyUrl: '' } },
      { footer: { brandName: '', termsUrl: '', privacyUrl: '', refundUrl: 'javascript:alert(1)' } },
      { footer: { brandName: '', termsUrl: '', privacyUrl: '', statementDescriptor: 'x'.repeat(121) } },
      { purchaseStyle: { accentColor: 'naranja' } },
    ]) await expect(admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, ...patch } })).rejects.toThrow();
  });

  it('publishes reference values without charging them or exposing deliveries', async () => {
    const { t, admin, storeId, prices, ids } = await campaign();
    const save = (compareAtPrice, referenceValue) => admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(repriced(prices, ids.main, { reference: compareAtPrice }), ids.bonus, { reference: referenceValue }) });
    await save(8500, 1500);
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.offer.main.compareAtPrice).toBe(8500);
    expect(view.offer.bonuses[0].referenceValue).toBe(1500);
    expect(JSON.stringify(view)).not.toContain('deliverables');
    mockStripe();
    await start(t);
    expect((await rows(t, 'orders'))[0].total).toBe(2700);
    await expect(save(2500, 1500)).rejects.toThrow('mayor al precio de venta');
    await expect(save(8500, -1)).rejects.toThrow('importe válido');
  });
});

describe('checkout presentation settings', () => {
  it('shows the purchase notices the published checkout asks for', async () => {
    const { t, admin, offerId } = await campaign();
    const getView = () => t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    const save = notifications => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, version: CHECKOUT_VERSION, checkout: { notifications } } });
    const fresh = await getView();
    expect(fresh.content.activity).toEqual({ noticeRegion: 'en' });
    expect(checkoutConfig(fresh).notifications).toBe(false);
    await save(false);
    await admin.mutation(api.offer_checkout.publish, { offerId });
    expect(checkoutConfig(await getView()).notifications).toBe(false);
    await save(true);
    expect(checkoutConfig(await getView()).notifications).toBe(false);
    await admin.mutation(api.offer_checkout.publish, { offerId });
    expect(checkoutConfig(await getView()).notifications).toBe(true);
  });

  it('stores reference prices only for extras of the store and above their price, for admins', async () => {
    const { t, admin, ids, storeId, prices } = await campaign();
    // An extra's struck-through price belongs to the store.
    const references = table => ({ id: storeId, prices: table });
    const referenced = repriced(prices, ids.upsellA, { reference: 1800 });
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(t.mutation(api.stores.setPrices, references(referenced))).rejects.toThrow();
    await expect(stranger.mutation(api.stores.setPrices, references(referenced))).rejects.toThrow('no tiene acceso');
    const invalid = table => admin.mutation(api.stores.setPrices, references(table));
    await expect(invalid(repriced(prices, ids.upsellA, { reference: 900 }))).rejects.toThrow('mayor');
    await expect(invalid([...prices, { productId: ids.other, reference: 5000 }])).rejects.toThrow('ya no está en la oferta');
    await expect(invalid([...referenced, { productId: ids.upsellA, price: 900, reference: 1900 }])).rejects.toThrow('una sola vez');

    await admin.mutation(api.stores.setPrices, references(referenced));
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.offer.upsells.map(upsell => [upsell.price, upsell.compareAtPrice])).toEqual([[900, 1800], [500, undefined]]);
    expect(view.activity).toEqual({ sales: 0 });

    // The reference never changes the charge.
    const { requests } = mockStripe();
    await start(t, [ids.upsellA]);
    expect((await rows(t, 'orders'))[0].total).toBe(3600);
    expect(requests).toHaveLength(1);

    // A price that reaches the reference is refused with it and shows none without it; removing the
    // extra drops its prices.
    await expect(invalid(repriced(referenced, ids.upsellA, { price: 1800 }))).rejects.toThrow('mayor');
    await admin.mutation(api.stores.setPrices, references(repriced(prices, ids.upsellA, { price: 1800 })));
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).offer.upsells[0].compareAtPrice).toBeUndefined();
    await admin.mutation(api.products.remove, { id: ids.upsellA });
    expect((await rows(t, 'stores'))[0].prices.some(entry => entry.productId === ids.upsellA)).toBe(false);
  });
});

describe('product presentation shared by the purchase cards', () => {
  it('reuses product copy and reference prices in the checkout without changing charges', async () => {
    const { t, admin, ids, storeId, prices } = await campaign();
    const data = { ...product('Audiolibro', 'upsellA', 'upsell'), description: ' Resumen para escuchar ', featured: true };
    await admin.mutation(api.products.update, { id: ids.upsellA, ...data });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(repriced(prices, ids.upsellA, { reference: 2400 }), ids.main, { reference: 5400 }) });
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.offer.main.compareAtPrice).toBe(5400);
    expect(view.offer.upsells[0]).toMatchObject({ description: 'Resumen para escuchar', featured: true, compareAtPrice: 2400, price: 900 });
    expect(JSON.stringify(view)).not.toContain('deliverables');
    mockStripe();
    await start(t, [ids.upsellA]);
    expect((await rows(t, 'orders'))[0].total).toBe(3600);
    // A save that does not say whether the product is featured leaves that and the store's reference as they were.
    await admin.mutation(api.products.update, { id: ids.upsellA, ...product('Audio actualizado', 'upsellA', 'upsell') });
    expect(await t.run(ctx => ctx.db.get(ids.upsellA))).toMatchObject({ name: 'Audio actualizado', description: 'Descripción de Audio actualizado', featured: true });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).offer.upsells[0]).toMatchObject({ name: 'Audio actualizado', compareAtPrice: 2400 });
  });

  it('does not invent discounts across markets or restore a reference after an explicit clear', async () => {
    const { t, admin, ids, offerId, storeId, prices } = await campaign({ languages: ['en', 'es'] });
    const view = async subdomain => (await t.query(api.storefront.getCheckout, { subdomain })).offer.upsells[0].compareAtPrice;
    // The same offer in its Spanish market has its own reference for the extra.
    const spanish = await admin.mutation(api.stores.create, { offerId, language: 'es', status: 'active', subdomain: 'inversion-es', prices: repriced(prices, ids.upsellA, { reference: 5000 }) });
    await openCheckout(admin, spanish);
    expect(await view('inversion-es')).toBe(5000);
    expect(await view('inversion')).toBeUndefined();
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.upsellA, { reference: 1800 }) });
    expect(await view('inversion')).toBe(1800);
    for (const reference of [900, 800]) {
      await expect(admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.upsellA, { reference }) })).rejects.toThrow('mayor');
    }
    await admin.mutation(api.stores.setPrices, { id: storeId, prices });
    expect(await view('inversion')).toBeUndefined();
    expect(await view('inversion-es')).toBe(5000);
  });

  it('validates and protects product presentation fields on the server', async () => {
    const { t, admin, ids } = await campaign();
    const data = { id: ids.main, ...product('Ebook', 'main'), description: 'Resumen', featured: true };
    await expect(t.mutation(api.products.update, data)).rejects.toThrow();
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(stranger.mutation(api.products.update, data)).rejects.toThrow();
    await expect(admin.mutation(api.products.update, { ...data, description: 'x'.repeat(2001) })).rejects.toThrow('Descripción');
    // A product has one description per language: there is no short one to send.
    await expect(admin.mutation(api.products.update, { ...data, shortDescription: 'Resumen' })).rejects.toThrow();
    await admin.mutation(api.products.update, data);
    expect(await t.run(ctx => ctx.db.get(ids.main))).toMatchObject({ description: 'Resumen', featured: true });
    await admin.mutation(api.products.update, { ...data, description: '', featured: false });
    expect(await t.run(ctx => ctx.db.get(ids.main))).toMatchObject({ description: '', featured: false });
  });
});

describe('product deliverables', () => {
  it('saves a product without deliverables, adds documents and web links later, and allows removing them all', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const offerId = await admin.mutation(api.offers.create, { name: 'Recursos', sourceLanguage: 'en' });
    const data = product('Recurso pendiente', 'pending', 'main', []);
    const files = deliverables => [{ language: 'en', deliverables }];
    const id = await admin.mutation(api.products.create, { offerId, ...data });
    expect((await t.run(ctx => ctx.db.get(id))).files).toEqual([]);
    const deliverables = [
      { title: 'Documento', url: 'https://files.example.com/guia.pdf', kind: 'file' },
      { title: 'Acceso al curso', url: 'https://example.com/curso?acceso=abc#inicio', kind: 'link' },
    ];
    await admin.mutation(api.products.update, { id, ...data, files: files(deliverables) });
    expect((await t.run(ctx => ctx.db.get(id))).files).toEqual(files(deliverables));
    const linkedId = await admin.mutation(api.products.create, { offerId, ...data, role: 'bonus', files: files([deliverables[1]]) });
    expect((await t.run(ctx => ctx.db.get(linkedId))).files).toEqual(files([deliverables[1]]));
    await admin.mutation(api.products.update, { id, ...data });
    expect((await t.run(ctx => ctx.db.get(id))).files).toEqual([]);
    for (const url of ['', 'no-es-un-enlace', 'javascript:alert(1)', 'data:text/html,hello']) {
      await expect(admin.mutation(api.products.update, { id, ...data, files: files([{ title: 'Acceso', url }]) })).rejects.toThrow();
    }
    expect((await t.run(ctx => ctx.db.get(id))).files).toEqual([]);
  });
});

describe('storefront languages', () => {
  it('checks the most Stripe charges for the basket and, apart, for the post-purchase offer', async () => {
    const { admin, ids, storeId, prices } = await campaign();
    const most = 99_999_999;
    const save = (price, postPrice) => admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(repriced(prices, ids.main, { price }), ids.post, { price: postPrice }) });
    // The basket is the main product with both extras (900 + 500).
    await expect(save(most - 1400 + 1, 1000)).rejects.toThrow('máximo');
    await expect(save(most - 1400, most + 1)).rejects.toThrow('máximo');
    await save(most - 1400, most);
  });

  const fallback = new Set(['ca','sr','uk','mk','sq','is','hy','ka','kk','hi','bn']);
  it.each(STORE_LANGUAGES.map(({ code }) => [code, fallback.has(code) ? 'en' : code]))('%s keeps its own copy through payment, extras, delivery and the follow-up order', async (language, locale) => {
    const { t, ids } = await campaign({ language });
    const stripe = mockStripe();
    const args = { subdomain: 'inversion', upsellProductIds: [ids.upsellB], attemptId: attempt(), via: 'path', elements: true };
    await t.action(api.checkout.start, args);
    expect(stripe.requests[0].body).toMatchObject({ locale, 'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': '2700', 'line_items[1][price_data][unit_amount]': '500' });
    await sendWebhook(t, paidSession('cs_test_1', 3200));
    expect((await rows(t, 'orders'))[0]).toMatchObject({ total: 3200, currency: 'USD', status: 'paid', storeLanguage: language });
    const delivered = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(delivered.presentation.language).toBe(language);
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path' });
    expect(stripe.requests.at(-1).body).toMatchObject({ locale, 'line_items[0][price_data][unit_amount]': '4700' });
    await sendWebhook(t, paidSession('cs_test_2', 4701));
    expect((await rows(t, 'orders')).at(-1).status).toBe('needs_review');
  });
});

describe('real store activity', () => {
  it('counts only paid first purchases and never shows the buyer', async () => {
    const { t } = await campaign();
    const activity = async () => (await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).activity;
    mockStripe();
    expect(await activity()).toEqual({ sales: 0 });
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700, { customer_details: { email: 'buyer@example.com', name: 'VALENTINA fernández' } }));
    await start(t);
    expect(await activity()).toEqual({ sales: 1 });
    // The post-purchase order of that buyer is not another sale.
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path' });
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    expect((await rows(t, 'orders')).map(order => order.status)).toEqual(['paid', 'pending', 'paid']);
    expect(await activity()).toEqual({ sales: 1 });
    const view = JSON.stringify(await t.query(api.storefront.getCheckout, { subdomain: 'inversion' }));
    expect(view).not.toContain('buyer@example.com');
    expect(view).not.toMatch(/valentina/i);
  });
});

describe('storefront presence', () => {
  afterEach(() => vi.useRealTimers());
  const session = n => `session-${String(n).padStart(12, '0')}`;
  const beat = (t, n, subdomain = 'inversion') => t.mutation(api.storefront.heartbeat, { subdomain, sessionId: session(n), page: 'checkout' });

  it('keeps one row per tab that reports in, and drops the ones that stopped long ago', async () => {
    const { t } = await campaign();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
    await beat(t, 1); await beat(t, 1); await beat(t, 2);
    // Neither a made-up session id nor a store that does not exist leaves a row.
    await t.mutation(api.storefront.heartbeat, { subdomain: 'inversion', sessionId: 'short', page: 'checkout' });
    await beat(t, 9, 'no-existe');
    expect((await rows(t, 'checkoutPresence')).map(row => row.sessionId)).toEqual([session(1), session(2)]);

    // Old rows are removed by later reports.
    vi.setSystemTime(1_800_000_000_000 + 900_000);
    await beat(t, 3);
    expect((await rows(t, 'checkoutPresence')).map(row => row.sessionId)).toEqual([session(3)]);
  });
});
