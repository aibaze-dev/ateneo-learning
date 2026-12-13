import { STORE_LANGUAGES } from '../shared/languages.js';
import { CHECKOUT_DEFAULTS, checkoutConfig, checkoutOptions } from '../shared/checkout-copy.js';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { backend, signedIn, mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, content, product, openStore, openCheckout, WEBHOOK_SECRET } from './helpers';

const ADMIN = 'owner@example.com';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ` ${ADMIN.toUpperCase()} , second@example.com`);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// An active campaign selling through its published checkout: main ebook $27, one bonus, two
// extras and a post-purchase offer.
// A store never changes its market: `language` opens it in another one, and `languages` are
// the ones its products have files in.
async function campaign({ language = 'en', languages = [language] } = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids, prices } = await openStore(admin, { translated: true,
    name: 'Campaña inversión', language, languages, status: 'active', pixels: ['1234567890'],
    main: { key: 'main', name: 'Ebook principal', price: 2700 },
    bonuses: [{ key: 'bonus', name: 'Plantillas' }],
    upsells: [{ key: 'upsellA', name: 'Audiolibro', price: 900 }, { key: 'upsellB', name: 'Checklist', price: 500 }],
    post: { key: 'post', name: 'Curso avanzado', price: 4700 },
  });
  // A product of another offer: this store never sells it.
  const otherOfferId = await admin.mutation(api.offers.create, { name: 'Otra oferta', sourceLanguage: language });
  ids.other = await admin.mutation(api.products.create, { offerId: otherOfferId, ...product('Producto ajeno', 'other', 'main', [language]) });
  await admin.mutation(api.offer_checkout.saveDraft, { offerId, content });
  await admin.mutation(api.offer_checkout.publish, { offerId });
  await openCheckout(admin, storeId, 'inversion');
  return { t, admin, ids, offerId, storeId, prices };
}

// The store's price table with one entry changed (stores.setPrices takes the whole table).
const repriced = (prices, productId, change) => prices.some(entry => entry.productId === productId)
  ? prices.map(entry => entry.productId === productId ? { ...entry, ...change } : entry)
  : [...prices, { productId, ...change }];

const attempt = () => crypto.randomUUID();
const start = (t, upsellProductIds = [], attemptId = attempt()) =>
  t.action(api.checkout.start, { subdomain: 'inversion', upsellProductIds, attemptId, via: 'path' });
const paidSession = (sessionId, amount, extra = {}) => stripeEvent('checkout.session.completed', {
  id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: amount, currency: 'usd',
  customer_details: { email: 'buyer@example.com', name: 'Compradora' }, ...extra,
});
const rows = (t, table) => t.run(ctx => ctx.db.query(table).collect());

describe('panel access', () => {
  it('rejects anonymous visitors and accounts outside ADMIN_EMAILS on every panel function', async () => {
    const { t, admin, ids, offerId, storeId, prices } = await campaign();
    const stranger = await signedIn(t, 'stranger@example.com');
    const calls = client => [
      () => client.query(api.products.list, { offerId }),
      () => client.query(api.products.get, { id: ids.main }),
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
    for (const call of calls(admin).filter((_, index) => [0, 1, 4, 5, 8, 9, 12, 14].includes(index))) await expect(call()).resolves.toBeDefined();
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

describe('checkout configuration publication', () => {
  it('persists all checkout options and publishes only on request', async () => {
    const { t, admin, offerId } = await campaign();
    const publicView = () => t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    const legacy = await publicView();
    expect(checkoutConfig(legacy)).toMatchObject({ secure: 'Secure checkout', showActivity: true, showUrgencyBar: false });
    const draft = normalizeCheckout(content);
    draft.checkout = checkoutOptions({ ...CHECKOUT_DEFAULTS, showActivity: false, showExit: false, notifications: true, showUrgencyBar: true, showSpots: true, urgencyMinutes: 15, spotsLeft: 12, spotsMin: 4, spotsDecrease: false, urgencyColor: '#1f6feb' });
    const save = value => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: value });
    await save(draft);
    expect((await admin.query(api.offers.get, { id: offerId })).purchaseDraft.checkout).toEqual(draft.checkout);
    const editor = await admin.query(api.offer_checkout.get, { offerId });
    expect(editor.draft.checkout).toEqual(draft.checkout);
    expect(editor.published.checkout).toEqual({});
    expect(checkoutConfig(await publicView())).toEqual(checkoutConfig(legacy));
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const published = await publicView();
    // The options are the seller's; the texts are always the ones of the store's language.
    expect(checkoutConfig(published)).toEqual({ ...CHECKOUT_DEFAULTS, ...draft.checkout });
    expect(published.offer).toEqual(legacy.offer);
    expect(await t.run(ctx => ctx.db.query('orders').collect())).toHaveLength(0);
    // Neither an invalid option nor a text or a language of its own is saved.
    for (const checkout of [{ showActivity: 'false' }, { urgencyMinutes: 0 }, { urgencyMinutes: 121 }, { spotsLeft: 2.5 }, { showSpots: 'yes' }, { urgencyColor: 'red' }, { urgencyColor: '#12345' }, { spotsMin: -1 }, { secure: 'Compra protegida' }, { pay: 'Comprar por {importe}' }, { paymentLocale: 'en' }]) {
      await expect(save({ ...draft, checkout })).rejects.toThrow();
    }
    await expect(t.mutation(api.offer_checkout.saveDraft, { offerId, content: draft })).rejects.toThrow();
    expect(checkoutConfig(await publicView())).toEqual({ ...CHECKOUT_DEFAULTS, ...draft.checkout });
  });
});

describe('public store', () => {
  it('serves only the published checkout of active stores and never the deliverables', async () => {
    const { t, admin, offerId, storeId } = await campaign();
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.home).toBe('checkout');
    expect(view.offer.main).toMatchObject({ name: 'Ebook principal', price: 2700 });
    expect(view.offer.bonuses.map(item => item.name)).toEqual(['Plantillas']);
    expect(view.offer.upsells.map(item => item.price)).toEqual([900, 500]);
    expect(JSON.stringify(view)).not.toContain('files.example.com');
    expect(JSON.stringify(view)).not.toContain('deliverables');

    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, guarantee: { enabled: true, text: 'Borrador nuevo' } } });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).content.guarantee.text).toBe('7 días.');
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft.guarantee.text).toBe('Borrador nuevo');

    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'draft' });
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).toBeNull();
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'no-existe' })).toBeNull();
  });

  it('opens every store in the base currency, and takes none from the caller', async () => {
    const { admin, offerId, storeId, prices } = await campaign();
    const store = { offerId, language: 'es', status: 'active', prices };
    await expect(admin.mutation(api.stores.create, { ...store, currency: 'ARS' })).rejects.toThrow();
    const id = await admin.mutation(api.stores.create, store);
    // A store keeps no currency of its own: what it sells is in the base one.
    expect(await admin.query(api.stores.get, { id })).not.toHaveProperty('currency');
    expect((await admin.query(api.stores.sale, { id: storeId })).currency).toBe('USD');
  });
  it('does not serve a store that shows nothing yet and keeps subdomains unique', async () => {
    const { t, admin } = await campaign();
    const { storeId: second } = await openStore(admin, { name: 'Segunda oferta' });
    await expect(admin.mutation(api.stores.setSubdomain, { id: second, subdomain: 'inversion' })).rejects.toThrow();
    await expect(admin.mutation(api.stores.setSubdomain, { id: second, subdomain: 'www' })).rejects.toThrow();
    await admin.mutation(api.stores.setSubdomain, { id: second, subdomain: 'segunda' });
    // Neither a quiz, nor a custom landing, nor its checkout on its own.
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'segunda' })).toBeNull();
    await openCheckout(admin, second);
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'segunda' })).home).toBe('checkout');
  });
});

