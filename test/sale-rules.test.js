import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { createQuizTemplate } from '../shared/quiz.js';
import { backend, signedIn, mockStripe, mockResend, stripeEvent, sendWebhook, product, openStore, openCheckout, WEBHOOK_SECRET, ADMIN, rows } from './helpers';

const KEY = 'lookup-key-test-only';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const get = (t, id) => t.run(ctx => ctx.db.get(id));
const pdf = (language, slug) => ({ language, deliverables: [{ title: 'PDF', url: `https://files.example.com/${slug}.pdf` }] });

// An offer with one store, as openStore builds them, and the admin that owns it.
async function setup(options) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  return { t, admin, ...await openStore(admin, options) };
}

// An order of a store with the given status and buyer, as the checkout on its own and the webhook leave it.
const order = (t, { offerId, storeId, productId }, status, buyer) => t.run(ctx => ctx.db.insert('orders', {
  storeId, offerId, attemptId: crypto.randomUUID(), status, currency: 'USD', total: 1000,
  items: [{ productId, name: 'Libro principal', role: 'main', price: 1000 }],
  ...(buyer ? { buyer, buyerEmailKey: buyer.email.trim().toLowerCase() } : {}),
}));

describe('editing the products of an offer with an active store', () => {
  const refused = problem => `El mercado Oferta de prueba · EN está activo y quedaría sin poder vender: ${problem} Corregilo o pasalo a borrador antes de este cambio.`;
  const bonuses = [{ key: 'bonus', name: 'Recetario' }];
  const upsells = [{ key: 'extra', name: 'Plan de 30 días', price: 900 }, { key: 'unpriced', name: 'Lista de compras' }];

  it('refuses to remove the main product, and leaves it and its price in place', async () => {
    const { t, admin, storeId, ids, prices } = await setup();
    await expect(admin.mutation(api.products.remove, { id: ids.main })).rejects.toThrow(refused('Agregá el producto principal de la oferta.'));
    expect(await get(t, ids.main)).toMatchObject({ role: 'main', name: 'Ebook principal' });
    expect((await get(t, storeId)).prices).toEqual(prices);
  });

  it('refuses an e-book update that leaves the main product or a bonus without its file in the store language', async () => {
    const { t, admin, ids } = await setup({ bonuses });
    await expect(admin.mutation(api.products.update, { id: ids.main, ...product('Ebook principal', 'main', 'main', ['es']) })).rejects.toThrow(refused('«Ebook principal» no tiene archivo en Inglés.'));
    await expect(admin.mutation(api.products.update, { id: ids.bonus, ...product('Recetario', 'bonus', 'bonus', []) })).rejects.toThrow(refused('«Recetario» no tiene archivo en Inglés.'));
    expect((await get(t, ids.main)).files).toEqual([pdf('en', 'main')]);
    expect((await get(t, ids.bonus)).files).toEqual([pdf('en', 'bonus')]);
    // Adding a language, or changing the file of the store's own, is a normal edit.
    await admin.mutation(api.products.update, { id: ids.main, ...product('Ebook principal', 'main-v2', 'main', ['en', 'es']) });
    expect((await get(t, ids.main)).files).toEqual([pdf('en', 'main-v2'), pdf('es', 'main-v2')]);
  });

  it('checks an extra only when the store has a price for it', async () => {
    const { t, admin, ids } = await setup({ upsells });
    await expect(admin.mutation(api.products.update, { id: ids.extra, ...product('Plan de 30 días', 'extra', 'upsell', ['es']) })).rejects.toThrow(refused('«Plan de 30 días» no tiene archivo en Inglés.'));
    await admin.mutation(api.products.update, { id: ids.unpriced, ...product('Lista de compras', 'unpriced', 'upsell', ['es']) });
    expect((await get(t, ids.unpriced)).files).toEqual([pdf('es', 'unpriced')]);
    // An extra can always be removed: the store simply stops offering it.
    await admin.mutation(api.products.remove, { id: ids.extra });
    expect(await get(t, ids.extra)).toBeNull();
  });

  it('refuses a new bonus without a file in the store language, and creates nothing', async () => {
    const { t, admin, offerId } = await setup();
    await expect(admin.mutation(api.products.create, { offerId, ...product('Recetario', 'bonus', 'bonus', ['es']) })).rejects.toThrow(refused('«Recetario» no tiene archivo en Inglés.'));
    expect((await rows(t, 'products')).map(item => item.role)).toEqual(['main']);
    // With its file it is added, and so is an extra without one: no store prices it yet.
    await admin.mutation(api.products.create, { offerId, ...product('Recetario', 'bonus', 'bonus', ['en']) });
    await admin.mutation(api.products.create, { offerId, ...product('Plan de 30 días', 'extra', 'upsell', ['es']) });
    expect((await rows(t, 'products')).map(item => item.role)).toEqual(['main', 'bonus', 'upsell']);
  });

  it('names the active store that would break and ignores the drafts of the offer', async () => {
    const { admin, offerId, ids } = await setup({ translated: true, status: 'draft', languages: ['en', 'es'] });
    const spanish = await admin.mutation(api.stores.create, { offerId, language: 'es', status: 'active', prices: [{ productId: ids.main, price: 2500 }] });
    // Keep the active Spanish market ready to sell before testing file removal.
    await admin.mutation(api.products.create, { offerId, ...product('Recetario', 'bonus', 'bonus', ['es'], {
      texts: { es: { name: 'Recetario', description: 'Recetas paso a paso' } },
    }) });
    await expect(admin.mutation(api.products.update, { id: ids.main, ...product('Ebook principal', 'main', 'main', ['en']) }))
      .rejects.toThrow('El mercado Oferta de prueba · ES está activo y quedaría sin poder vender: «Ebook principal» no tiene archivo en Español. Corregilo o pasalo a borrador antes de este cambio.');
    await admin.mutation(api.stores.setStatus, { id: spanish, status: 'draft' });
    await admin.mutation(api.products.update, { id: ids.main, ...product('Ebook principal', 'main', 'main', ['en']) });
  });

  it('allows the same edits while the store is in draft, and after it is switched on without being ready', async () => {
    const { t, admin, offerId, storeId, ids } = await setup({ status: 'draft', bonuses });
    await admin.mutation(api.products.update, { id: ids.bonus, ...product('Recetario', 'bonus', 'bonus', ['es']) });
    await admin.mutation(api.products.create, { offerId, ...product('Lista de compras', 'lista', 'bonus', ['es']) });
    await admin.mutation(api.products.update, { id: ids.main, ...product('Ebook principal', 'main', 'main', ['es']) });
    expect((await admin.query(api.stores.get, { id: storeId })).problems).toEqual([
      '«Ebook principal» no tiene archivo en Inglés.', '«Recetario» no tiene archivo en Inglés.', '«Lista de compras» no tiene archivo en Inglés.',
    ]);
    // The switch is the seller's: on, the store still sells nothing until it lacks nothing, so
    // it stays free to edit.
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'active' });
    await admin.mutation(api.products.remove, { id: ids.main });
    expect(await get(t, ids.main)).toBeNull();
    expect(await get(t, storeId)).toMatchObject({ status: 'active', prices: [] });
    expect((await admin.query(api.stores.get, { id: storeId })).problems).toEqual([
      'Agregá el producto principal de la oferta.', '«Recetario» no tiene archivo en Inglés.', '«Lista de compras» no tiene archivo en Inglés.',
    ]);
  });

  it('turns the post-purchase offer off when its product is removed', async () => {
    const { t, admin, offerId, storeId, ids } = await setup({ post: { key: 'post', name: 'Curso avanzado', price: 4700, downsellPercent: 20 } });
    expect((await get(t, offerId)).postPurchase).toEqual({ enabled: true, downsellPercent: 20 });
    await admin.mutation(api.products.remove, { id: ids.post });
    expect((await get(t, offerId)).postPurchase).toEqual({ enabled: false, downsellPercent: 20 });
    expect(await get(t, storeId)).toMatchObject({ status: 'active', prices: [{ productId: ids.main, price: 2700 }] });
    expect((await admin.query(api.stores.sale, { id: storeId })).postPurchase).toMatchObject({ enabled: false, price: 0 });
  });
});

