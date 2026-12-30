import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { deliveryEmail } from '../convex/lib/email_templates';
import { backend, signedIn, mockStripe, mockResend, stripeEvent, sendWebhook, content, product, openStore, openCheckout, WEBHOOK_SECRET, ADMIN, rows, startCheckout } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { ACTIVE_OFFER_VIEWS, DAY_MS } from '../shared/analytics.js';
import { withMainPrice } from '../src/panel/offer/OpenMarketDialog.jsx';

const KEY = 'lookup-key-test-only';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const start = (t, subdomain, upsellProductIds = []) => startCheckout(t, { subdomain, upsellProductIds });
const pay = (t, sessionId, amount, currency, email = 'buyer@example.com') => sendWebhook(t, stripeEvent('checkout.session.completed', {
  id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: amount, currency,
  customer_details: { email, name: 'Compradora' },
}));

// One offer in Spanish and Portuguese: a main e-book, a bonus, an extra and a post-purchase app.
async function offer() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const first = await openStore(admin, { translated: true,
    name: 'Baja de peso en 7 días', language: 'es', languages: ['es', 'pt'], subdomain: 'peso-us', pixels: ['1234567890'],
    main: { key: 'main', name: 'Guía', price: 2700, reference: 5400 },
    bonuses: [{ key: 'bonus', name: 'Recetario', value: 1500 }],
    upsells: [{ key: 'extra', name: 'Plan de 30 días', price: 900 }],
    post: { key: 'app', name: 'App de seguimiento', price: 4700, type: 'app', appUrl: 'https://app.example.com/', files: undefined },
  });
  await openCheckout(admin, first.storeId);
  return { t, admin, ...first };
}