describe('checkout', () => {
  it('charges the amounts stored in the store for the selected extras', async () => {
    const { t, ids } = await campaign();
    const stripe = mockStripe();
    expect(await start(t, [ids.upsellB])).toMatchObject({ clientSecret: 'secret_1', sessionId: 'cs_test_1' });
    const [order] = await rows(t, 'orders');
    expect(order).toMatchObject({ status: 'pending', currency: 'USD', total: 3200 });
    expect(order.items.map(item => [item.role, item.name, item.price])).toEqual([
      ['main', 'Ebook principal', 2700], ['bonus', 'Plantillas', 0], ['upsell', 'Checklist', 500],
    ]);
    const { body, headers } = stripe.requests[0];
    expect(body).toMatchObject({
      mode: 'payment', ui_mode: 'embedded_page', client_reference_id: order._id,
      'line_items[0][price_data][unit_amount]': '2700', 'line_items[0][price_data][currency]': 'usd',
      'line_items[1][price_data][unit_amount]': '500',
      return_url: 'https://auth-test.convex.site/l/inversion/gracias?session_id={CHECKOUT_SESSION_ID}',
    });
    expect(body['line_items[2][quantity]']).toBeUndefined();
    expect(headers['Idempotency-Key']).toBe(`order-${order._id}`);
    const [transaction] = await rows(t, 'transactions');
    expect(transaction).toMatchObject({ status: 'pending', amount: 3200, stripeCheckoutSessionId: 'cs_test_1' });
    expect(transaction.deliveries.map(link => link.url)).toEqual([
      'https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf', 'https://files.example.com/upsellB.pdf',
    ]);
  });

  it('opens an Elements session in English with the same server prices and retry protection', async () => {
    const { t, ids } = await campaign();
    const stripe = mockStripe();
    const args = { subdomain: 'inversion', upsellProductIds: [ids.upsellA], attemptId: attempt(), via: 'path', elements: true };
    const first = await t.action(api.checkout.start, args);
    expect(await t.action(api.checkout.start, args)).toEqual(first);
    expect(await rows(t, 'orders')).toHaveLength(1);
    expect(stripe.requests[0].body).toMatchObject({ ui_mode: 'elements', locale: 'en', 'name_collection[individual][enabled]': 'true', 'line_items[1][price_data][unit_amount]': '900' });
    expect(stripe.requests[0].headers['Idempotency-Key']).toBe(stripe.requests[1].headers['Idempotency-Key']);
  });

  it('sells a Lithuanian store to a buyer in euros: Stripe in Lithuanian, the price converted, order in the store language', async () => {
    const { t } = await campaign({ language: 'lt' });
    await t.run(ctx => ctx.db.insert('fxRates', { base: 'USD', date: '2026-12-13', rates: { EUR: 0.92472 }, chargeable: ['USD', 'EUR'], fetchedAt: Date.now() }));
    const stripe = mockStripe();
    await t.action(api.checkout.start, { subdomain: 'inversion', upsellProductIds: [], attemptId: attempt(), via: 'path', elements: true, currency: 'EUR' });
    // 27 dollars at the day's rate, rounded down to whole euros.
    expect(stripe.requests[0].body).toMatchObject({ locale: 'lt', 'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': '2400' });
    const [order] = await rows(t, 'orders');
    expect(order).toMatchObject({ storeLanguage: 'lt', currency: 'EUR', total: 2400, base: { amount: 2700, currency: 'USD', rate: 0.92472 } });
    const [transaction] = await rows(t, 'transactions');
    expect(transaction).toMatchObject({ paymentLocale: 'lt', currency: 'EUR' });
  });

  it('builds the return address on the store subdomain when the visit came through it', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await t.action(api.checkout.start, { subdomain: 'inversion', upsellProductIds: [], attemptId: attempt(), via: 'subdomain' });
    expect(stripe.requests[0].body.return_url).toBe('https://inversion.auth-test.convex.site/gracias?session_id={CHECKOUT_SESSION_ID}');
  });

  it('rejects extras that are not part of the offer, repeated extras and unknown arguments', async () => {
    const { t, ids } = await campaign();
    mockStripe();
    await expect(start(t, [ids.other])).rejects.toThrow();
    await expect(start(t, [ids.upsellA, ids.upsellA])).rejects.toThrow();
    await expect(t.action(api.checkout.start, { subdomain: 'inversion', upsellProductIds: [], attemptId: attempt(), via: 'path', total: 1 })).rejects.toThrow();
    await expect(t.action(api.checkout.start, { subdomain: 'no-existe', upsellProductIds: [], attemptId: attempt(), via: 'path' })).rejects.toThrow();
    expect(await rows(t, 'orders')).toHaveLength(0);
  });

  it('creates a single order and Stripe session when the same attempt is retried', async () => {
    const { t, ids } = await campaign();
    const stripe = mockStripe();
    const attemptId = attempt();
    const first = await start(t, [ids.upsellA], attemptId);
    expect(await start(t, [ids.upsellA], attemptId)).toEqual(first);
    expect(await rows(t, 'orders')).toHaveLength(1);
    expect(await rows(t, 'transactions')).toHaveLength(1);
    expect(new Set(stripe.requests.map(request => request.headers['Idempotency-Key'])).size).toBe(1);
  });

  it('keeps the sold prices and links when the store or product changes afterwards', async () => {
    const { t, admin, ids, storeId, prices } = await campaign();
    mockStripe();
    await start(t);
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.main, { price: 9900 }) });
    await admin.mutation(api.products.update, { id: ids.main, ...product('Renombrado', 'nuevo') });
    const [order] = await rows(t, 'orders');
    expect(order.total).toBe(2700);
    expect(order.items[0].name).toBe('Ebook principal');
    expect((await rows(t, 'transactions'))[0].deliveries[0].url).toBe('https://files.example.com/main.pdf');
  });

  it('stays blocked without Stripe credentials and reports a Stripe failure without confirming anything', async () => {
    const { t } = await campaign();
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    await expect(start(t)).rejects.toThrow();
    expect(await rows(t, 'orders')).toHaveLength(0);
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    mockStripe({ fail: true });
    await expect(start(t)).rejects.toThrow();
    expect((await rows(t, 'orders')).map(order => order.status)).toEqual(['pending']);
  });
});