describe('the post-purchase offer and its product', () => {
  const post = { key: 'post', name: 'Curso avanzado', price: 4700, downsellPercent: 20 };

  it('turns the offer off when its product moves to another place, so one added later is not shown on its own', async () => {
    const { t, admin, offerId, storeId, ids } = await setup({ post });
    await admin.mutation(api.products.update, { id: ids.post, ...product('Curso avanzado', 'post', 'upsell', ['en']) });
    expect((await get(t, offerId)).postPurchase).toEqual({ enabled: false, downsellPercent: 20 });
    const next = await admin.mutation(api.products.create, { offerId, ...product('Mentoría', 'mentoring', 'post_purchase', ['en']) });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: ids.main, price: 2700 }, { productId: next, price: 9900 }] });
    expect((await admin.query(api.stores.sale, { id: storeId })).postPurchase).toMatchObject({ enabled: false });
  });

  it('is not turned on while an active store would sell its product without the file', async () => {
    // The e-book only has its Spanish file; the store sells in English.
    const { t, admin, offerId, storeId } = await setup({ post: { ...post, files: [pdf('es', 'post')], enabled: false } });
    const show = () => admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true } });
    await expect(show()).rejects.toThrow('«Curso avanzado» no tiene archivo en Inglés.');
    expect((await get(t, offerId)).postPurchase.enabled).toBe(false);
    // A draft sells nothing yet: the seller completes it before activating.
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'draft' });
    await show();
    expect((await get(t, offerId)).postPurchase.enabled).toBe(true);
  });
});

