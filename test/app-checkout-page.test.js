import { describe, it, expect, vi } from 'vitest';
import { api } from './api';
import { rows, sendWebhook, startCheckout, stripeEvent } from './helpers';
import { repriced } from './campaign-fixture';
import { appEnv, appOffer, APP_URL } from './app-checkout-fixture';

appEnv();

// What the payment page of this site asks the server with a pass, and the return page with the
// session Stripe came back from.
const view = (app, pass) => app.t.query(api.app_checkout.view, { pass });
const session = (app, pass) => app.t.action(api.app_checkout.session, { pass });
const check = (app, pass) => app.t.mutation(api.app_checkout.check, { pass });
const returned = (app, sessionId) => app.t.action(api.app_checkout.returnStatus, { sessionId });

// Ana bought the app and her backend got the pass of a product. `back`: all a settled pass says.
async function opened(product = 'section', options) {
  const app = await appOffer(options);
  const parentSession = await app.buy();
  const { body } = await app.pass(app.ids[product]);
  const { order, payment } = await app.saleOf(body.url);
  return { app, parentSession, url: body.url, pass: app.passOf(body.url), order, sessionId: payment.stripeCheckoutSessionId,
    back: { appUrl: APP_URL, productId: app.ids[product] } };
}

describe('the payment page of a pass', () => {
  it('shows the purchase while it can be paid, and hands its form the Stripe session', async () => {
    const { app, pass, order, sessionId, back } = await opened();
    expect(await view(app, pass)).toEqual({
      status: 'open', ...back,
      product: { name: 'Calculadora', description: 'Descripción de Calculadora', coverUrl: '' },
      currency: 'USD', total: 1999, compareAtPrice: 3900,
      email: 'Ana@Example.com', storeName: 'App Fitness',
      presentation: expect.objectContaining({ language: 'en', colors: expect.any(Object) }),
      expiresAt: expect.any(Number),
    });
    const requests = app.stripe.requests.length;
    expect(await session(app, pass)).toEqual({
      clientSecret: expect.stringMatching(/^secret_\d+$/), sessionId, orderId: order._id,
      expiresAt: (await view(app, pass)).expiresAt, currency: 'USD', total: 1999, requireName: false,
    });
    // Read-only: Stripe was asked for that session and nothing was created.
    expect(app.stripe.requests.slice(requests)).toMatchObject([{ method: 'GET', url: `https://api.stripe.com/v1/checkout/sessions/${sessionId}` }]);
    expect(await check(app, pass)).toBe(true);
    // Nothing the page gets names a pixel or asks for the server events of one.
    expect(JSON.stringify([await view(app, pass), await session(app, pass)])).not.toMatch(/pixel|metaCapi/i);
  });

  it('shows the regular price in the buyer\'s currency, and the full price next to an unlocked discount', async () => {
    const app = await appOffer();
    await app.rates();
    const parentSession = await app.buy([], { currency: 'MXN' });
    const section = app.passOf((await app.pass(app.ids.section)).body.url);
    // 19.99 and 39 dollars in whole pesos.
    expect(await view(app, section)).toMatchObject({ currency: 'MXN', total: 39700, compareAtPrice: 77500 });
    const full = app.passOf((await app.pass(app.ids.post)).body.url);
    expect(await view(app, full)).toMatchObject({ total: 93400 });
    expect((await view(app, full)).compareAtPrice).toBeUndefined();
    await app.t.mutation(api.post_purchase.spin, { sessionId: parentSession });
    // The discount she unlocked after that pass: the next one is another order, at her price.
    const discounted = app.passOf((await app.pass(app.ids.post)).body.url);
    expect(discounted).not.toBe(full);
    expect(await view(app, discounted)).toMatchObject({ total: 65400, compareAtPrice: 93400, product: { name: 'Curso avanzado' } });
    expect([await check(app, full), await check(app, discounted)]).toEqual([false, true]);
  });

  it('charges the last discount once the buyer unlocked it, never the price of an older pass', async () => {
    const { app, parentSession, pass: full, order } = await opened('post');
    expect(order).toMatchObject({ total: 4700, fromApp: true });
    expect(order.finalDownsell).toBeUndefined();
    // The 48-hour step of the store's emails unlocks it on her first purchase.
    const parent = (await app.saleOf(parentSession)).order;
    await app.t.run(ctx => ctx.db.patch(parent._id, { postFinalAt: Date.now() }));
    expect(await check(app, full)).toBe(false);
    // 10 points over the store's 30%: the list, the next pass and its page say the same price.
    expect((await app.lookup()).purchasable.find(item => item.productId === app.ids.post)).toEqual({ productId: app.ids.post, price: 28.2, currency: 'USD' });
    const url = (await app.pass(app.ids.post)).body.url;
    const last = app.passOf(url);
    expect(last).not.toBe(full);
    expect((await app.saleOf(url)).order).toMatchObject({ total: 2820, downsell: true, finalDownsell: true, fromApp: true });
    expect(await view(app, last)).toMatchObject({ total: 2820, compareAtPrice: 4700 });
    expect(await check(app, last)).toBe(true);
    await app.pay(url);
    expect((await app.saleOf(url)).payment).toMatchObject({ status: 'paid' });
    expect((await app.lookup()).ownedProductIds).toContain(app.ids.post);
  });

  // Once the order is settled the pass says where to go back and with which notice, and nothing
  // of the purchase: no email, no product, no amount.
  it.each([
    ['paid', 'paid', ({ app, url }) => app.pay(url)],
    ['held for review', 'pending', ({ app, url }) => app.pay(url, { amount: 100 })],
    ['out of time', 'ended', ({ app, sessionId }) => sendWebhook(app.t, stripeEvent('checkout.session.expired', { id: sessionId, payment_status: 'unpaid' }))],
    ['refunded', 'ended', async ({ app, url, sessionId }) => { await app.pay(url); await app.refund(sessionId); }],
  ])('only tells where to go back once the order is %s', async (_name, status, settle) => {
    const purchase = await opened();
    const { app, pass, back } = purchase;
    await settle(purchase);
    expect(await view(app, pass)).toEqual({ status, ...back });
    expect(await session(app, pass)).toBeNull();
    expect(await check(app, pass)).toBe(false);
  });

  it('tells nothing for a pass that is not one', async () => {
    const { app, parentSession } = await opened();
    // The attempt of an ordinary checkout, open or paid, and of an ordinary post-purchase.
    const attemptId = crypto.randomUUID(), postAttempt = crypto.randomUUID();
    await startCheckout(app.t, { subdomain: 'fitness', attemptId, elements: true });
    await app.t.action(api.checkout.startPostPurchase, { parentSessionId: parentSession, attemptId: postAttempt, via: 'path', elements: true });
    const paidAttempt = (await app.saleOf(parentSession)).order.attemptId;
    for (const other of [attemptId, postAttempt, paidAttempt, crypto.randomUUID(), '', 'x'.repeat(5000)]) {
      expect(await view(app, other)).toBeNull();
      expect(await session(app, other)).toBeNull();
      expect(await check(app, other)).toBe(false);
    }
  });

  // What the form asks right before charging. Each case changes something after the pass was
  // issued: the charge it was issued for must not be made.
  it.each([
    ['the price of the product changed', ({ app }) => app.admin.mutation(api.stores.setPrices, { id: app.storeId, prices: repriced(app.prices, app.ids.section, { price: 2499 }) })],
    ['the market has no price for it any more', ({ app }) => app.admin.mutation(api.stores.setPrices, { id: app.storeId, prices: app.prices.filter(entry => entry.productId !== app.ids.section) })],
    ['the market was paused', ({ app }) => app.admin.mutation(api.stores.setStatus, { id: app.storeId, status: 'draft' })],
    ['the buyer got the product another way', ({ app }) => app.buy([app.ids.section])],
    ['another charge for it is in review', async ({ app }) => {
      const { sessionId } = await startCheckout(app.t, { subdomain: 'fitness', upsellProductIds: [app.ids.section] });
      await app.pay(sessionId, { amount: 100 });
    }],
    ['the first purchase was refunded', ({ app, parentSession }) => app.refund(parentSession)],
    ['the buyer made a later first purchase', ({ app }) => app.buy()],
    ['the site lost its payments setup', () => vi.stubEnv('STRIPE_SECRET_KEY', '')],
  ])('stops the charge when %s', async (_name, change) => {
    const purchase = await opened();
    const { app, pass } = purchase;
    expect(await check(app, pass)).toBe(true);
    await change(purchase);
    expect(await check(app, pass)).toBe(false);
    // Nothing was charged or settled by asking.
    expect((await app.saleOf(purchase.url)).order.status).toBe('pending');
  });

  // The pass of the post-purchase product is for the same charge as the offer of the store's
  // page: only the mark of the order keeps the two apart.
  it.each(['section', 'post'])('is of no use in the store\'s own checkout (the pass of the %s)', async product => {
    const { app, parentSession, pass, sessionId, url } = await opened(product);
    const { t, ids } = app;
    const fromApp = async () => JSON.stringify([(await app.saleOf(url)).order, (await app.saleOf(url)).payment]);
    const before = await fromApp();
    const requests = app.stripe.requests.length;
    await expect(startCheckout(t, { subdomain: 'fitness', attemptId: pass })).rejects.toThrow('Esta compra ya fue procesada');
    await expect(startCheckout(t, { subdomain: 'fitness', attemptId: pass, upsellProductIds: [ids.section] })).rejects.toThrow('Esta compra ya fue procesada');
    await expect(t.action(api.checkout.startPostPurchase, { parentSessionId: parentSession, attemptId: pass, via: 'path' })).rejects.toThrow('Esta compra ya fue procesada');
    expect(await t.mutation(api.checkout.setDeliveryEmail, { sessionId, attemptId: pass, email: 'otra@example.com' })).toBe(false);
    await expect(t.action(api.checkout.updateExtras, { sessionId, attemptId: pass, upsellProductIds: [ids.book] })).rejects.toThrow('No se puede modificar esta compra.');
    for (const proof of [pass, parentSession]) {
      expect(await t.action(api.checkout.resumeRedirect, { sessionId, subdomain: 'fitness', proof })).toBeNull();
    }
    expect(await t.mutation(api.checkout.checkPostPurchase, { sessionId, parentSessionId: parentSession })).toBe(false);
    // None of them touched the order, its payment or Stripe.
    expect(await fromApp()).toBe(before);
    expect(app.stripe.requests).toHaveLength(requests);
    expect((await rows(t, 'orders')).filter(order => order.fromApp)).toHaveLength(1);
  });
});