describe('checkout retries', () => {
  const retryStart = (t, attemptId) => t.action(api.checkout.start, { subdomain: 'inversion', upsellProductIds: [], attemptId, via: 'path', retry: true });

  it('gets past a Stripe error that Stripe replays for the same key, keeping a single order', async () => {
    const { t } = await campaign();
    const stripe = mockStripe({ failFirst: 1 });
    const attemptId = attempt();
    await expect(start(t, [], attemptId)).rejects.toThrow();
    await expect(start(t, [], attemptId)).rejects.toThrow();
    expect(await retryStart(t, attemptId)).toMatchObject({ clientSecret: 'secret_1', sessionId: 'cs_test_1' });
    // Once a session is linked, retries reuse its key instead of opening another session.
    expect(await retryStart(t, attemptId)).toMatchObject({ clientSecret: 'secret_1', sessionId: 'cs_test_1' });
    expect(await rows(t, 'orders')).toHaveLength(1);
    expect(stripe.requests.map(request => request.headers['Idempotency-Key'])).toEqual([
      expect.stringMatching(/^order-[^-]+$/), expect.stringMatching(/^order-[^-]+$/), expect.stringMatching(/-retry-1$/), expect.stringMatching(/-retry-1$/),
    ]);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await rows(t, 'orders'))[0].status).toBe('paid');
  });

  it('never replaces a linked session when Stripe has forgotten the key', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    const attemptId = attempt();
    expect(await start(t, [], attemptId)).toMatchObject({ clientSecret: 'secret_1', sessionId: 'cs_test_1' });
    stripe.forget();
    await expect(start(t, [], attemptId)).rejects.toThrow();
    await expect(retryStart(t, attemptId)).rejects.toThrow();
    const [transaction] = await rows(t, 'transactions');
    expect(transaction).toMatchObject({ stripeCheckoutSessionId: 'cs_test_1' });
    expect(transaction.sessionAttempt).toBeUndefined();
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await rows(t, 'orders'))[0].status).toBe('paid');
  });
});

describe('payment session expiry', () => {
  const startPost = (t, parentSessionId, attemptId = attempt()) =>
    t.action(api.checkout.startPostPurchase, { parentSessionId, attemptId, via: 'path' });

  it('asks Stripe for a 30 minute session and returns when it ends', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    const before = Date.now();
    const session = await start(t);
    const sent = Number(stripe.requests[0].body.expires_at) * 1000;
    // Stripe needs at least 30 minutes from when it receives the request: one more is asked.
    expect(sent - before).toBeGreaterThanOrEqual(31 * 60_000 - 1000);
    expect(sent - before).toBeLessThanOrEqual(31 * 60_000 + 1000);
    // With them, what the session charges: the page checks it against what it shows.
    expect(session).toEqual({ clientSecret: 'secret_1', sessionId: 'cs_test_1', expiresAt: sent, currency: 'USD', total: 2700 });
    expect((await rows(t, 'transactions'))[0].stripeSessionExpiresAt).toBe(sent);
  });

  it('replays a key with the same expiry and gives a new key a fresh one', async () => {
    const { t } = await campaign();
    const stripe = mockStripe({ failFirst: 1 });
    const attemptId = attempt();
    await expect(start(t, [], attemptId)).rejects.toThrow();
    await expect(start(t, [], attemptId)).rejects.toThrow();
    const [first, replay] = stripe.requests.map(request => request.body.expires_at);
    expect(replay).toBe(first);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 });
    try {
      await t.action(api.checkout.start, { subdomain: 'inversion', upsellProductIds: [], attemptId, via: 'path', retry: true });
    } finally { vi.useRealTimers(); }
    const moved = Number(stripe.requests[2].body.expires_at) - Number(first);
    expect(moved).toBeGreaterThanOrEqual(5 * 60);
    expect(moved).toBeLessThanOrEqual(5 * 60 + 2);
  });

  it('tells the checkout when its session can no longer be paid', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await start(t);
    expect(await t.query(api.checkout.sessionStatus, { sessionId: 'cs_test_1' })).toBe('open');
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_1', payment_status: 'unpaid' }));
    expect(await t.query(api.checkout.sessionStatus, { sessionId: 'cs_test_1' })).toBe('ended');
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: 'cs_test_2', payment_status: 'unpaid', payment_intent: 'pi_2' }));
    expect(await t.query(api.checkout.sessionStatus, { sessionId: 'cs_test_2' })).toBe('ended');
    expect(await t.query(api.checkout.sessionStatus, { sessionId: 'cs_test_404' })).toBeNull();
    expect(await t.query(api.checkout.sessionStatus, { sessionId: 'not-a-session' })).toBeNull();
  });

  it('keeps a paid session open so the buyer is never offered a second payment', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await t.query(api.checkout.sessionStatus, { sessionId: 'cs_test_1' })).toBe('open');
  });

  it('opens a new post-purchase order once the previous session ran out', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await startPost(t, 'cs_test_1')).toMatchObject({ sessionId: 'cs_test_2' });
    // Another tab still within the session shares it.
    expect(await startPost(t, 'cs_test_1')).toMatchObject({ sessionId: 'cs_test_2' });
    // The time ran out but Stripe has not sent the expired event yet.
    await t.run(async ctx => {
      const transaction = (await ctx.db.query('transactions').collect()).find(row => row.stripeCheckoutSessionId === 'cs_test_2');
      await ctx.db.patch(transaction._id, { stripeSessionExpiresAt: Date.now() + 60_000 });
    });
    expect(await startPost(t, 'cs_test_1')).toMatchObject({ sessionId: 'cs_test_3' });
    const children = (await rows(t, 'orders')).filter(order => order.parentOrderId);
    expect(children.map(order => order.status)).toEqual(['pending', 'pending']);
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_3' })).status).toBe('paid');
  });

  it('asks a tab still holding a session from before expiries were saved to reload', async () => {
    const { t } = await campaign();
    mockStripe();
    const attemptId = attempt();
    await start(t, [], attemptId);
    await t.run(async ctx => {
      const [transaction] = await ctx.db.query('transactions').collect();
      await ctx.db.patch(transaction._id, { stripeSessionExpiresAt: undefined });
    });
    await expect(start(t, [], attemptId)).rejects.toThrow(/Recargá la página/);
  });
});