describe('activating a store with a post-purchase product', () => {
  // The post-purchase e-book only has its Spanish file; the store sells in English.
  const post = { key: 'post', name: 'Curso avanzado', price: 4700, files: [pdf('es', 'post')] };
  const MISSING = '«Curso avanzado» no tiene archivo en Inglés.';

  it('activates without the file while the offer does not show the post-purchase offer', async () => {
    const { admin, storeId } = await setup({ status: 'draft', post: { ...post, enabled: false } });
    expect((await admin.query(api.stores.get, { id: storeId })).problems).toEqual([]);
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'active' });
    expect((await admin.query(api.stores.get, { id: storeId })).status).toBe('active');
  });

  it('does not sell while the offer shows it and its file is missing, unless the store has no price for it', async () => {
    const { t, admin, storeId, ids } = await setup({ subdomain: 'post-en', post });
    await openCheckout(admin, storeId, 'post-en');
    const live = () => t.query(api.storefront.getCheckout, { subdomain: 'post-en' });
    expect((await admin.query(api.stores.get, { id: storeId }))).toMatchObject({ status: 'active', problems: [MISSING] });
    expect(await live()).toBeNull();
    // Without a price the store does not offer it, so there is nothing to deliver: it sells.
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: ids.main, price: 2700 }] });
    expect((await live()).offer.main.name).toBe('Ebook principal');
    // Selling, it does not take the price back while the file is missing.
    await expect(admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: ids.main, price: 2700 }, { productId: ids.post, price: 4700 }] })).rejects.toThrow(MISSING);
  });
});

describe('a store is born active', () => {
  it('sells on its own once it lacks nothing, and goes off the air in draft', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const { offerId, storeId } = await admin.mutation(api.offers.open, { name: 'Curso', language: 'en', subdomain: 'curso' });
    expect(await get(t, storeId)).toMatchObject({ status: 'active', prices: [] });
    const live = () => t.query(api.storefront.getCheckout, { subdomain: 'curso' });
    // Building the offer is free: nothing is selling yet, whatever order it is built in.
    await admin.mutation(api.products.create, { offerId, ...product('Recetario', 'bonus', 'bonus', ['en']) });
    const main = await admin.mutation(api.products.create, { offerId, ...product('Ebook', 'main', 'main', []) });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: main, price: 2700 }] });
    await openCheckout(admin, storeId, 'curso');
    // Priced and published, but the e-book has no file: nobody can buy what cannot be delivered.
    expect((await admin.query(api.stores.get, { id: storeId })).problems).toEqual(['«Ebook» no tiene archivo en Inglés.']);
    expect(await live()).toBeNull();
    await admin.mutation(api.products.update, { id: main, ...product('Ebook', 'main', 'main', ['en']) });
    expect((await live()).offer.main.name).toBe('Ebook');
    // Now it sells: the edit that would break it is refused.
    await expect(admin.mutation(api.products.update, { id: main, ...product('Ebook', 'main', 'main', []) })).rejects.toThrow('está activo y quedaría sin poder vender');
    // The seller's switch takes it off the air, and puts it back.
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'draft' });
    expect(await live()).toBeNull();
    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'active' });
    expect(await live()).not.toBeNull();
  });
});