describe('the return from Stripe', () => {
  // Stripe's own account of the session, as the return page has the server read it.
  const stripeSays = ({ order, sessionId }, intent, changes = {}) => {
    const get = vi.fn(async () => Response.json({
      id: sessionId, client_secret: 'secret', client_reference_id: order._id, mode: 'payment', ui_mode: 'elements',
      status: 'open', payment_status: 'unpaid', amount_total: order.total, currency: 'usd', metadata: { orderId: order._id },
      expires_at: Math.floor(Date.now() / 1000) + 1500,
      payment_intent: intent && { id: 'pi_1', amount_received: 0, amount: order.total, currency: 'usd', metadata: { orderId: order._id }, ...intent },
      ...changes,
    }));
    vi.stubGlobal('fetch', get);
    return get;
  };

  it('says paid once the payment is confirmed, without asking Stripe', async () => {
    const purchase = await opened();
    const { app, sessionId, back, url } = purchase;
    await app.pay(url);
    const get = stripeSays(purchase, { status: 'succeeded' });
    expect(await returned(app, sessionId)).toEqual({ status: 'paid', ...back });
    expect(get).not.toHaveBeenCalled();
  });

  it('says failed at once when Stripe confirms the payment was not made, and the pass still works', async () => {
    const purchase = await opened();
    const { app, sessionId, back, url } = purchase;
    const get = stripeSays(purchase, { status: 'requires_payment_method' });
    expect(await returned(app, sessionId)).toEqual({ status: 'failed', ...back });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0][0]).toBe(`https://api.stripe.com/v1/checkout/sessions/${sessionId}?expand[]=payment_intent`);
    expect(get.mock.calls[0][1].method).toBe('GET');
    // A declined card leaves the order open: asking again gives the same pass.
    vi.unstubAllGlobals();
    expect((await app.saleOf(url)).order.status).toBe('pending');
  });

  it.each([
    ['is still confirming it', { status: 'processing' }, {}],
    ['already took it', { status: 'succeeded', amount_received: 1999 }, { status: 'complete', payment_status: 'paid' }],
    ['has no attempt on the session', null, {}],
  ])('says pending while Stripe %s and the webhook has not arrived', async (_name, intent, changes) => {
    const purchase = await opened();
    const get = stripeSays(purchase, intent, changes);
    expect(await returned(purchase.app, purchase.sessionId)).toEqual({ status: 'pending', ...purchase.back });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('says pending when Stripe cannot be asked, and for a charge held for review', async () => {
    const purchase = await opened();
    const { app, sessionId, back, url } = purchase;
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await returned(app, sessionId)).toEqual({ status: 'pending', ...back });
    vi.unstubAllGlobals();
    await app.pay(url, { amount: 100 });
    const get = stripeSays(purchase, { status: 'succeeded' });
    expect(await returned(app, sessionId)).toEqual({ status: 'pending', ...back });
    expect(get).not.toHaveBeenCalled();
  });

  it('says paid when the webhook lands while Stripe is being asked', async () => {
    const purchase = await opened();
    const { app, sessionId, back, url } = purchase;
    const stripe = globalThis.fetch;
    vi.stubGlobal('fetch', async (target, init) => {
      if (!String(target).includes('expand')) return stripe(target, init);
      vi.stubGlobal('fetch', stripe);
      await app.pay(url);
      return Response.json({});
    });
    expect(await returned(app, sessionId)).toEqual({ status: 'paid', ...back });
  });

  it('says failed for a session that ran out, and nothing for a session that is not of the app', async () => {
    const purchase = await opened();
    const { app, parentSession, sessionId, back } = purchase;
    const post = await app.startPost(parentSession);
    for (const other of [parentSession, post.sessionId, 'cs_test_999', 'no-es-una-sesion', '']) expect(await returned(app, other)).toBeNull();
    await sendWebhook(app.t, stripeEvent('checkout.session.expired', { id: sessionId, payment_status: 'unpaid' }));
    const get = stripeSays(purchase, { status: 'requires_payment_method' });
    expect(await returned(app, sessionId)).toEqual({ status: 'failed', ...back });
    expect(get).not.toHaveBeenCalled();
  });
});