describe('checkout countdown', () => {
  it('ends one minute before Stripe closes the session', async () => {
    const { sessionDeadline, sessionTimeLeft } = await import('../shared/checkout-session.js');
    const expiresAt = Date.UTC(2026, 0, 1, 12, 31);
    const deadline = sessionDeadline(expiresAt);
    expect(deadline).toBe(Date.UTC(2026, 0, 1, 12, 30));
    expect(sessionTimeLeft(deadline, Date.UTC(2026, 0, 1, 12, 0))).toBe('30:00');
    expect(sessionTimeLeft(deadline, Date.UTC(2026, 0, 1, 12, 29, 0, 500))).toBe('01:00');
    expect(sessionTimeLeft(deadline, deadline + 5000)).toBe('00:00');
    expect(sessionDeadline(undefined)).toBeNull();
  });

  it('stops offering a remembered session once its countdown ended', async () => {
    const { sessionEnded } = await import('../shared/checkout-session.js');
    const expiresAt = Date.UTC(2026, 0, 1, 12, 31);
    expect(sessionEnded(expiresAt, Date.UTC(2026, 0, 1, 12, 29, 59))).toBe(false);
    expect(sessionEnded(expiresAt, Date.UTC(2026, 0, 1, 12, 30))).toBe(true);
    expect(sessionEnded(undefined)).toBe(false);
  });
});