describe('removing a store', () => {
  const USED = 'Este mercado ya tiene visitas, contactos o compras registradas: pasalo a borrador en lugar de eliminarlo.';
  const SOURCE = 'Este es el mercado original de la oferta: de él toman sus precios y su quiz los demás. Eliminá primero los otros mercados.';
  const remove = (admin, id) => admin.mutation(api.stores.remove, { id });
  // What a store received, each inserted as the public flows leave it.
  const records = {
    'an order': (t, store) => order(t, store, 'expired', { email: 'ana@example.com', name: 'Ana' }),
    'a quiz session': (t, { offerId, storeId }) => t.run(async ctx => {
      const landingId = await ctx.db.insert('landings', { offerId, language: 'en', kind: 'quiz' });
      const publicationId = await ctx.db.insert('quizPublications', { offerId, landingId, content: {} });
      return ctx.db.insert('quizSessions', {
        storeId, landingId, publicationId, tokenHash: 'hash', revision: 1, lastCommand: 'c', currentStep: null,
        history: [], answers: {}, calculations: {}, updatedAt: Date.now(),
      });
    }),
    'a contact request': (t, { storeId }) => t.run(ctx => ctx.db.insert('contactRequests', { storeId, email: 'ana@example.com', message: 'Hola', status: 'open' })),
    'a page view': (t, { storeId }) => t.run(ctx => ctx.db.insert('pageViews', { storeId, page: 'landing', day: '2026-01-01', eventId: 'evt_1' })),
  };

  it.each(Object.keys(records))('refuses while the store has %s, and removes it once it has none', async kind => {
    const { t, admin, offerId, storeId, ids } = await setup({ subdomain: 'usada' });
    await openCheckout(admin, storeId, 'usada');
    const recordId = await records[kind](t, { offerId, storeId, productId: ids.main });
    await expect(remove(admin, storeId)).rejects.toThrow(USED);
    expect(await get(t, storeId)).not.toBeNull();
    await t.run(ctx => ctx.db.delete(recordId));
    expect(await remove(admin, storeId)).toBeNull();
    expect(await get(t, storeId)).toBeNull();
  });

  it('removes an empty store with its quiz, its custom landing, its ad totals and checkout presence, and nothing of its siblings', async () => {
    const { t, admin, offerId, storeId, ids } = await setup({ subdomain: 'principal' });
    await openCheckout(admin, storeId, 'principal');
    const second = await admin.mutation(api.stores.create, { offerId, language: 'es', status: 'active', subdomain: 'segunda', prices: [{ productId: ids.main, price: 2500 }] });
    // Each market has its own quiz and custom landing: both live, the HTML with a newer draft.
    for (const id of [storeId, second]) {
      await admin.mutation(api.quizzes.save, { storeId: id, quiz: createQuizTemplate('Ebook principal') });
      await admin.mutation(api.quizzes.publish, { storeId: id });
      await admin.mutation(api.custom_landings.save, { storeId: id, html: '<a href="/checkout">{{price}}</a>' });
      await admin.mutation(api.custom_landings.publish, { storeId: id });
      await admin.mutation(api.custom_landings.save, { storeId: id, html: '<a href="/checkout">Comprar por {{price}}</a>' });
    }
    expect(await rows(t, 'landings')).toHaveLength(4);
    await t.run(async ctx => {
      for (const id of [storeId, second]) {
        await ctx.db.insert('adTotals', { storeId: id, campaign: 'verano', clicks: 3, updatedAt: Date.now() });
        await ctx.db.insert('checkoutPresence', { storeId: id, sessionId: 'sesion', seenAt: Date.now() });
      }
    });
    expect(await remove(admin, second)).toBeNull();
    expect((await rows(t, 'stores')).map(store => store._id)).toEqual([storeId]);
    expect((await rows(t, 'adTotals')).map(row => row.storeId)).toEqual([storeId]);
    expect((await rows(t, 'checkoutPresence')).map(row => row.storeId)).toEqual([storeId]);
    // Its quiz and its custom landing go with it, publications and HTML included; its sibling keeps its own.
    const kept = await rows(t, 'landings');
    expect(kept.map(row => [row.language, row.kind])).toEqual([['en', 'quiz'], ['en', 'custom']]);
    expect((await rows(t, 'quizPublications')).map(row => row.landingId)).toEqual([kept[0]._id]);
    expect((await rows(t, 'customLandingHtml')).map(row => row.landingId)).toEqual([kept[1]._id, kept[1]._id]);
    // The products are the offer's: they stay for the stores that remain.
    expect(await rows(t, 'products')).toHaveLength(1);
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'principal' })).offer.main).toMatchObject({ price: 2700 });
    // A store that is already gone is not an error.
    expect(await remove(admin, second)).toBeNull();
  });

  it('keeps the store in the offer\'s own language while other markets remain', async () => {
    const { t, admin, offerId, storeId } = await setup();
    const spanish = await admin.mutation(api.stores.create, { offerId, language: 'es' });
    await expect(remove(admin, storeId)).rejects.toThrow(SOURCE);
    expect(await get(t, storeId)).not.toBeNull();
    // A store in another language is never held back, and then the only store of the offer goes too.
    await remove(admin, spanish);
    await remove(admin, storeId);
    expect(await rows(t, 'stores')).toEqual([]);
    expect(await get(t, offerId)).not.toBeNull();
  });
});