describe('an offer and its stores', () => {
  it('sells the same products at each store\'s own prices', async () => {
    const { t, admin, offerId, ids } = await offer();
    const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'peso-pt', status: 'active',
      prices: [{ productId: ids.main, price: 49900 }, { productId: ids.extra, price: 14900 }] });
    await openCheckout(admin, pt);

    const us = await t.query(api.storefront.getCheckout, { subdomain: 'peso-us' });
    const ptView = await t.query(api.storefront.getCheckout, { subdomain: 'peso-pt' });
    expect(us.store).toMatchObject({ currency: 'USD', language: 'es', name: 'Guía', metaPixelIds: ['1234567890'] });
    expect(us.offer.main).toMatchObject({ name: 'Guía', price: 2700, compareAtPrice: 5400 });
    expect(us.offer.bonuses).toMatchObject([{ name: 'Recetario', referenceValue: 1500 }]);
    expect(us.offer.upsells).toMatchObject([{ name: 'Plan de 30 días', price: 900 }]);
    expect(ptView.store).toMatchObject({ currency: 'USD', language: 'pt', metaPixelIds: ['1234567890'] });
    expect(ptView.offer.main).toMatchObject({ name: 'Guía', price: 49900 });
    expect(ptView.offer.main.compareAtPrice).toBeUndefined();
    expect(ptView.offer.upsells).toMatchObject([{ price: 14900 }]);

    mockStripe();
    await start(t, 'peso-pt', [ids.extra]);
    const [order] = await rows(t, 'orders');
    expect(order).toMatchObject({ offerId, storeId: pt, currency: 'USD', total: 64800, storeLanguage: 'pt' });
    expect(order.items.map(item => [item.role, item.price])).toEqual([['main', 49900], ['bonus', 0], ['upsell', 14900]]);
  });

  it.each([false, true])('keeps the offer name private in a translated market (brand: %s)', async branded => {
    const { t, admin, offerId, storeId, ids } = await offer();
    const subdomain = 'peso-pt';
    const internalName = 'Interna 47';
    const expected = branded ? 'Vida saudável' : 'Guia de saúde';
    await admin.mutation(api.offers.update, { id: offerId, name: internalName });
    await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain });
    await admin.mutation(api.products.setTexts, { id: ids.main, language: 'pt', name: 'Guia de saúde', description: 'Guia em português' });
    if (branded) {
      const footer = { brandName: 'Vida sana', termsUrl: '', privacyUrl: '' };
      await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, footer } });
      // The brand is published once the market has it in its language.
      const { texts } = await admin.query(api.translations.list, { offerId, language: 'pt' });
      const key = texts.find(row => row.source === footer.brandName).key;
      await admin.mutation(api.translations.saveText, { offerId, language: 'pt', key, text: expected });
      await admin.mutation(api.offer_checkout.publish, { offerId });
    }
    expect((await admin.query(api.stores.get, { id: storeId })).name).toBe(internalName);
    const checkout = await t.query(api.storefront.getCheckout, { subdomain });
    const support = await t.query(api.contact_requests.page, { subdomain });
    mockStripe();
    const { sessionId } = await start(t, subdomain);
    await pay(t, sessionId, 2700, 'usd');
    const delivery = await t.query(api.storefront.getDelivery, { sessionId });
    const [transaction] = await rows(t, 'transactions');
    const email = deliveryEmail(await t.query(internal.emails.context, { transactionId: transaction._id }));
    expect([checkout.store.name, support.storeName, delivery.storeName]).toEqual(Array(3).fill(expected));
    expect(email.subject).toBe(`Seu acesso a ${expected}`);
    expect(JSON.stringify({ checkout, support, delivery, email })).not.toContain(internalName);
  });

  it('leaves out of a store the extra and the post-purchase offer it has no price for', async () => {
    const { t, admin, offerId, ids } = await offer();
    const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'peso-pt', status: 'active', prices: [{ productId: ids.main, price: 49900 }] });
    await openCheckout(admin, pt);
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'peso-pt' });
    expect(view.offer.upsells).toEqual([]);
    mockStripe();
    await expect(start(t, 'peso-pt', [ids.extra])).rejects.toThrow('no pertenece a esta oferta');
    const session = await start(t, 'peso-pt');
    await pay(t, session.sessionId, 49900, 'usd');
    expect((await t.query(api.storefront.getDelivery, { sessionId: session.sessionId })).postPurchaseOffer).toBeNull();
  });

  it('opens a market with the checkout of the original one: same options, color, prices and the checkout opened on its own', async () => {
    const { t, admin, offerId, storeId, ids, prices } = await offer();
    // The checkout's own options and color, saved and published in the original market.
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, checkout: { showTimer: false, showUrgencyBar: true, urgencyMinutes: 7, urgencyColor: '#112233' }, purchaseStyle: { accentColor: '#0a7d4f' } } });
    await admin.mutation(api.offer_checkout.publish, { offerId });
    await admin.mutation(api.stores.setDirectCheckout, { id: storeId, enabled: true });
    // A market that is not the original one, opened before: nothing is taken from it.
    await admin.mutation(api.stores.create, { offerId, language: 'en', prices: [{ productId: ids.main, price: 100 }] });

    const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'peso-pt' });
    expect(await admin.query(api.stores.get, { id: pt })).toMatchObject({ status: 'active', prices, directCheckout: true, problems: [] });
    const original = await t.query(api.storefront.getCheckout, { subdomain: 'peso-us' });
    const opened = await t.query(api.storefront.getCheckout, { subdomain: 'peso-pt' });
    expect(opened.store.language).toBe('pt');
    expect(opened.content.checkout).toEqual({ urgencyColor: '#112233' });
    expect(opened.content.checkout).toEqual(original.content.checkout);
    expect(opened.content.style).toEqual({ ...original.content.style, accentColor: '#0a7d4f' });
    // The same extras, struck-through prices and post-purchase offer, at the same prices.
    expect(opened.offer.main).toMatchObject({ price: 2700, compareAtPrice: 5400 });
    expect(opened.offer.bonuses).toMatchObject([{ referenceValue: 1500 }]);
    expect(opened.offer.upsells).toMatchObject([{ price: 900 }]);
    expect((await admin.query(api.stores.sale, { id: pt })).postPurchase).toMatchObject({ enabled: true, price: 4700 });
    // Its own from then on: a new price in the original market does not reach it.
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: ids.main, price: 9900 }] });
    expect((await admin.query(api.stores.get, { id: pt })).prices).toEqual(prices);
  });

  it('keeps the copied prices of the other products when the price of the main one is confirmed in the new market', async () => {
    const { admin, offerId, ids, prices } = await offer();
    const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt' });
    const opened = await admin.query(api.stores.get, { id: pt });
    // What the dialog of a market just opened saves: the whole table, with the main product's entry as typed.
    await admin.mutation(api.stores.setPrices, { id: pt, prices: withMainPrice(opened.prices, ids.main, { price: 1900, reference: undefined }) });
    expect((await admin.query(api.stores.get, { id: pt })).prices).toEqual([{ productId: ids.main, price: 1900 }, ...prices.filter(entry => entry.productId !== ids.main)]);
    expect(withMainPrice([], ids.main, { price: 1900, reference: 3800 })).toEqual([{ productId: ids.main, price: 1900, reference: 3800 }]);
  });

  it('copies no price of a product the offer no longer has', async () => {
    const { t, admin, offerId, ids, prices } = await offer();
    await t.run(ctx => ctx.db.delete(ids.extra));
    const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt' });
    expect((await admin.query(api.stores.get, { id: pt })).prices).toEqual(prices.filter(entry => entry.productId !== ids.extra));
  });

  it('delivers each e-book in the language of the store, and the app with one link for all', async () => {
    const { t, admin, offerId, ids } = await offer();
    // The Portuguese files are their own documents.
    for (const key of ['main', 'bonus', 'extra']) {
      const saved = await t.run(ctx => ctx.db.get(ids[key]));
      const { _id, _creationTime, offerId: _offer, position, ...fields } = saved;
      await admin.mutation(api.products.update, { id: ids[key], ...fields, files: [
        { language: 'es', deliverables: [{ title: 'PDF', url: `https://files.example.com/${key}-es.pdf` }] },
        { language: 'pt', deliverables: [{ title: 'PDF', url: `https://files.example.com/${key}-pt.pdf` }] },
      ] });
    }
    const br = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'peso-br', status: 'active',
      prices: [{ productId: ids.main, price: 9700 }, { productId: ids.app, price: 19700 }] });
    await openCheckout(admin, br);
    mockStripe(); mockResend();
    const session = await start(t, 'peso-br');
    await pay(t, session.sessionId, 9700, 'usd');
    const delivery = await t.query(api.storefront.getDelivery, { sessionId: session.sessionId });
    expect(delivery.deliveries.map(link => link.url)).toEqual(['https://files.example.com/main-pt.pdf', 'https://files.example.com/bonus-pt.pdf']);
    expect(delivery.postPurchaseOffer).toMatchObject({ name: 'App de seguimiento', price: 19700, currency: 'USD' });

    const post = await t.action(api.checkout.startPostPurchase, { parentSessionId: session.sessionId, attemptId: crypto.randomUUID(), via: 'path' });
    await pay(t, post.sessionId, 19700, 'usd');
    const after = await t.query(api.storefront.getDelivery, { sessionId: post.sessionId });
    expect(after.storeName).toBe('Guía');
    expect(after.deliveries.at(-1)).toMatchObject({ productName: 'App de seguimiento', title: 'App de seguimiento', url: 'https://app.example.com/', kind: 'link' });

    // The Spanish store keeps handing over the Spanish files.
    const spanish = await start(t, 'peso-us');
    await pay(t, spanish.sessionId, 2700, 'usd');
    expect((await t.query(api.storefront.getDelivery, { sessionId: spanish.sessionId })).deliveries[0].url).toBe('https://files.example.com/main-es.pdf');
  });

  it('enables the main 25% downsell only at creation, with or without a first market', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const alone = await admin.mutation(api.offers.create, { name: 'Libro', sourceLanguage: 'es' });
    const { offerId } = await admin.mutation(api.offers.open, { name: 'Curso', language: 'en' });
    const read = id => admin.query(api.offers.get, { id });
    for (const id of [alone, offerId]) {
      expect(await read(id)).toMatchObject({ downsell: { enabled: true, percent: 25 }, postPurchase: { enabled: false } });
    }
    await t.run(ctx => ctx.db.patch(alone, { downsell: undefined }));
    const custom = { enabled: false, percent: 15 };
    await admin.mutation(api.offers.update, { id: offerId, downsell: custom });
    for (const id of [alone, offerId]) await admin.mutation(api.offers.update, { id, name: 'Editada' });
    expect((await read(alone)).downsell).toBeUndefined();
    expect((await read(offerId)).downsell).toEqual(custom);
  });

  it('opens an offer together with its first store: active, in the offer\'s language, where its content is written', async () => {
    const { t, admin } = await offer();
    const { offerId, storeId } = await admin.mutation(api.offers.open, { name: ' Curso de huerta ', language: 'pt', subdomain: 'Huerta' });
    expect(await admin.query(api.offers.get, { id: offerId })).toMatchObject({ name: 'Curso de huerta', sourceLanguage: 'pt', postPurchase: { enabled: false }, tracking: { metaPixelIds: [] } });
    expect(await admin.query(api.stores.get, { id: storeId })).toMatchObject({
      offerId, name: 'Curso de huerta', language: 'pt', status: 'active', subdomain: 'huerta', prices: [], problems: ['Agregá el producto principal de la oferta.'],
    });
    expect((await admin.query(api.offers.list, {}))[0]).toMatchObject({ _id: offerId, name: 'Curso de huerta', sourceLanguage: 'pt', products: 0, stores: [{ _id: storeId, language: 'pt', status: 'active', subdomain: 'huerta', price: null }] });
    expect(await admin.query(api.offers.checklist, { id: offerId })).toMatchObject([{ storeId, source: true, pendingTexts: 0 }]);
    // The checkout of the offer is written in that store's language; its quiz is its market's own.
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content });
    expect(await admin.query(api.offer_checkout.get, { offerId })).toMatchObject({ sourceLanguage: 'pt', draft: { guarantee: { mode: 'lifetime' } }, published: null });
    await admin.mutation(api.offer_checkout.publish, { offerId });
    await admin.mutation(api.quizzes.save, { storeId, quiz: createQuizTemplate('Curso de huerta') });
    expect((await admin.query(api.landings.list, { storeId })).map(row => row.kind)).toEqual(['quiz']);
    // Its language stays, and it sells once it has a product with a file and a price.
    await expect(admin.mutation(api.offers.update, { id: offerId, sourceLanguage: 'es' })).rejects.toThrow('El idioma original de la oferta no se cambia');
    const main = await admin.mutation(api.products.create, { offerId, ...product('Huerta en casa', 'huerta', 'main', ['pt']) });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: main, price: 9700 }] });
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'active' });
    await openCheckout(admin, storeId);
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'huerta' })).toMatchObject({ home: 'checkout', store: { language: 'pt', currency: 'USD' }, content: { guarantee: { mode: 'lifetime' } }, offer: { main: { name: 'Huerta en casa', price: 9700 } } });

    // Without an address the store has none yet. Nothing is created when a value is refused.
    const bare = await admin.mutation(api.offers.open, { name: 'Sin dirección', language: 'en' });
    expect((await admin.query(api.stores.get, { id: bare.storeId })).subdomain).toBeUndefined();
    const count = (await rows(t, 'offers')).length;
    for (const [args, message] of [
      [{ name: ' ', language: 'es' }, 'Nombre: completá este campo.'],
      [{ name: 'Otra', language: 'es', subdomain: 'peso-us' }, 'Subdominio: ya lo usa otro mercado.'],
    ]) await expect(admin.mutation(api.offers.open, args)).rejects.toThrow(message);
    // The currency is not the caller's to choose: every store opens in the base one.
    await expect(admin.mutation(api.offers.open, { name: 'Otra', language: 'es', currency: 'MXN' })).rejects.toThrow();
    await expect(admin.mutation(api.offers.open, { name: 'Otra', language: 'xx' })).rejects.toThrow();
    expect(await rows(t, 'offers')).toHaveLength(count);
    expect((await rows(t, 'stores')).filter(store => store.name === 'Otra')).toEqual([]);
  });

  it('lists every store of the offer with what it still needs: its own problems and the texts pending in its language', async () => {
    const { admin, offerId, storeId, ids } = await offer();
    // What the checkout says in the seller's words: the benefits of the post-purchase offer and the brand.
    const benefits = { enabled: true, title: 'Lo que sumás', subtitle: 'Todo en un solo lugar.', items: [{ title: 'Seguimiento diario', description: 'Registrá tu avance.', icon: 'check' }] };
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, postPurchaseBenefits: benefits, footer: { brandName: 'Vida sana', termsUrl: '', privacyUrl: '' } } });
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const br = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'peso-br', status: 'active', prices: [{ productId: ids.main, price: 9700 }] });
    await openCheckout(admin, br);
    // A store in a language no product has a file in, without a price nor an address: born active, not selling.
    const en = await admin.mutation(api.stores.create, { offerId, language: 'en', prices: [] });
    const status = async language => (await admin.query(api.translations.status, { offerId })).languages.find(row => row.language === language);
    const checklist = () => admin.query(api.offers.checklist, { id: offerId });
    // Portuguese has reviewed product texts. English only needs the main product and bonus until the other products have prices.
    const { texts: written, pending: all } = await status('pt');
    expect(written).toBe(5);
    expect(all).toBe(written);
    expect((await status('en')).pending).toBe(all + 2);
    const markets = await checklist();
    for (const market of markets) expect(market.changes).toEqual({ checkout: false, custom: false, quiz: false });
    expect(markets.map(({ issues, unpriced, pendingProducts, changes, ...summary }) => summary)).toEqual([
      { storeId, language: 'es', status: 'active', subdomain: 'peso-us', source: true, priced: true, published: true, problems: [], pendingTexts: 0 },
      { storeId: br, language: 'pt', status: 'active', subdomain: 'peso-br', source: false, priced: true, published: true, problems: [], pendingTexts: all },
      { storeId: en, language: 'en', status: 'active', subdomain: '', source: false, priced: false, published: false, pendingTexts: all + 2,
        problems: ['Cargá el precio del producto principal en este mercado.', 'Falta traducir «Guía» a Inglés. Revisá Idiomas.', '«Guía» no tiene archivo en Inglés.', 'Falta traducir «Recetario» a Inglés. Revisá Idiomas.', '«Recetario» no tiene archivo en Inglés.'] },
    ]);
    expect(markets[0]).toMatchObject({ issues: [], pendingProducts: [], unpriced: [] });
    expect(markets[1].unpriced.map(item => item.productId)).toEqual([ids.extra, ids.app]);
    expect(markets[2].issues.map(issue => issue.kind)).toEqual(['price', 'translation', 'file', 'translation', 'file']);
    expect(markets[2].pendingProducts.map(item => item.productId)).toEqual([ids.main, ids.bonus]);
    // Each language counts its own: a text translated to Portuguese is still pending in English.
    const { texts } = await admin.query(api.translations.list, { offerId, language: 'pt' });
    await admin.mutation(api.translations.saveText, { offerId, language: 'pt', key: texts.find(row => row.source === benefits.title).key, text: 'O que você ganha' });
    expect((await checklist()).map(row => [row.language, row.pendingTexts, row.problems.length])).toEqual([
      ['es', 0, 0], ['pt', all - 1, 0], ['en', all + 2, 5],
    ]);
  });

  it('opens a store active, and tells what it still needs before it sells', async () => {
    const { t, admin, offerId, ids } = await offer();
    const base = { offerId, language: 'en' };
    const storeId = await admin.mutation(api.stores.create, { ...base, subdomain: 'peso-en', prices: [{ productId: ids.main, price: 2700 }] });
    expect(await admin.query(api.stores.get, { id: storeId })).toMatchObject({ status: 'active', problems: ['Falta traducir «Guía» a Inglés. Revisá Idiomas.', '«Guía» no tiene archivo en Inglés.', 'Falta traducir «Recetario» a Inglés. Revisá Idiomas.', '«Recetario» no tiene archivo en Inglés.'] });
    // Its checkout is open, but this store cannot deliver yet: it is not public.
    await openCheckout(admin, storeId);
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'peso-en' })).toBeNull();
    // An offer has one market per language.
    await expect(admin.mutation(api.stores.create, base)).rejects.toThrow('Esta oferta ya tiene un mercado en ese idioma.');
  });

  it('checks the price table against the offer', async () => {
    const { admin, storeId, ids, offerId } = await offer();
    const other = await openStore(admin, { name: 'Otra', subdomain: 'otra' });
    const set = prices => admin.mutation(api.stores.setPrices, { id: storeId, prices });
    await expect(set([{ productId: other.ids.main, price: 100 }])).rejects.toThrow('ya no está en la oferta');
    await expect(set([{ productId: ids.main, price: 2700 }, { productId: ids.main, price: 2700 }])).rejects.toThrow('una sola vez');
    await expect(set([{ productId: ids.main, price: 2700, reference: 2700 }])).rejects.toThrow('mayor al precio de venta');
    await expect(set([{ productId: ids.main, price: 0 }])).rejects.toThrow('importe válido');
    // An active store keeps a price for its main product.
    await expect(set([{ productId: ids.extra, price: 900 }])).rejects.toThrow('Cargá el precio del producto principal');
    await set([{ productId: ids.main, price: 3700 }, { productId: ids.bonus, price: 500, reference: 2000 }]);
    const store = await admin.query(api.stores.get, { id: storeId });
    // A bonus is free: only its value is kept.
    expect(store.prices).toEqual([{ productId: ids.main, price: 3700 }, { productId: ids.bonus, reference: 2000 }]);
    expect((await admin.query(api.offers.list, {})).find(row => row._id === offerId).stores).toMatchObject([{ _id: storeId, price: 3700, language: 'es' }]);
  });

  it('keeps one product per role within its limits and renames its stores with the offer', async () => {
    const { t, admin, offerId, ids, storeId } = await offer();
    await expect(admin.mutation(api.products.create, { offerId, ...product('Otra guía', 'x', 'main') })).rejects.toThrow('ya tiene un producto principal');
    await expect(admin.mutation(api.products.create, { offerId, ...product('Otra app', 'y', 'post_purchase') })).rejects.toThrow('ya tiene un producto de post-compra');
    const second = await admin.mutation(api.products.create, { offerId, ...product('Lista de compras', 'lista', 'bonus', ['es']) });
    expect((await admin.query(api.products.list, { offerId })).map(item => [item.role, item.name])).toEqual([
      ['main', 'Guía'], ['bonus', 'Recetario'], ['bonus', 'Lista de compras'], ['upsell', 'Plan de 30 días'], ['post_purchase', 'App de seguimiento'],
    ]);
    await admin.mutation(api.products.reorder, { offerId, role: 'bonus', ids: [second, ids.bonus] });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'peso-us' })).offer.bonuses.map(item => item.name)).toEqual(['Lista de compras', 'Recetario']);

    await expect(admin.mutation(api.products.remove, { id: ids.main })).rejects.toThrow('quedaría sin poder vender: Agregá el producto principal de la oferta.');
    await admin.mutation(api.products.remove, { id: ids.extra });
    expect((await admin.query(api.stores.get, { id: storeId })).prices.some(entry => entry.productId === ids.extra)).toBe(false);

    await admin.mutation(api.offers.update, { id: offerId, name: 'Baja de peso' });
    expect((await admin.query(api.stores.get, { id: storeId })).name).toBe('Baja de peso');
    await expect(admin.mutation(api.offers.remove, { id: offerId })).rejects.toThrow('Eliminá primero los mercados');
  });

  it('answers paid-exists for a buyer of any store of the offer', async () => {
    const { t, admin, offerId, ids } = await offer();
    const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt', subdomain: 'peso-pt', status: 'active', prices: [{ productId: ids.main, price: 49900 }] });
    await openCheckout(admin, pt);
    const other = await openStore(admin, { name: 'Otra', subdomain: 'otra' });
    mockStripe(); mockResend();
    const session = await start(t, 'peso-pt');
    await pay(t, session.sessionId, 49900, 'usd', 'Ana@Example.com');
    const check = body => t.fetch('/api/orders/paid-exists', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) }).then(response => response.json());
    expect(await check({ offerId, email: 'ana@example.com' })).toEqual({ exists: true });
    expect(await check({ offerId: other.offerId, email: 'ana@example.com' })).toEqual({ exists: false });
    expect(await check({ offerId, email: 'nadie@example.com' })).toEqual({ exists: false });
  });

  it('tells which offers had ten views or more in the last day, all their markets together', async () => {
    const { t, admin, offerId, storeId } = await offer();
    const quiet = await openStore(admin, { name: 'Oferta con pocas visitas' });
    const second = await admin.mutation(api.stores.create, { offerId, language: 'pt' });
    let count = 0;
    const view = (store, times) => t.run(async ctx => {
      for (let i = 0; i < times; i++) await ctx.db.insert('pageViews', { storeId: store, page: 'landing', day: '2026-01-01', eventId: `view-${++count}` });
    });
    const visited = () => admin.query(api.offers.visited, { now: Date.now() });
    expect(ACTIVE_OFFER_VIEWS).toBe(10);
    expect(await visited()).toEqual([]);
    // Nine between its two markets are not enough; neither are nine in the only market of another.
    await view(storeId, 4);
    await view(second, 5);
    await view(quiet.storeId, 9);
    expect(await visited()).toEqual([]);
    await view(second, 1);
    expect(await visited()).toEqual([offerId]);
    // The same views, a day later: nobody came since.
    expect(await admin.query(api.offers.visited, { now: Date.now() + DAY_MS + 1000 })).toEqual([]);
  });

  it('rejects anonymous visitors and other accounts on offers, products and stores', async () => {
    const { t, offerId, ids, storeId } = await offer();
    const stranger = await signedIn(t, 'stranger@example.com');
    for (const client of [t, stranger]) {
      for (const call of [
        () => client.query(api.offers.list, {}), () => client.query(api.offers.visited, { now: Date.now() }), () => client.query(api.offers.get, { id: offerId }),
        () => client.mutation(api.offers.create, { name: 'X', sourceLanguage: 'en' }), () => client.mutation(api.offers.update, { id: offerId, name: 'X' }),
        () => client.mutation(api.offers.open, { name: 'X', language: 'en' }), () => client.query(api.offers.checklist, { id: offerId }),
        () => client.mutation(api.offers.remove, { id: offerId }),
        () => client.query(api.products.list, { offerId }),
        () => client.mutation(api.products.create, { offerId, ...product('X', 'x', 'bonus') }), () => client.mutation(api.products.remove, { id: ids.bonus }),
        () => client.mutation(api.products.reorder, { offerId, role: 'bonus', ids: [ids.bonus] }),
        () => client.query(api.stores.list, {}), () => client.query(api.stores.get, { id: storeId }), () => client.query(api.stores.sale, { id: storeId }),
        () => client.mutation(api.stores.create, { offerId, language: 'en' }), () => client.mutation(api.stores.setPrices, { id: storeId, prices: [] }),
        () => client.mutation(api.stores.setStatus, { id: storeId, status: 'draft' }), () => client.mutation(api.stores.remove, { id: storeId }),
      ]) await expect(call()).rejects.toThrow();
    }
  });
});