describe('stripe webhook and delivery', () => {
  it('accepts a signed dispute once, including when Stripe redelivers the original snapshot', async () => {
    const t = backend();
    const dispute = { id: 'dp_test', status: 'needs_response' };
    const event = stripeEvent('charge.dispute.created', dispute);
    const stripeApi = vi.fn()
      .mockResolvedValueOnce(Response.json(dispute))
      .mockResolvedValueOnce(Response.json({ ...dispute, status: 'lost' }))
      .mockResolvedValueOnce(Response.json({ ...dispute, status: 'lost' }));
    vi.stubGlobal('fetch', stripeApi);
    expect((await sendWebhook(t, event, { secret: 'whsec_wrong' })).status).toBe(400);
    expect(stripeApi).not.toHaveBeenCalled();
    expect((await sendWebhook(t, event)).status).toBe(200);
    expect((await sendWebhook(t, event)).status).toBe(200);
    const url = 'https://api.stripe.com/v1/disputes/dp_test';
    expect(stripeApi.mock.calls.map(([path, init]) => [init.method, path])).toEqual([
      ['GET', url], ['POST', url + '/close'], ['GET', url],
    ]);
    expect(new Headers(stripeApi.mock.calls[1][1].headers).get('Idempotency-Key')).toBe('accept-dispute-dp_test');
  });

  it('skips inquiries and lets Stripe retry a failed dispute closure', async () => {
    const t = backend();
    const dispute = { id: 'dp_test', status: 'needs_response' };
    const event = stripeEvent('charge.dispute.created', dispute);
    const stripeApi = vi.fn()
      .mockResolvedValueOnce(Response.json(dispute))
      .mockResolvedValueOnce(Response.json({ error: { message: 'Permission denied' } }, { status: 403 }))
      .mockResolvedValueOnce(Response.json(dispute))
      .mockResolvedValueOnce(Response.json({ ...dispute, status: 'lost' }));
    vi.stubGlobal('fetch', stripeApi);
    const inquiry = stripeEvent('charge.dispute.created', { ...dispute, status: 'warning_needs_response' });
    expect((await sendWebhook(t, inquiry)).status).toBe(200);
    expect(stripeApi).not.toHaveBeenCalled();
    expect((await sendWebhook(t, event)).status).toBe(502);
    expect((await sendWebhook(t, event)).status).toBe(200);
  });

  it('shows links only after a verified payment and applies a repeated event once', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    const pending = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(pending).toMatchObject({ status: 'pending', deliveries: [], postPurchaseOffer: null });

    const event = paidSession('cs_test_1', 2700);
    expect((await sendWebhook(t, event)).status).toBe(200);
    expect((await sendWebhook(t, event)).status).toBe(200);
    expect(await rows(t, 'webhookEvents')).toHaveLength(1);

    const paid = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(paid.status).toBe('paid');
    expect(paid.deliveries.map(link => link.url)).toEqual(['https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf']);
    expect(paid.postPurchaseOffer).toMatchObject({ name: 'Curso avanzado', price: 4700 });
    expect(JSON.stringify(paid.postPurchaseOffer)).not.toContain('files.example.com');

    const [order] = await admin.query(api.orders.list, {});
    expect(order).toMatchObject({ status: 'paid', total: 2700, buyer: { email: 'buyer@example.com', name: 'Compradora' }, stripePaymentIntentId: 'pi_cs_test_1' });
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_unknown' })).toBeNull();
    expect(await t.query(api.storefront.getDelivery, { sessionId: '' })).toBeNull();
  });

  it('delivers the current links of an edited product to past buyers, keeping the sold names', async () => {
    const { t, admin, ids } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await admin.mutation(api.products.update, { id: ids.main, ...product('Renombrado', 'nuevo') });

    const paid = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(paid.deliveries.map(link => link.url)).toEqual(['https://files.example.com/nuevo.pdf', 'https://files.example.com/bonus.pdf']);
    expect(paid.deliveries[0].productName).toBe('Ebook principal');
    expect(paid.items[0].name).toBe('Ebook principal');
    const [order] = await admin.query(api.orders.list, {});
    expect(order.deliveries[0].url).toBe('https://files.example.com/nuevo.pdf');
  });

  it('the thank-you page is dressed with the published checkout, not its draft, and keeps what was sold', async () => {
    const { t, admin, ids, offerId } = await campaign();
    const save = (accentColor, brandName) => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, purchaseStyle: { accentColor }, footer: { brandName, termsUrl: `https://example.com/${brandName}`, privacyUrl: '' } } });
    await save('#0055aa', 'Azul');
    await admin.mutation(api.offer_checkout.publish, { offerId });
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const page = () => t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    const sold = { status: 'paid', storeName: 'Azul', items: [{ name: 'Ebook principal', role: 'main', price: 2700 }, { name: 'Plantillas', role: 'bonus', price: 0 }] };
    const soldNames = ['Ebook principal', 'Plantillas'];
    expect(await page()).toMatchObject({ ...sold, presentation: { language: 'en', accentColor: '#0055aa', brandName: 'Azul', termsUrl: 'https://example.com/Azul', privacyUrl: '' } });

    // A draft nobody published and a product renamed after the sale change nothing of it.
    await save('#aa5500', 'Naranja');
    await admin.mutation(api.products.update, { id: ids.main, ...product('Renombrado', 'main') });
    const drafted = await page();
    expect(drafted).toMatchObject({ ...sold, presentation: { accentColor: '#0055aa', brandName: 'Azul', termsUrl: 'https://example.com/Azul' } });
    expect(drafted.deliveries.map(link => link.productName)).toEqual(soldNames);

    // Once published the page is dressed anew; what it says was sold stays.
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const published = await page();
    expect(published).toMatchObject({ ...sold, storeName: 'Naranja', presentation: { language: 'en', accentColor: '#aa5500', brandName: 'Naranja', termsUrl: 'https://example.com/Naranja' } });
    expect(published.deliveries.map(link => link.productName)).toEqual(soldNames);
  });

  it('rejects unsigned, wrongly signed and stale events without changing the order', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    const event = paidSession('cs_test_1', 2700);
    expect((await sendWebhook(t, event, { secret: 'whsec_wrong' })).status).toBe(400);
    expect((await sendWebhook(t, event, { timestamp: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(400);
    expect((await t.fetch('/api/stripe/webhook', { method: 'POST', body: JSON.stringify(event) })).status).toBe(400);
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    expect((await sendWebhook(t, event)).status).toBe(503);
    expect((await rows(t, 'orders'))[0].status).toBe('pending');
    expect(await rows(t, 'webhookEvents')).toHaveLength(0);
  });

  it('waits for delayed payments and confirms them once Stripe reports them paid', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700, { payment_status: 'unpaid' }));
    expect((await rows(t, 'orders'))[0].status).toBe('pending');
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_succeeded', paidSession('cs_test_1', 2700).data.object));
    expect((await rows(t, 'orders'))[0].status).toBe('paid');
    expect((await rows(t, 'webhookEvents')).map(event => event.status)).toEqual(['ignored', 'processed']);
  });

  it('marks declined delayed payments as failed instead of leaving them pending', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700, { payment_status: 'unpaid' }));
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: 'cs_test_1', payment_status: 'unpaid', payment_intent: 'pi_cs_test_1', amount_total: 2700, currency: 'usd' }));
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_succeeded', paidSession('cs_test_1', 2700).data.object));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'failed', deliveries: [] });
    expect((await admin.query(api.orders.list, {}))[0].status).toBe('failed');
  });

  it('holds charges that differ from the order for review until they are refunded', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 100));
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const review = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(review).toMatchObject({ status: 'needs_review', deliveries: [], postPurchaseOffer: null });
    const [order] = await admin.query(api.orders.list, {});
    expect(order).toMatchObject({ status: 'needs_review', charged: { amount: 100, currency: 'USD' }, stripePaymentIntentId: 'pi_cs_test_1', buyer: { email: 'buyer@example.com' }, email: { status: 'skipped', error: 'not_configured' } });
    expect((await rows(t, 'webhookEvents')).map(event => event.status)).toEqual(['rejected', 'ignored']);

    await start(t);
    await sendWebhook(t, paidSession('cs_test_2', 2700, { currency: 'eur' }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).status).toBe('needs_review');

    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).status).toBe('refunded');
  });

  it('expires abandoned sessions and hides links again after a full refund', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await start(t);
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_1', payment_status: 'unpaid' }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).status).toBe('expired');

    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_2', refunded: false }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).deliveries).toHaveLength(2);
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_2', refunded: true }));
    const refunded = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' });
    expect(refunded).toMatchObject({ status: 'refunded', deliveries: [], postPurchaseOffer: null });
  });
});