describe('removing an offer', () => {
  // Rows of an offer that no cheap public path creates: its translations, and the quiz and custom
  // HTML of a market that has no store (removing a store only takes those of its own language).
  const extras = (t, offerId) => t.run(async ctx => {
    const landingId = await ctx.db.insert('landings', { offerId, language: 'pt', kind: 'quiz' });
    await ctx.db.insert('translations', { offerId, language: 'es', texts: [{ key: 'k', text: 'Hola' }], media: [] });
    await ctx.db.insert('translations', { offerId, language: 'pt', texts: [], media: [] });
    await ctx.db.insert('quizPublications', { offerId, landingId, content: {} });
    await ctx.db.insert('customLandingHtml', { offerId, landingId, html: '<h1>Hola</h1>' });
  });
  const OWNED = ['products', 'landings', 'translations', 'quizPublications', 'customLandingHtml'];
  const count = async (t, offerId) => Object.fromEntries(await Promise.all(OWNED.map(async table => [table, (await rows(t, table)).filter(row => row.offerId === offerId).length])));

  it('refuses while the offer has a store, even a draft one', async () => {
    const { t, admin, offerId, storeId } = await setup({ status: 'draft' });
    await expect(admin.mutation(api.offers.remove, { id: offerId })).rejects.toThrow('Eliminá primero los mercados de esta oferta.');
    expect(await get(t, offerId)).not.toBeNull();
    expect(await get(t, storeId)).not.toBeNull();
    expect(await rows(t, 'products')).toHaveLength(1);
  });

  it('deletes the offer with its products, landings, quiz, custom HTML and translations, and nothing of another offer', async () => {
    const { t, admin, offerId, storeId } = await setup({ subdomain: 'borrar', bonuses: [{ key: 'bonus', name: 'Recetario' }], post: { key: 'post', name: 'Curso avanzado', price: 4700 } });
    await openCheckout(admin, storeId, 'borrar');
    await extras(t, offerId);
    const other = await openStore(admin, { name: 'Otra', subdomain: 'otra' });
    await openCheckout(admin, other.storeId, 'otra');
    await extras(t, other.offerId);
    expect(await count(t, offerId)).toEqual({ products: 3, landings: 1, translations: 2, quizPublications: 1, customLandingHtml: 1 });

    await admin.mutation(api.stores.remove, { id: storeId });
    expect(await admin.mutation(api.offers.remove, { id: offerId })).toBeNull();
    expect(await get(t, offerId)).toBeNull();
    expect(await count(t, offerId)).toEqual({ products: 0, landings: 0, translations: 0, quizPublications: 0, customLandingHtml: 0 });
    expect(await count(t, other.offerId)).toEqual({ products: 1, landings: 1, translations: 2, quizPublications: 1, customLandingHtml: 1 });
    expect((await admin.query(api.offers.list, {})).map(row => row._id)).toEqual([other.offerId]);
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'otra' })).offer.main).toMatchObject({ name: 'Ebook principal' });
    // An offer that is already gone is not an error.
    expect(await admin.mutation(api.offers.remove, { id: offerId })).toBeNull();
  });
});

