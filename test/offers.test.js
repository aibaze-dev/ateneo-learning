import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, mockResend, stripeEvent, sendWebhook, content, product, openStore, WEBHOOK_SECRET } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';

const ADMIN = 'owner@example.com';
const KEY = 'lookup-key-test-only';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const rows = (t, table) => t.run(ctx => ctx.db.query(table).collect());
const publish = async (admin, storeId, subdomain) => {
  await admin.mutation(api.landings.saveDraft, { storeId, subdomain, template: 'classic', draft: content });
  await admin.mutation(api.landings.publish, { storeId });
};
const start = (t, subdomain, upsellProductIds = []) => t.action(api.checkout.start, { subdomain, upsellProductIds, attemptId: crypto.randomUUID(), via: 'path' });
const pay = (t, sessionId, amount, currency, email = 'buyer@example.com') => sendWebhook(t, stripeEvent('checkout.session.completed', {
  id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: amount, currency,
  customer_details: { email, name: 'Compradora' },
}));

// One offer in Spanish and Portuguese: a main e-book, a bonus, an extra and a post-purchase app.
async function offer() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  await t.run(ctx => ctx.db.insert('stripeCurrencies', { country: 'US', codes: ['MXN', 'BRL'], checkedAt: Date.now() }));
  const first = await openStore(admin, {
    name: 'Baja de peso en 7 días', language: 'es', languages: ['es', 'pt'], currency: 'usd', subdomain: 'peso-us', pixels: ['1234567890'],
    main: { key: 'main', name: 'Guía', price: 2700, reference: 5400 },
    bonuses: [{ key: 'bonus', name: 'Recetario', value: 1500 }],
    upsells: [{ key: 'extra', name: 'Plan de 30 días', price: 900 }],
    post: { key: 'app', name: 'App de seguimiento', price: 4700, type: 'app', appUrl: 'https://app.example.com/', files: undefined },
  });
  await publish(admin, first.storeId, 'peso-us');
  return { t, admin, ...first };
}