describe('stripe events out of order', () => {
  it('applies a refund that arrives before its payment instead of delivering the links', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    expect((await rows(t, 'orders'))[0].status).toBe('pending');
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'refunded', deliveries: [], postPurchaseOffer: null });
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ status: 'refunded', stripePaymentIntentId: 'pi_cs_test_1', buyer: { email: 'buyer@example.com' }, email: null });
    expect((await rows(t, 'webhookEvents')).map(event => event.status)).toEqual(['processed', 'processed']);
  });

  it('ignores partial refunds and refunds of other payments that arrive first', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: false }));
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_2', payment_intent: 'pi_other', refunded: true }));
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).status).toBe('paid');
  });

  it('holds a payment reported for an order that had already expired', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_1', payment_status: 'unpaid' }));
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'needs_review', deliveries: [] });
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ reviewReason: 'late', charged: { amount: 2700, currency: 'USD' } });
  });
});

describe('purchase emails through Resend', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  });
  afterEach(() => { vi.useRealTimers(); });
  // Scheduled jobs only run under fake timers, so they are switched on after the campaign exists.
  const settle = t => t.finishAllScheduledFunctions(vi.runAllTimers);

  it('emails the delivery links to the buyer once, after the verified payment', async () => {
    const { t, admin, ids } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    await start(t, [ids.upsellA]);
    const event = paidSession('cs_test_1', 3600, { customer_details: { email: 'buyer@example.com', name: '<b>Ana</b>' } });
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    await settle(t);

    expect(resend.emails).toHaveLength(1);
    const [{ headers, body }] = resend.emails;
    expect(headers.Authorization).toBe('Bearer re_test_only');
    expect(headers['Idempotency-Key']).toMatch(/^paid-/);
    expect(body).toMatchObject({ from: 'Tienda <ventas@example.com>', to: ['buyer@example.com'], subject: 'Your access to Ebook principal' });
    expect(JSON.stringify(body)).not.toContain('Campaña inversión');
    // Same design and texts as the thank-you page.
    for (const text of ['Thank you for your purchase!', 'Your access links', 'Order summary', 'Total paid', 'Download']) expect(body.html).toContain(text);
    for (const url of ['main.pdf', 'bonus.pdf', 'upsellA.pdf']) {
      expect(body.html).toContain(`https://files.example.com/${url}`);
      expect(body.text).toContain(`https://files.example.com/${url}`);
    }
    expect(body.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(body.html).not.toContain('<b>Ana</b>');
    expect((await admin.query(api.orders.list, {}))[0].email).toEqual({ status: 'sent', error: '' });
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).emailed).toBe(true);
  });

  it('retries temporary Resend failures and gives up on permanent ones', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend([500, 429, 200, 422]);
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await settle(t);
    expect(resend.emails).toHaveLength(3);
    expect(new Set(resend.emails.map(email => email.headers['Idempotency-Key'])).size).toBe(1);
    expect((await admin.query(api.orders.list, {}))[0].email.status).toBe('sent');

    await start(t);
    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await settle(t);
    expect(resend.emails).toHaveLength(4);
    expect((await admin.query(api.orders.list, {}))[0].email).toEqual({ status: 'failed', error: 'application_error' });
  });

  it('alerts the admins instead of the buyer when the charge needs review', async () => {
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 100));
    await settle(t);
    expect(resend.emails).toHaveLength(1);
    expect(resend.emails[0].body.to).toEqual(['owner@example.com', 'second@example.com']);
    expect(resend.emails[0].body.subject).toBe('Revisar cobro en Campaña inversión');
    expect(resend.emails[0].body.text).not.toContain('files.example.com');
  });

  it('does not email a purchase that was refunded before the email went out', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    await settle(t);
    expect(resend.emails).toHaveLength(0);
    expect((await admin.query(api.orders.list, {}))[0].email).toEqual({ status: 'skipped', error: 'status_changed' });
  });
});