describe('POST /api/orders/paid-exists with a product', () => {
  const start = (t, subdomain, upsellProductIds = []) => t.action(api.checkout.start, { subdomain, upsellProductIds, attemptId: crypto.randomUUID(), via: 'path' });
  const pay = (t, sessionId, amount, email) => sendWebhook(t, stripeEvent('checkout.session.completed', {
    id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: amount, currency: 'usd', customer_details: { email, name: 'Compradora' },
  }));
  const check = (t, body, key = KEY) => t.fetch('/api/orders/paid-exists', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body),
  });
  const exists = async (t, body) => (await (await check(t, body)).json()).exists;

  // Ana bought the main product with one of the two extras; the post-purchase offer is still open.
  async function sold() {
    const store = await setup({
      subdomain: 'curso', bonuses: [{ key: 'bonus', name: 'Recetario' }],
      upsells: [{ key: 'extra', name: 'Plan de 30 días', price: 900 }, { key: 'other', name: 'Lista de compras', price: 500 }],
      post: { key: 'app', name: 'App de seguimiento', price: 4700, type: 'app', appUrl: 'https://app.example.com/', files: undefined },
    });
    await openCheckout(store.admin, store.storeId, 'curso');
    mockStripe(); mockResend();
    const { sessionId } = await start(store.t, 'curso', [store.ids.extra]);
    await pay(store.t, sessionId, 3600, 'Ana@Example.com');
    return { ...store, sessionId };
  }

  it('is true only for a product that was in a paid order of that buyer', async () => {
    const { t, offerId, ids } = await sold();
    const ana = { offerId, email: ' ana@example.com ' };
    expect(await (await check(t, { ...ana, productId: ids.main })).json()).toEqual({ exists: true });
    expect(await exists(t, ana)).toBe(true);
    expect(await exists(t, { ...ana, productId: ids.extra })).toBe(true);
    // A bonus comes with the main product, so it is in the order too.
    expect(await exists(t, { ...ana, productId: ids.bonus })).toBe(true);
    expect(await exists(t, { ...ana, productId: ids.other })).toBe(false);
    expect(await exists(t, { ...ana, productId: ids.app })).toBe(false);
    expect(await exists(t, { offerId, email: 'otra@example.com', productId: ids.main })).toBe(false);
  });

  it('counts the product of a post-purchase order once that order is paid, and keeps access when refunded', async () => {
    const { t, offerId, ids, sessionId } = await sold();
    const app = { offerId, email: 'ana@example.com', productId: ids.app };
    const post = await t.action(api.checkout.startPostPurchase, { parentSessionId: sessionId, attemptId: crypto.randomUUID(), via: 'path' });
    // Opening its checkout is not buying it.
    expect(await exists(t, app)).toBe(false);
    await pay(t, post.sessionId, 4700, 'ana@example.com');
    expect(await exists(t, app)).toBe(true);
    await sendWebhook(t, stripeEvent('charge.refunded', { payment_intent: `pi_${post.sessionId}`, refunded: true }));
    expect(await exists(t, app)).toBe(true);
    // The first order is still paid.
    expect(await exists(t, { ...app, productId: ids.main })).toBe(true);
  });

  it('is false for another offer, for a product of another offer and for an id that is not a product', async () => {
    const { t, admin, offerId, storeId, ids } = await sold();
    const other = await openStore(admin, { name: 'Otra', subdomain: 'otra' });
    const email = 'ana@example.com';
    expect(await exists(t, { offerId: other.offerId, email })).toBe(false);
    expect(await exists(t, { offerId: other.offerId, email, productId: ids.main })).toBe(false);
    expect(await exists(t, { offerId, email, productId: other.ids.main })).toBe(false);
    expect(await exists(t, { offerId, email, productId: 'no-es-un-id' })).toBe(false);
    expect(await exists(t, { offerId, email, productId: storeId })).toBe(false);
    expect(await exists(t, { offerId, email, productId: '' })).toBe(false);
  });

  it('needs the shared key and a text product id', async () => {
    const { t, offerId, ids } = await sold();
    const body = { offerId, email: 'ana@example.com', productId: ids.main };
    expect((await check(t, body, null)).status).toBe(401);
    expect((await check(t, body, 'otra-clave')).status).toBe(401);
    expect(await (await check(t, body, 'otra-clave')).json()).toEqual({ error: 'unauthorized' });
    expect((await check(t, { ...body, productId: 42 })).status).toBe(400);
    expect((await check(t, { ...body, productId: null })).status).toBe(400);
    vi.stubEnv('ORDER_LOOKUP_API_KEY', '');
    expect((await check(t, body)).status).toBe(503);
  });
});

