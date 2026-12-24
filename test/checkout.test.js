import { CHECKOUT_DEFAULTS, checkoutConfig, checkoutOptions } from '../shared/checkout-copy.js';
import { describe, it, expect, vi } from 'vitest';
import { api } from './api';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { mockStripe, stripeEvent, sendWebhook, content, product, openStore, openCheckout, rows } from './helpers';
import { campaign, campaignEnv, repriced, attempt, start, paidSession } from './campaign-fixture';

campaignEnv();

describe('checkout configuration publication', () => {
  it('persists compatible checkout options and publishes only on request', async () => {
    const { t, admin, offerId } = await campaign();
    const publicView = () => t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    const legacy = await publicView();
    expect(checkoutConfig(legacy)).toMatchObject({
      secure: 'Secure checkout', showActivity: true, showUrgencyBar: true, showProductHeader: true,
      numberedSteps: true, showSpots: false, showTrustGrid: true, compactSummary: true,
    });
    const draft = normalizeCheckout(content);
    draft.checkout = checkoutOptions({ ...CHECKOUT_DEFAULTS, showActivity: false, showExit: false, notifications: true, showUrgencyBar: false, showProductHeader: false, showSpots: true, urgencyMinutes: 15, spotsLeft: 12, spotsMin: 4, spotsDecrease: false, urgencyColor: '#1f6feb' }, draft.version);
    expect(draft.checkout).toEqual({ showExit: false, notifications: true, urgencyColor: '#1f6feb' });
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

    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, footer: { brandName: 'Borrador nuevo', termsUrl: '', privacyUrl: '' } } });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).content.footer.brandName).toBe('');
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft.footer.brandName).toBe('Borrador nuevo');

    await admin.mutation(api.stores.setStatus, { id: storeId, status: 'draft' });
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).toBeNull();
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'no-existe' })).toBeNull();
  });

  it('opens every store in the base currency, and takes none from the caller', async () => {
    const { t, admin, offerId, storeId, prices } = await campaign();
    const store = { offerId, language: 'es', status: 'active', prices };
    await expect(admin.mutation(api.stores.create, { ...store, currency: 'ARS' })).rejects.toThrow();
    const id = await admin.mutation(api.stores.create, store);
    // A store keeps no currency of its own: what it sells is in the base one, as its pages say.
    expect(await admin.query(api.stores.get, { id })).not.toHaveProperty('currency');
    expect(await admin.query(api.stores.sale, { id: storeId })).not.toHaveProperty('currency');
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).store.currency).toBe('USD');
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
      return_url: 'https://auth-test.convex.site/l/inversion/post-purchase?session_id={CHECKOUT_SESSION_ID}',
    });
    expect(body['line_items[2][quantity]']).toBeUndefined();
    expect(headers['Idempotency-Key']).toBe(`order-${order._id}`);
    const [transaction] = await rows(t, 'transactions');
    expect(transaction).toMatchObject({ status: 'pending', amount: 3200, stripeCheckoutSessionId: 'cs_test_1' });
    expect(transaction.deliveries.map(link => link.url)).toEqual([
      'https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf', 'https://files.example.com/upsellB.pdf',
    ]);
  });

  it('opens email-only Elements sessions without locking the email or asking Stripe for a name', async () => {
    const { t, ids } = await campaign();
    const stripe = mockStripe();
    const args = { subdomain: 'inversion', upsellProductIds: [ids.upsellA], attemptId: attempt(), via: 'path', elements: true, emailOnly: true };
    const first = await t.action(api.checkout.start, args);
    expect(await t.action(api.checkout.start, args)).toEqual(first);
    expect(await rows(t, 'orders')).toHaveLength(1);
    expect(stripe.requests[0].body).toMatchObject({ ui_mode: 'elements', 'line_items[1][price_data][unit_amount]': '900' });
    expect(stripe.requests[0].body['name_collection[individual][enabled]']).toBeUndefined();
    expect(stripe.requests[0].body.customer_email).toBeUndefined();
  });

  it('preserves the name requirement for older Elements clients', async () => {
    const { t, ids } = await campaign();
    const stripe = mockStripe();
    const args = { subdomain: 'inversion', upsellProductIds: [ids.upsellA], attemptId: attempt(), via: 'path', elements: true };
    const first = await t.action(api.checkout.start, args);
    expect(await t.action(api.checkout.start, args)).toEqual(first);
    expect(await rows(t, 'orders')).toHaveLength(1);
    expect(stripe.requests[0].body).toMatchObject({ ui_mode: 'elements', locale: 'en', 'name_collection[individual][enabled]': 'true', 'line_items[1][price_data][unit_amount]': '900' });
    expect(stripe.requests[1]).toMatchObject({ method: 'GET', url: 'https://api.stripe.com/v1/checkout/sessions/' + first.sessionId });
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
    expect(stripe.requests[0].body.return_url).toBe('https://inversion.auth-test.convex.site/post-purchase?session_id={CHECKOUT_SESSION_ID}');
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
    expect(stripe.requests.map(request => request.method)).toEqual(['POST', 'GET']);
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
    // Once linked, a retry retrieves the session by ID.
    expect(await retryStart(t, attemptId)).toMatchObject({ clientSecret: 'secret_1', sessionId: 'cs_test_1' });
    expect(await rows(t, 'orders')).toHaveLength(1);
    const [first, replay, retry, linked] = stripe.requests;
    expect(replay.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key']);
    expect(retry.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key'] + '-retry-1');
    expect(linked.method).toBe('GET');
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await rows(t, 'orders'))[0].status).toBe('paid');
  });

  it('never replaces a linked session when Stripe has forgotten the key', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    const attemptId = attempt();
    expect(await start(t, [], attemptId)).toMatchObject({ clientSecret: 'secret_1', sessionId: 'cs_test_1' });
    stripe.forget();
    expect((await start(t, [], attemptId)).sessionId).toBe('cs_test_1');
    expect((await retryStart(t, attemptId)).sessionId).toBe('cs_test_1');
    expect(stripe.requests.map(request => request.method)).toEqual(['POST', 'GET', 'GET']);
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
    const orderId = (await rows(t, 'orders'))[0]._id;
    expect(stripe.requests[0].body.client_reference_id).toBe(orderId);
    expect(session).toEqual({ orderId, clientSecret: 'secret_1', sessionId: 'cs_test_1', expiresAt: sent, currency: 'USD', total: 2700, requireName: false });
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