describe('post-purchase offer', () => {
  const startPost = (t, parentSessionId, attemptId = attempt()) =>
    t.action(api.checkout.startPostPurchase, { parentSessionId, attemptId, via: 'path' });

  it('is a second order linked to the first one that never alters the first purchase', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await start(t);
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
    await sendWebhook(t, paidSession('cs_test_1', 2700));

    expect(await startPost(t, 'cs_test_1')).toMatchObject({ clientSecret: 'secret_2', sessionId: 'cs_test_2' });
    expect(stripe.requests[1].body['line_items[0][price_data][unit_amount]']).toBe('4700');
    const [parent, child] = await rows(t, 'orders');
    expect(child).toMatchObject({ parentOrderId: parent._id, status: 'pending', total: 4700 });
    expect(child.items.map(item => item.role)).toEqual(['post_purchase']);
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).deliveries).toEqual([]);

    // Abandoning the second checkout leaves the first purchase and its links untouched.
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_2', payment_status: 'unpaid' }));
    const first = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(first.status).toBe('paid');
    expect(first.deliveries).toHaveLength(2);
    expect(first.postPurchaseOffer).not.toBeNull();

    await startPost(t, 'cs_test_1');
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    const second = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_3' });
    expect(second).toMatchObject({ status: 'paid', isPostPurchase: true, postPurchaseOffer: null });
    expect(second.deliveries.map(link => link.url)).toEqual([
      'https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf', 'https://files.example.com/post.pdf',
    ]);
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
    await expect(startPost(t, 'cs_test_3')).rejects.toThrow();
  });

  it('opens a Payment Element session that reuses the buyer of the first purchase', async () => {
    const { t, admin } = await campaign();
    const stripe = mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path', elements: true });
    const { body } = stripe.requests[1];
    expect(body).toMatchObject({ ui_mode: 'elements', customer_email: 'buyer@example.com' });
    expect(body['name_collection[individual][enabled]']).toBeUndefined();
    expect(body['phone_number_collection[enabled]']).toBeUndefined();

    // Stripe does not ask the name again, so the order keeps the one from the first purchase.
    await sendWebhook(t, paidSession('cs_test_2', 4700, { customer_details: { email: 'buyer@example.com', name: null } }));
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ isPostPurchase: true, status: 'paid', buyer: { email: 'buyer@example.com', name: 'Compradora' } });
  });

  it('shares one order between tabs so the offer can only be paid once', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const first = await startPost(t, 'cs_test_1');
    expect(await startPost(t, 'cs_test_1')).toEqual(first);
    expect((await rows(t, 'orders')).filter(order => order.parentOrderId)).toHaveLength(1);
    expect(new Set(stripe.requests.slice(1).map(request => request.headers['Idempotency-Key'])).size).toBe(1);
  });

  it('holds for review a second paid order of the same offer instead of delivering it again', async () => {
    const { t, admin, offerId } = await campaign();
    mockStripe();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 50 } });
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await startPost(t, 'cs_test_1');
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path', downsell: true });
    await sendWebhook(t, paidSession('cs_test_2', 4700));
    await sendWebhook(t, paidSession('cs_test_3', 2350));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).status).toBe('paid');
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_3' })).toMatchObject({ status: 'needs_review', deliveries: [] });
    const held = (await admin.query(api.orders.list, {})).find(order => order.status === 'needs_review');
    expect(held).toMatchObject({ downsell: true, reviewReason: 'duplicate', charged: { amount: 2350, currency: 'USD' } });
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
  });

  it('is not offered when the store has it disabled', async () => {
    const { t, admin, offerId } = await campaign();
    mockStripe();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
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
    expect((await admin.query(api.products.get, { id })).files).toEqual([]);
    const deliverables = [
      { title: 'Documento', url: 'https://files.example.com/guia.pdf', kind: 'file' },
      { title: 'Acceso al curso', url: 'https://example.com/curso?acceso=abc#inicio', kind: 'link' },
    ];
    await admin.mutation(api.products.update, { id, ...data, files: files(deliverables) });
    expect((await admin.query(api.products.get, { id })).files).toEqual(files(deliverables));
    const linkedId = await admin.mutation(api.products.create, { offerId, ...data, role: 'bonus', files: files([deliverables[1]]) });
    expect((await admin.query(api.products.get, { id: linkedId })).files).toEqual(files([deliverables[1]]));
    await admin.mutation(api.products.update, { id, ...data });
    expect((await admin.query(api.products.get, { id })).files).toEqual([]);
    for (const url of ['', 'no-es-un-enlace', 'javascript:alert(1)', 'data:text/html,hello']) {
      await expect(admin.mutation(api.products.update, { id, ...data, files: files([{ title: 'Acceso', url }]) })).rejects.toThrow();
    }
    expect((await admin.query(api.products.get, { id })).files).toEqual([]);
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
    expect(Object.keys(sales[1]).sort()).toEqual(['_id', 'amount', 'buyer', 'currency', 'isPostPurchase', 'items', 'paidAt', 'storeId', 'storeName']);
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

describe('guarantee, footer and reference values of the checkout', () => {
  it('keeps the guarantee and the footer in the draft until publication', async () => {
    const { t, admin, offerId } = await campaign();
    const draft = {
      ...content,
      guarantee: { enabled: true, text: 'Podés solicitar un reembolso.', days: 7 },
      footer: { brandName: 'Mi marca', termsUrl: 'https://example.com/terms', privacyUrl: '' },
    };
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: draft });
    const before = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(before.content.guarantee.days).toBeUndefined();
    expect(before.store.name).toBe('Ebook principal');
    const editor = await admin.query(api.offer_checkout.get, { offerId });
    expect(editor.draft).toMatchObject(draft);
    expect(editor.published.footer.brandName).toBe('');
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const published = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(published.content.guarantee).toEqual(draft.guarantee);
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

describe('post-purchase checkout content', () => {
  it('previews drafts but delivers only published post-purchase content after a confirmed payment', async () => {
    const { t, admin, storeId, offerId } = await campaign();
    const draft = normalizeCheckout(content);
    draft.postOptions = { showCover: false, showPaymentNote: true };
    draft.popupOptions = { backCheckout: false, postOnReturn: false, postFinal: false };
    draft.postPurchaseBenefits = { enabled: true, title: 'Tu siguiente paso', subtitle: '', items: [{ title: 'Profundizá', description: 'Contenido adicional', icon: 'book' }] };
    draft.postPurchaseVideo = { enabled: true, format: 'reel', title: 'Presentación del curso', url: 'https://example-123.convex.cloud/api/storage/4e364f57-c5e6-4e8f-a3cb-0d97e097b5dc' };
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: draft });
    // The editor previews the draft with what the store sells after the purchase.
    const preview = () => admin.query(api.offer_checkout.preview, { offerId, storeId });
    expect((await preview()).sale.postPurchase).toMatchObject({ enabled: true, productId: expect.any(String), price: 4700 });
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft).toMatchObject({ postPurchaseVideo: draft.postPurchaseVideo, postPurchaseBenefits: draft.postPurchaseBenefits });
    mockStripe();
    await start(t);
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const beforePublish = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(beforePublish.postPurchaseOffer).toMatchObject({ name: 'Curso avanzado', price: 4700 });
    expect(beforePublish.postPurchaseOffer.content.postPurchaseVideo.enabled).toBe(false);
    expect(beforePublish.postPurchaseOffer.content.postPurchaseBenefits.items).toEqual([]);
    expect(beforePublish.postPurchaseOffer.content.popupOptions).toEqual({});
    expect(JSON.stringify(beforePublish.postPurchaseOffer)).not.toContain('files.example.com');
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const afterPublish = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    // The texts of the offer card are fixed: publishing changes what the seller wrote.
    expect(afterPublish.postPurchaseOffer.content.postPurchase).toEqual(beforePublish.postPurchaseOffer.content.postPurchase);
    expect(afterPublish.postPurchaseOffer.content.postPurchaseVideo).toEqual(draft.postPurchaseVideo);
    expect(afterPublish.postPurchaseOffer.content.postPurchaseBenefits).toMatchObject(draft.postPurchaseBenefits);
    expect(afterPublish.postPurchaseOffer.price).toBe(4700);
    for (const key of ['postOptions', 'popupOptions']) expect(afterPublish.postPurchaseOffer.content[key]).toEqual(draft[key]);
    const publicView = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(publicView.content.popupOptions).toEqual(draft.popupOptions);
    expect(publicView.offer.main.price).toBe(2700);
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    expect((await preview()).sale.postPurchase.enabled).toBe(false);
  });

  it('validates popup options and protects draft updates', async () => {
    const { t, admin, offerId } = await campaign();
    const save = (client, patch) => client.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, ...patch } });
    for (const patch of [
      { popupOptions: { postEnabled: 'false' } }, { postOptions: { showCover: null } },
      // The checkout has no popup of a landing and no texts of its own: they follow each market's language.
      { popupOptions: { landingExit: false } }, { popupOptions: { backLanding: false } },
      { postLabels: { paidTitle: 'Gracias' } }, { landingExit: { exitTitle: 'Antes de salir' } }, { backPopup: { modalTitle: 'Un precio para vos' } },
    ]) await expect(save(admin, patch)).rejects.toThrow();
    await expect(save(t, { popupOptions: { postEnabled: false } })).rejects.toThrow();
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).content.popupOptions).toEqual({});
    await save(admin, { popupOptions: { postEnabled: false }, postOptions: { showCover: false } });
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft).toMatchObject({ popupOptions: { postEnabled: false }, postOptions: { showCover: false } });
  });

  it('rejects invalid video settings and overlong copy without publishing changes', async () => {
    const { t, admin, offerId } = await campaign();
    const draft = normalizeCheckout(content);
    const live = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    const save = patch => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...draft, ...patch } });
    for (const url of ['', 'javascript:alert(1)', 'https://example.com/page', 'http://example.com/video.mp4', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ']) {
      await expect(save({ postPurchaseVideo: { enabled: true, title: '', url } })).rejects.toThrow();
    }
    await expect(save({ postPurchaseBenefits: { ...draft.postPurchaseBenefits, title: 'x'.repeat(121) } })).rejects.toThrow();
    await expect(save({ postPurchaseBenefits: { ...draft.postPurchaseBenefits, items: Array(7).fill({ title: 'a', description: '', icon: 'check' }) } })).rejects.toThrow();
    await expect(save({ postPurchaseVideo: { enabled: false, title: '', url: 'https://example.com/video.mp4' } })).resolves.toBeDefined();
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).toEqual(live);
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