describe('recovery emails and the other stores of the offer', () => {
  const MINUTE = 60_000;
  const ana = { email: 'ana@example.com', name: 'Ana' };
  let t, admin, a, b, other, resend, sessions;
  beforeEach(async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    t = backend();
    admin = await signedIn(t, ADMIN);
    // Stores A and B sell the same offer in two markets; `other` is a different offer.
    const first = await openStore(admin, { translated: true, name: 'Curso', subdomain: 'curso-a', languages: ['en', 'es'], main: { key: 'main', name: 'Libro principal', price: 1000 } });
    await openCheckout(admin, first.storeId, 'curso-a');
    a = { offerId: first.offerId, storeId: first.storeId, productId: first.ids.main };
    b = { ...a, storeId: await admin.mutation(api.stores.create, { offerId: a.offerId, language: 'es', status: 'active', subdomain: 'curso-b', prices: [{ productId: a.productId, price: 900 }] }) };
    const second = await openStore(admin, { name: 'Otra', subdomain: 'otra', main: { key: 'main', name: 'Otro libro', price: 1000 } });
    await openCheckout(admin, second.storeId, 'otra');
    other = { offerId: second.offerId, storeId: second.storeId, productId: second.ids.main };
    vi.useFakeTimers();
    resend = mockResend();
    sessions = 0;
  });
  // An open checkout of store A that Stripe then reports as ended.
  async function abandon(buyer = ana, type = 'checkout.session.expired', store = a) {
    const orderId = await order(t, store, 'pending', buyer);
    const id = `cs_test_rules${++sessions}`;
    await t.run(ctx => ctx.db.insert('transactions', { orderId, status: 'pending', amount: 1000, currency: 'USD', stripeCheckoutSessionId: id, deliveries: [] }));
    expect((await sendWebhook(t, stripeEvent(type, { id, payment_status: 'unpaid' }))).status).toBe(200);
    return orderId;
  }
  // Lets time pass, then runs whatever became due.
  async function pass(ms) {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 4; i++) { await t.finishInProgressScheduledFunctions(); vi.advanceTimersByTime(1); }
  }
  const planned = () => t.run(async ctx => (await ctx.db.system.query('_scheduled_functions').collect()).filter(job => job.name.includes('sendAutomatic')));
  const automation = () => admin.query(api.recovery.automation, { storeId: a.storeId });
  const send = orderId => t.mutation(internal.recovery.sendAutomatic, { orderId, step: 1 });

  it('does not start for a checkout left in one store by someone who paid in a sibling store', async () => {
    await order(t, b, 'paid', { email: ' ANA@example.com', name: 'Ana' });
    for (const type of ['checkout.session.expired', 'checkout.session.async_payment_failed']) {
      const orderId = await abandon(ana, type);
      expect((await get(t, orderId)).recoveryStartedAt).toBeUndefined();
    }
    expect(await planned()).toHaveLength(0);
    await pass(25 * 60 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    // Nor are they counted among the people who never got their emails.
    expect(await automation()).toMatchObject({ rows: [], untracked: 0 });
  });

  it('starts one sequence for a person who leaves the checkout of two stores of the offer', async () => {
    const first = await abandon();
    const second = await abandon(ana, 'checkout.session.expired', b);
    expect((await get(t, first)).recoveryStartedAt).toBeGreaterThan(0);
    expect((await get(t, second)).recoveryStartedAt).toBeUndefined();
    expect(await planned()).toHaveLength(5);
    // Another offer is another thing to buy: it has its own.
    await abandon(ana, 'checkout.session.expired', other);
    expect(await planned()).toHaveLength(10);
  });

  it('also counts a sibling order that is held for review or refunded as having bought', async () => {
    await order(t, b, 'needs_review', ana);
    await order(t, b, 'refunded', { email: 'eva@example.com', name: 'Eva' });
    await abandon(ana);
    await abandon({ email: 'eva@example.com', name: 'Eva' });
    expect(await planned()).toHaveLength(0);
  });

  it('starts when the paid order of that email is in another offer', async () => {
    await order(t, other, 'paid', ana);
    const orderId = await abandon();
    expect((await get(t, orderId)).recoveryStartedAt).toBeGreaterThan(0);
    expect(await planned()).toHaveLength(5);
    await pass(41 * MINUTE);
    expect(resend.emails.map(email => email.body.to)).toEqual([['ana@example.com']]);
    expect(resend.emails[0].body.html).toContain('https://shop.example.com/l/curso-a/checkout');
    expect((await automation()).rows).toMatchObject([{ email: 'ana@example.com', bought: false, emails: [{ status: 'sent' }, { status: null }, { status: null }, { status: null }, { status: null }] }]);
  });

  it('skips the emails already planned once the person pays in a sibling store', async () => {
    await abandon();
    expect(await planned()).toHaveLength(5);
    await order(t, b, 'paid', ana);
    await pass(25 * 60 * MINUTE);
    expect(resend.emails).toHaveLength(0);
    expect((await automation()).rows).toMatchObject([{ bought: true, emails: [{ status: 'skipped', error: 'status_changed' }, { status: 'skipped', error: 'status_changed' }, { status: 'skipped', error: 'status_changed' }, { status: null }, { status: null }] }]);
  });

  it('skips an email on its way when the person pays in a sibling store, not when they pay in another offer', async () => {
    const eva = { email: 'eva@example.com', name: 'Eva' };
    const [anaRecovery, evaRecovery] = [await send(await order(t, a, 'expired', ana)), await send(await order(t, a, 'expired', eva))];
    expect((await get(t, anaRecovery)).delivery.status).toBe('pending');
    await order(t, b, 'paid', ana);
    await order(t, other, 'paid', eva);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(resend.emails.map(email => email.body.to)).toEqual([['eva@example.com']]);
    expect((await get(t, anaRecovery)).delivery).toMatchObject({ status: 'skipped', error: 'status_changed' });
    expect((await get(t, evaRecovery)).delivery).toMatchObject({ status: 'sent' });
  });
});