describe('an offer and its stores', () => {
  it('sells the same products at each store\'s own prices and currency', async () => {
    const { t, admin, offerId, ids } = await offer();
    const mx = await admin.mutation(api.stores.create, { offerId, language: 'es', currency: 'MXN', subdomain: 'peso-mx', status: 'active',
      prices: [{ productId: ids.main, price: 49900 }, { productId: ids.extra, price: 14900 }] });
    await publish(admin, mx, 'peso-mx');

    const us = await t.query(api.storefront.getCheckout, { subdomain: 'peso-us' });
    const mxView = await t.query(api.storefront.getCheckout, { subdomain: 'peso-mx' });
    expect(us.store).toMatchObject({ currency: 'USD', language: 'es', name: 'Baja de peso en 7 días', metaPixelIds: ['1234567890'] });
    expect(us.offer.main).toMatchObject({ name: 'Guía', price: 2700, compareAtPrice: 5400 });
    expect(us.offer.bonuses).toMatchObject([{ name: 'Recetario', referenceValue: 1500 }]);
    expect(us.offer.upsells).toMatchObject([{ name: 'Plan de 30 días', price: 900 }]);
    expect(mxView.store).toMatchObject({ currency: 'MXN', language: 'es', metaPixelIds: ['1234567890'] });
    expect(mxView.offer.main).toMatchObject({ name: 'Guía', price: 49900 });
    expect(mxView.offer.main.compareAtPrice).toBeUndefined();
    expect(mxView.offer.upsells).toMatchObject([{ price: 14900 }]);

    mockStripe();
    await start(t, 'peso-mx', [ids.extra]);
    const [order] = await rows(t, 'orders');
    expect(order).toMatchObject({ offerId, storeId: mx, currency: 'MXN', total: 64800, storeLanguage: 'es' });
    expect(order.items.map(item => [item.role, item.price])).toEqual([['main', 49900], ['bonus', 0], ['upsell', 14900]]);
  });

  it('leaves out of a store the extra and the post-purchase offer it has no price for', async () => {
    const { t, admin, offerId, ids } = await offer();
    const mx = await admin.mutation(api.stores.create, { offerId, language: 'es', currency: 'MXN', subdomain: 'peso-mx', status: 'active', prices: [{ productId: ids.main, price: 49900 }] });
    await publish(admin, mx, 'peso-mx');
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'peso-mx' });
    expect(view.offer.upsells).toEqual([]);
    mockStripe();
    await expect(start(t, 'peso-mx', [ids.extra])).rejects.toThrow('no pertenece a esta oferta');
    const session = await start(t, 'peso-mx');
    await pay(t, session.sessionId, 49900, 'mxn');
    expect((await t.query(api.storefront.getDelivery, { sessionId: session.sessionId })).postPurchaseOffer).toBeNull();
  });

  it('delivers each e-book in the language of the store, and the app with one link for all', async () => {
    const { t, admin, offerId, ids, storeId } = await offer();
    // The Portuguese files are their own documents.
    for (const key of ['main', 'bonus', 'extra']) {
      const saved = await admin.query(api.products.get, { id: ids[key] });
      const { _id, _creationTime, offerId: _offer, position, ...fields } = saved;
      await admin.mutation(api.products.update, { id: ids[key], ...fields, files: [
        { language: 'es', deliverables: [{ title: 'PDF', url: `https://files.example.com/${key}-es.pdf` }] },
        { language: 'pt', deliverables: [{ title: 'PDF', url: `https://files.example.com/${key}-pt.pdf` }] },
      ] });
    }
    const br = await admin.mutation(api.stores.create, { offerId, language: 'pt', currency: 'BRL', subdomain: 'peso-br', status: 'active',
      prices: [{ productId: ids.main, price: 9700 }, { productId: ids.app, price: 19700 }] });
    // The landing is written from the Spanish store; publishing it there publishes it for every store.
    await expect(admin.mutation(api.landings.saveDraft, { storeId: br, template: 'classic', draft: content })).rejects.toThrow('Este contenido se edita desde una tienda en español');
    await publish(admin, storeId, 'peso-us');
    mockStripe(); mockResend();
    const session = await start(t, 'peso-br');
    await pay(t, session.sessionId, 9700, 'brl');
    const delivery = await t.query(api.storefront.getDelivery, { sessionId: session.sessionId });
    expect(delivery.deliveries.map(link => link.url)).toEqual(['https://files.example.com/main-pt.pdf', 'https://files.example.com/bonus-pt.pdf']);
    expect(delivery.postPurchaseOffer).toMatchObject({ name: 'App de seguimiento', price: 19700, currency: 'BRL' });

    const post = await t.action(api.checkout.startPostPurchase, { parentSessionId: session.sessionId, attemptId: crypto.randomUUID(), via: 'path' });
    await pay(t, post.sessionId, 19700, 'brl');
    const after = await t.query(api.storefront.getDelivery, { sessionId: post.sessionId });
    expect(after.deliveries.at(-1)).toMatchObject({ productName: 'App de seguimiento', title: 'App de seguimiento', url: 'https://app.example.com/', kind: 'link' });

    // The Spanish store keeps handing over the Spanish files.
    const spanish = await start(t, 'peso-us');
    await pay(t, spanish.sessionId, 2700, 'usd');
    expect((await t.query(api.storefront.getDelivery, { sessionId: spanish.sessionId })).deliveries[0].url).toBe('https://files.example.com/main-es.pdf');
  });

  it('opens an offer together with its first store: a draft in the offer\'s language, where its content is written', async () => {
    const { t, admin } = await offer();
    const { offerId, storeId } = await admin.mutation(api.offers.open, { name: ' Curso de huerta ', language: 'pt', currency: 'brl', subdomain: 'Huerta' });
    expect(await admin.query(api.offers.get, { id: offerId })).toMatchObject({ name: 'Curso de huerta', sourceLanguage: 'pt', postPurchase: { enabled: false }, tracking: { metaPixelIds: [] } });
    expect(await admin.query(api.stores.get, { id: storeId })).toMatchObject({
      offerId, name: 'Curso de huerta', language: 'pt', currency: 'BRL', status: 'draft', subdomain: 'huerta', prices: [], problems: ['Agregá el producto principal de la oferta.'],
    });
    expect((await admin.query(api.offers.list, {}))[0]).toMatchObject({ _id: offerId, name: 'Curso de huerta', sourceLanguage: 'pt', products: 0, stores: [{ _id: storeId, language: 'pt', currency: 'BRL', status: 'draft', subdomain: 'huerta', price: null }] });
    expect(await admin.query(api.offers.checklist, { id: offerId })).toMatchObject([{ storeId, source: true, pendingTexts: 0 }]);
    // That store is where the landing, the checkout texts and the quiz of the offer are written.
    await admin.mutation(api.landings.saveDraft, { storeId, template: 'classic', draft: content });
    expect((await admin.query(api.landings.getForStore, { storeId }))).toMatchObject({ offerId, template: 'classic', draft: { hero: { title: content.hero.title } } });
    expect((await admin.query(api.offers.get, { id: offerId })).purchaseDraft.faq.items).toEqual(content.faq.items);
    await admin.mutation(api.quizzes.save, { storeId, quiz: createQuizTemplate('Curso de huerta') });
    expect((await admin.query(api.landings.list, { storeId })).map(row => row.template).sort()).toEqual(['classic', 'quiz']);
    // Its language stays, and it sells once it has a product with a file and a price.
    await expect(admin.mutation(api.offers.update, { id: offerId, sourceLanguage: 'es' })).rejects.toThrow('El idioma original de la oferta no se cambia');
    const main = await admin.mutation(api.products.create, { offerId, ...product('Huerta en casa', 'huerta', 'main', ['pt']) });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: main, price: 9700 }] });
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'active' });
    await admin.mutation(api.landings.publish, { storeId });
    expect((await t.query(api.storefront.getHome, { subdomain: 'huerta' })).view).toMatchObject({ store: { language: 'pt', currency: 'BRL' }, content: { hero: { title: content.hero.title } }, offer: { main: { name: 'Huerta en casa', price: 9700 } } });

    // Without an address the store has none yet. Nothing is created when a value is refused.
    const bare = await admin.mutation(api.offers.open, { name: 'Sin dirección', language: 'en', currency: 'usd' });
    expect((await admin.query(api.stores.get, { id: bare.storeId })).subdomain).toBeUndefined();
    const count = (await rows(t, 'offers')).length;
    for (const [args, message] of [
      [{ name: ' ', language: 'es', currency: 'usd' }, 'Nombre: completá este campo.'],
      [{ name: 'Otra', language: 'es', currency: 'zzz' }, 'Moneda: elegí una de las monedas de la lista.'],
      [{ name: 'Otra', language: 'es', currency: 'jpy' }, 'Moneda: verificá su disponibilidad en Stripe'],
      [{ name: 'Otra', language: 'es', currency: 'usd', subdomain: 'peso-us' }, 'Subdominio: ya lo usa otra tienda.'],
    ]) await expect(admin.mutation(api.offers.open, args)).rejects.toThrow(message);
    await expect(admin.mutation(api.offers.open, { name: 'Otra', language: 'xx', currency: 'usd' })).rejects.toThrow();
    expect(await rows(t, 'offers')).toHaveLength(count);
    expect((await rows(t, 'stores')).filter(store => store.name === 'Otra')).toEqual([]);
  });

  it('lists every store of the offer with what it still needs: its own problems and the texts pending in its language', async () => {
    const { admin, offerId, storeId, ids } = await offer();
    const br = await admin.mutation(api.stores.create, { offerId, language: 'pt', currency: 'BRL', subdomain: 'peso-br', status: 'active', prices: [{ productId: ids.main, price: 9700 }] });
    // A draft store in a language no product has a file in, and without a price.
    const en = await admin.mutation(api.stores.create, { offerId, language: 'en', currency: 'usd' });
    const status = async language => (await admin.query(api.translations.status, { offerId })).languages.find(row => row.language === language);
    const checklist = () => admin.query(api.offers.checklist, { id: offerId });
    // Nothing is translated yet: every text the seller wrote in the landing, and the four products.
    const { texts: written, pending: all } = await status('pt');
    expect(written).toBeGreaterThan(10);
    expect(all).toBe(written + 4);
    expect((await status('en')).pending).toBe(all);
    expect(await checklist()).toEqual([
      { storeId, language: 'es', currency: 'USD', status: 'active', subdomain: 'peso-us', source: true, priced: true, published: true, problems: [], pendingTexts: 0 },
      { storeId: br, language: 'pt', currency: 'BRL', status: 'active', subdomain: 'peso-br', source: false, priced: true, published: true, problems: [], pendingTexts: all },
      { storeId: en, language: 'en', currency: 'USD', status: 'draft', subdomain: '', source: false, priced: false, published: true, pendingTexts: all,
        problems: ['Cargá el precio del producto principal en esta tienda.', '«Guía» no tiene archivo en Inglés.', '«Recetario» no tiene archivo en Inglés.'] },
    ]);
    // Each language counts its own: a text translated to Portuguese is still pending in English.
    const { texts } = await admin.query(api.translations.list, { offerId, language: 'pt' });
    await admin.mutation(api.translations.saveText, { offerId, language: 'pt', key: texts.find(row => row.source === content.hero.title).key, text: 'Aprenda a investir' });
    // A second Portuguese store shares the translation of the first one.
    await admin.mutation(api.stores.create, { offerId, language: 'pt', currency: 'usd', status: 'draft' });
    expect((await checklist()).map(row => [row.language, row.currency, row.pendingTexts, row.problems.length])).toEqual([
      ['es', 'USD', 0, 0], ['pt', 'BRL', all - 1, 0], ['en', 'USD', all, 3], ['pt', 'USD', all - 1, 1],
    ]);
  });

  it('only activates a store that has a price and a file in its language for what it sells', async () => {
    const { admin, offerId, ids } = await offer();
    const base = { offerId, language: 'en', currency: 'usd', status: 'active' };
    await expect(admin.mutation(api.stores.create, { ...base, prices: [] })).rejects.toThrow('Cargá el precio del producto principal');
    await expect(admin.mutation(api.stores.create, { ...base, prices: [{ productId: ids.main, price: 2700 }] })).rejects.toThrow('«Guía» no tiene archivo en Inglés');
    const draft = await admin.mutation(api.stores.create, { ...base, status: 'draft', prices: [{ productId: ids.main, price: 2700 }] });
    expect((await admin.query(api.stores.get, { id: draft })).problems).toEqual(['«Guía» no tiene archivo en Inglés.', '«Recetario» no tiene archivo en Inglés.']);
    await expect(admin.mutation(api.stores.setStatus, { id: draft, status: 'active' })).rejects.toThrow('no tiene archivo');
    // The same market cannot be opened twice.
    await expect(admin.mutation(api.stores.create, { ...base, status: 'draft' })).rejects.toThrow('ya tiene una tienda en ese idioma y esa moneda');
  });

  it('checks the price table against the offer and the store\'s currency', async () => {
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
    expect((await admin.query(api.offers.list, {})).find(row => row._id === offerId).stores).toMatchObject([{ _id: storeId, price: 3700, currency: 'USD', language: 'es' }]);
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
    await expect(admin.mutation(api.offers.remove, { id: offerId })).rejects.toThrow('Eliminá primero las tiendas');
  });

  it('answers paid-exists for a buyer of any store of the offer', async () => {
    const { t, admin, offerId, ids } = await offer();
    const mx = await admin.mutation(api.stores.create, { offerId, language: 'es', currency: 'MXN', subdomain: 'peso-mx', status: 'active', prices: [{ productId: ids.main, price: 49900 }] });
    await publish(admin, mx, 'peso-mx');
    const other = await openStore(admin, { name: 'Otra', subdomain: 'otra' });
    mockStripe(); mockResend();
    const session = await start(t, 'peso-mx');
    await pay(t, session.sessionId, 49900, 'mxn', 'Ana@Example.com');
    const check = body => t.fetch('/api/orders/paid-exists', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) }).then(response => response.json());
    expect(await check({ offerId, email: 'ana@example.com' })).toEqual({ exists: true });
    expect(await check({ offerId: other.offerId, email: 'ana@example.com' })).toEqual({ exists: false });
    expect(await check({ offerId, email: 'nadie@example.com' })).toEqual({ exists: false });
  });

  it('rejects anonymous visitors and other accounts on offers, products and stores', async () => {
    const { t, offerId, ids, storeId } = await offer();
    const stranger = await signedIn(t, 'stranger@example.com');
    for (const client of [t, stranger]) {
      for (const call of [
        () => client.query(api.offers.list, {}), () => client.query(api.offers.get, { id: offerId }),
        () => client.mutation(api.offers.create, { name: 'X', sourceLanguage: 'en' }), () => client.mutation(api.offers.update, { id: offerId, name: 'X' }),
        () => client.mutation(api.offers.open, { name: 'X', language: 'en', currency: 'usd' }), () => client.query(api.offers.checklist, { id: offerId }),
        () => client.mutation(api.offers.remove, { id: offerId }),
        () => client.query(api.products.list, { offerId }), () => client.query(api.products.get, { id: ids.main }),
        () => client.mutation(api.products.create, { offerId, ...product('X', 'x', 'bonus') }), () => client.mutation(api.products.remove, { id: ids.bonus }),
        () => client.mutation(api.products.reorder, { offerId, role: 'bonus', ids: [ids.bonus] }),
        () => client.query(api.stores.list, {}), () => client.query(api.stores.get, { id: storeId }), () => client.query(api.stores.sale, { id: storeId }),
        () => client.mutation(api.stores.create, { offerId, language: 'en', currency: 'usd' }), () => client.mutation(api.stores.setPrices, { id: storeId, prices: [] }),
        () => client.mutation(api.stores.setStatus, { id: storeId, status: 'draft' }), () => client.mutation(api.stores.remove, { id: storeId }),
      ]) await expect(call()).rejects.toThrow();
    }
  });
});