describe('checkout presentation settings', () => {
  it('shows the purchase notices the published checkout asks for', async () => {
    const { t, admin, offerId } = await campaign();
    const getView = () => t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    const save = notifications => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, checkout: { notifications } } });
    const fresh = await getView();
    expect(fresh.content.activity).toEqual({ noticeRegion: 'en' });
    expect(checkoutConfig(fresh).notifications).toBe(true);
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
    expect(await admin.query(api.products.get, { id: ids.upsellA })).toMatchObject({ name: 'Audio actualizado', description: 'Descripción de Audio actualizado', featured: true });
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
    expect(await admin.query(api.products.get, { id: ids.main })).toMatchObject({ description: 'Resumen', featured: true });
    await admin.mutation(api.products.update, { ...data, description: '', featured: false });
    expect(await admin.query(api.products.get, { id: ids.main })).toMatchObject({ description: '', featured: false });
  });
});

describe('sale alerts on Discord and Pushover', () => {
  const HOOK = 'https://discord.com/api/webhooks/1/test-only';
  afterEach(() => { vi.useRealTimers(); });
  const settle = t => t.finishAllScheduledFunctions(vi.runAllTimers);

  function mockPushover(status = 200) {
    vi.stubEnv('PUSHOVER_API_TOKEN', 'test-app');
    vi.stubEnv('PUSHOVER_USER_KEY', 'test-user');
    const previousFetch = globalThis.fetch;
    const messages = [];
    vi.stubGlobal('fetch', async (url, init) => {
      if (String(url) !== 'https://api.pushover.net/1/messages.json') return previousFetch(url, init);
      messages.push({ method: init.method, ...Object.fromEntries(init.body) });
      return new Response(null, { status });
    });
    return messages;
  }

  it.each([true, false])('posts the offer, the market and the price once per paid sale (Discord enabled: %s)', async discordEnabled => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', discordEnabled ? HOOK : '');
    const { t, ids } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    const pushes = mockPushover();
    await start(t, [ids.upsellA]);
    const event = paidSession('cs_test_1', 3600);
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    await settle(t);

    expect(pushes).toEqual([{
      method: 'POST', token: 'test-app', user: 'test-user', title: '💸 Nueva venta',
      message: expect.stringMatching(/^Campaña inversión · 🇺🇸 Inglés · USD\s36\.00$/), sound: 'cashregister',
    }]);
    expect(discord.messages).toHaveLength(discordEnabled ? 1 : 0);
    if (!discordEnabled) return;
    const order = await t.run(async ctx => (await ctx.db.query('orders').collect())[0]);
    expect(discord.messages[0].content).toMatch(/^🔥 NUEVA VENTA 🔥 - Campaña inversión - 🇺🇸 Inglés - USD\s36\.00$/);
    for (const item of order.items) expect(discord.messages[0].content).not.toContain(item.name);
    expect(discord.messages[0].allowed_mentions).toEqual({ parse: [] });
  });

  it('names the market the sale came from, by its language', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t, admin, offerId } = await campaign({ language: 'pt' });
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    const pushes = mockPushover();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    // The alert reads the offer as it is called when it goes out.
    await admin.mutation(api.offers.update, { id: offerId, name: 'Horta em casa' });
    await settle(t);

    expect(discord.messages.map(message => message.content)).toEqual([expect.stringMatching(/^🔥 NUEVA VENTA 🔥 - Horta em casa - 🇧🇷 Portugués - USD\s27[.,]00$/)]);
    expect(pushes.map(push => push.message)).toEqual([expect.stringMatching(/^Horta em casa · 🇧🇷 Portugués · USD\s27[.,]00$/)]);
  });

  it('stays silent for held charges, failed alerts do not break the payment, and it is optional', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK, 500);
    const pushes = mockPushover(500);
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 100));
    await settle(t);
    expect(discord.messages).toHaveLength(0);
    expect(pushes).toHaveLength(0);

    await start(t, [], 'attempt-discord-2');
    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await settle(t);
    expect(discord.messages).toHaveLength(1);
    expect(pushes).toHaveLength(1);
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).toMatchObject({ status: 'paid' });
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