describe('the price table and the most Stripe charges', () => {
  const upsells = [{ key: 'extra', name: 'Plan de 30 días', price: 900 }];
  const bonuses = [{ key: 'bonus', name: 'Recetario' }];
  const post = { key: 'post', name: 'Curso avanzado', price: 4700 };
  const over = currency => `El total con extras o la oferta post-compra supera el máximo de cobro en ${currency}.`;
  const USD_MAX = 99_999_999;

  it('rejects a payment over the maximum: the main product with its extras, or the post-purchase offer', async () => {
    const { t, admin, storeId, ids, prices } = await setup({ upsells, post });
    const set = table => admin.mutation(api.stores.setPrices, { id: storeId, prices: table });
    await expect(set([{ productId: ids.main, price: USD_MAX + 1 }])).rejects.toThrow(over('USD'));
    await expect(set([{ productId: ids.main, price: USD_MAX - 899 }, { productId: ids.extra, price: 900 }])).rejects.toThrow(over('USD'));
    await expect(set([{ productId: ids.main, price: 2700 }, { productId: ids.post, price: USD_MAX + 1 }])).rejects.toThrow(over('USD'));
    expect((await get(t, storeId)).prices).toEqual(prices);
    // Each payment is checked on its own: both may reach the maximum.
    const most = [{ productId: ids.main, price: USD_MAX - 900 }, { productId: ids.extra, price: 900 }, { productId: ids.post, price: USD_MAX }];
    await set(most);
    expect((await get(t, storeId)).prices).toEqual(most);
  });

  it('applies the same maximum to the reference price and to the value of a bonus', async () => {
    const { t, admin, storeId, ids } = await setup({ bonuses });
    const set = table => admin.mutation(api.stores.setPrices, { id: storeId, prices: table });
    // These are not charged, so the error names the product instead of the payment.
    await expect(set([{ productId: ids.main, price: 2700, reference: USD_MAX + 1 }])).rejects.toThrow('«Ebook principal»: el valor de referencia supera el máximo de cobro en USD.');
    await expect(set([{ productId: ids.main, price: 2700 }, { productId: ids.bonus, reference: USD_MAX + 1 }])).rejects.toThrow('«Recetario»: el valor de referencia supera el máximo de cobro en USD.');
    const most = [{ productId: ids.main, price: 2700, reference: USD_MAX }, { productId: ids.bonus, reference: USD_MAX }];
    await set(most);
    expect((await get(t, storeId)).prices).toEqual(most);
  });

  it('holds a store to the maximum also when it is opened', async () => {
    const { t, admin, offerId, ids } = await setup();
    const open = price => admin.mutation(api.stores.create, { offerId, language: 'es', prices: [{ productId: ids.main, price }] });
    await expect(open(USD_MAX + 1)).rejects.toThrow(over('USD'));
    await open(USD_MAX);
    expect(await rows(t, 'stores')).toHaveLength(2);
  });
});

describe('the history of what a store charges', () => {
  const upsells = [{ key: 'extra', name: 'Plan de 30 días', price: 900 }];
  const post = { key: 'post', name: 'Curso avanzado', price: 4700 };
  const changes = async t => (await rows(t, 'priceChanges')).map(({ _id, _creationTime, ...change }) => change);

  it('keeps each price that changes, with the one before and the one after', async () => {
    const { t, admin, storeId, ids } = await setup({ upsells, post });
    const set = table => admin.mutation(api.stores.setPrices, { id: storeId, prices: table });
    // Opening the store is not a change.
    expect(await changes(t)).toEqual([]);
    // The extra keeps its price; the post-purchase product is no longer sold here.
    await set([{ productId: ids.main, price: 1900 }, { productId: ids.extra, price: 900 }]);
    const first = [{ storeId, productId: ids.main, oldPrice: 2700, newPrice: 1900 }, { storeId, productId: ids.post, oldPrice: 4700 }];
    expect(await changes(t)).toEqual(first);
    // Sold again: there was no price before.
    await set([{ productId: ids.main, price: 1900 }, { productId: ids.extra, price: 900 }, { productId: ids.post, price: 3700 }]);
    expect(await changes(t)).toEqual([...first, { storeId, productId: ids.post, newPrice: 3700 }]);
    expect((await rows(t, 'priceChanges')).every(row => row._creationTime > 0)).toBe(true);
  });

  it('does not count the struck-through price, a save without changes or a rejected one', async () => {
    const { t, admin, storeId, ids } = await setup();
    const set = table => admin.mutation(api.stores.setPrices, { id: storeId, prices: table });
    await set([{ productId: ids.main, price: 2700, reference: 4900 }]);
    await set([{ productId: ids.main, price: 2700, reference: 5900 }]);
    await set([{ productId: ids.main, price: 2700 }]);
    await expect(set([{ productId: ids.main, price: 1900, reference: 1900 }])).rejects.toThrow('El precio de referencia debe ser mayor al precio de venta.');
    expect(await changes(t)).toEqual([]);
  });

  it('goes with the store when it is deleted', async () => {
    const { t, admin, storeId, ids } = await setup();
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [{ productId: ids.main, price: 1900 }] });
    expect(await changes(t)).toHaveLength(1);
    await admin.mutation(api.stores.remove, { id: storeId });
    expect(await changes(t)).toEqual([]);
  });
});
