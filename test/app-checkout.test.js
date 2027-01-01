import { describe, it, expect, vi } from 'vitest';
import { api } from './api';
import { advance, mockDiscord, rows, sendWebhook, stripeEvent } from './helpers';
import { repriced } from './campaign-fixture';
import { appEnv, appOffer, APP_URL, SITE, KEY, CHECKOUT, STATUS, EMAIL } from './app-checkout-fixture';

appEnv();

it('distinguishes the main downsell from a discounted purchase in the app on Discord', async () => {
  const app = await appOffer();
  const hook = 'https://discord.example/webhook';
  vi.stubEnv('DISCORD_SALE_BOT_URL', hook);
  const discord = mockDiscord(hook);
  vi.useFakeTimers();
  const sessionId = await app.buy([], { downsell: true });
  await app.t.mutation(api.post_purchase.spin, { sessionId });
  await app.buyFromApp(app.ids.post);
  await app.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(discord.messages.map(message => message.embeds[0].fields.find(field => field.name === 'Origen')?.value)).toEqual(['Downsell', 'App']);
});

// What the app is answered about each product of the fixture: `url` is a pass, `owned` that the
// buyer already has it, anything else the refusal.
const every = answer => ({ main: answer, bonus: answer, section: answer, book: answer, unpriced: answer, post: answer, foreign: answer, unknown: answer });
// Someone who bought the app and nothing else.
const BOUGHT = { main: 'owned', bonus: 'owned', section: 'url', book: 'url', unpriced: 'not_available', post: 'url', foreign: 'not_available', unknown: 'not_available' };
const UNSOLD = { ...every('not_available'), main: 'owned', bonus: 'owned' };

// Asks for the pass of every product and checks the list the app was given said the same: a
// product is in `purchasable` exactly when its pass is an address. Returns that list.
async function agree(app, expected) {
  const listed = await app.lookup();
  const answers = {};
  for (const [name, productId] of Object.entries({ ...app.ids, unknown: 'no-es-un-id' })) {
    const { status, body } = await app.pass(productId);
    answers[name] = body.url ? 'url' : body.owned ? 'owned' : body.error;
    expect(status, name).toBe(body.error ? STATUS[body.error] : 200);
    expect(listed.purchasable.some(item => item.productId === productId), name).toBe(Boolean(body.url));
  }
  expect(answers).toEqual(expected);
  // Nothing someone has is offered to them, and asking for passes changed nothing of the answer.
  expect(listed.purchasable.filter(item => listed.ownedProductIds.includes(item.productId))).toEqual([]);
  expect(await app.lookup()).toEqual(listed);
  return listed;
}
const prices = (app, listed) => Object.fromEntries(listed.purchasable.map(item =>
  [Object.keys(app.ids).find(name => app.ids[name] === item.productId), [item.price, item.currency]]));
const statusOf = async (app, reference) => (await app.saleOf(reference)).order.status;

// Each case leaves Ana in a situation and says what every product answers. A case that returns
// a function also checks something of its own on the list.
const CASES = [
  // What the market sells (A2).
  ['bought the app and nothing else', {}, async app => {
    await app.buy();
    return [BOUGHT, listed => expect(prices(app, listed)).toEqual({ section: [19.99, 'USD'], book: [9, 'USD'], post: [47, 'USD'] })];
  }],
  ['bought nothing', {}, async () => [every('not_eligible')]],
  ['bought it with another address', {}, async app => {
    const { order } = await app.saleOf(await app.buy());
    await app.t.run(ctx => ctx.db.patch(order._id, { buyer: { email: 'otra@example.com', name: 'Otra' }, buyerEmailKey: 'otra@example.com' }));
    return [every('not_eligible')];
  }],
  ['bought an app whose offer switched the post-purchase product off', {}, async app => {
    await app.buy();
    await app.admin.mutation(api.offers.update, { id: app.offerId, postPurchase: { enabled: false } });
    return [{ ...BOUGHT, post: 'not_available' }];
  }],
  ['bought in a market that has no price for the post-purchase product', {}, async app => {
    await app.buy();
    await app.admin.mutation(api.stores.setPrices, { id: app.storeId, prices: app.prices.filter(entry => entry.productId !== app.ids.post) });
    return [{ ...BOUGHT, post: 'not_available' }];
  }],
  ['bought an offer whose main product is not an app', { main: { key: 'main', name: 'Ebook', price: 2700 } }, async app => {
    await app.buy();
    return [UNSOLD, listed => expect(listed).toMatchObject({ purchasable: [], ownedProductIds: expect.arrayContaining([app.ids.main]) })];
  }],
  ['bought in a market that was paused since', {}, async app => {
    await app.buy();
    await app.admin.mutation(api.stores.setStatus, { id: app.storeId, status: 'draft' });
    return [UNSOLD];
  }],
  ['bought an app on a site without payments set up', {}, async app => {
    await app.buy();
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    return [every('not_configured')];
  }],

  // Who can buy (A5). Only a first purchase that is still paid makes someone a buyer of the app.
  ['had the app refunded and kept the access', {}, async app => {
    await app.refund(await app.buy());
    return [every('not_eligible'), listed => expect(listed.ownedProductIds).toHaveLength(2)];
  }],
  ['had the app refunded before it delivered', {}, async app => {
    const session = await app.buy();
    await app.refund(session);
    await app.neverDelivered(session);
    return [every('not_eligible'), listed => expect(listed.ownedProductIds).toEqual([])];
  }],
  ['lost the app to a dispute', {}, async app => {
    await app.lose(await app.buy());
    return [every('not_eligible')];
  }],
  ['had part of the app refunded', {}, async app => {
    const session = await app.buy();
    await sendWebhook(app.t, stripeEvent('charge.refunded', { payment_intent: `pi_${session}`, refunded: false, amount_refunded: 500, currency: 'usd' }));
    expect(await statusOf(app, session)).toBe('paid');
    return [BOUGHT];
  }],
  ['bought the app twice and had the later one refunded', {}, async app => {
    await app.buy();
    await app.refund(await app.buy());
    return [BOUGHT];
  }],

  // What they already have, in the order the checks run.
  ['added an extra at the checkout', {}, async app => {
    await app.buy([app.ids.section]);
    return [{ ...BOUGHT, section: 'owned' }];
  }],
  ['bought an extra from the app', {}, async app => {
    await app.buy();
    await app.buyFromApp(app.ids.section);
    return [{ ...BOUGHT, section: 'owned' }];
  }],
  ['bought two extras from the app, one after the other', {}, async app => {
    await app.buy();
    await app.buyFromApp(app.ids.section);
    await app.buyFromApp(app.ids.book);
    expect((await rows(app.t, 'orders')).map(order => [order.status, Boolean(order.fromApp), order.items.map(item => item.role)]))
      .toEqual([['paid', false, ['main', 'bonus']], ['paid', true, ['upsell']], ['paid', true, ['upsell']]]);
    return [{ ...BOUGHT, section: 'owned', book: 'owned' }];
  }],
  ['bought an extra from the app and then the post-purchase product', {}, async app => {
    await app.buy();
    await app.buyFromApp(app.ids.book);
    await app.buyFromApp(app.ids.post);
    return [{ ...BOUGHT, book: 'owned', post: 'owned' }];
  }],
  ['took the post-purchase offer on the page of the purchase', {}, async app => {
    const { sessionId } = await app.startPost(await app.buy());
    await app.pay(sessionId);
    return [{ ...BOUGHT, post: 'owned' }];
  }],
  ['had an extra bought from the app refunded and kept the access', {}, async app => {
    await app.buy();
    const url = await app.buyFromApp(app.ids.section);
    await app.refund((await app.saleOf(url)).payment.stripeCheckoutSessionId);
    expect(await statusOf(app, url)).toBe('refunded');
    return [{ ...BOUGHT, section: 'owned' }];
  }],
  ['had an extra bought from the app refunded before it delivered', {}, async app => {
    await app.buy();
    const url = await app.buyFromApp(app.ids.section);
    await app.refund((await app.saleOf(url)).payment.stripeCheckoutSessionId);
    await app.neverDelivered(url);
    return [BOUGHT, async () => {
      // They buy it again, and this time it stays paid.
      const again = await app.buyFromApp(app.ids.section);
      expect(again).not.toBe(url);
      expect(await statusOf(app, again)).toBe('paid');
      expect((await app.lookup()).ownedProductIds).toContain(app.ids.section);
    }];
  }],
  ['had the post-purchase product refunded before it delivered', {}, async app => {
    const { sessionId } = await app.startPost(await app.buy());
    await app.pay(sessionId);
    await app.refund(sessionId);
    await app.neverDelivered(sessionId);
    return [{ ...BOUGHT, post: 'not_available' }];
  }],
  ['has a charge for an extra held for review', {}, async app => {
    await app.buy();
    const { body } = await app.pass(app.ids.section);
    await app.pay(body.url, { amount: 100 });
    expect(await statusOf(app, body.url)).toBe('needs_review');
    return [{ ...BOUGHT, section: 'pending_review' }];
  }],
  ['has a charge for the post-purchase product held for review', {}, async app => {
    const { sessionId } = await app.startPost(await app.buy());
    await app.pay(sessionId, { amount: 100 });
    return [{ ...BOUGHT, post: 'pending_review' }];
  }],
  ['owns an extra the market has no price for any more', {}, async app => {
    await app.buy([app.ids.book]);
    await app.admin.mutation(api.stores.setPrices, { id: app.storeId, prices: app.prices.filter(entry => entry.productId !== app.ids.book) });
    return [{ ...BOUGHT, book: 'owned' }];
  }],
  ['owns the post-purchase product of an offer that switched it off', {}, async app => {
    await app.buy();
    await app.buyFromApp(app.ids.post);
    await app.admin.mutation(api.offers.update, { id: app.offerId, postPurchase: { enabled: false } });
    return [{ ...BOUGHT, post: 'owned' }];
  }],
  ['owns an extra of a market that was paused since', {}, async app => {
    await app.buy([app.ids.section]);
    await app.admin.mutation(api.stores.setStatus, { id: app.storeId, status: 'draft' });
    return [{ ...UNSOLD, section: 'owned' }];
  }],

  // The currency of the first purchase.
  ['paid in pesos', {}, async app => {
    await app.rates();
    await app.buy([], { currency: 'MXN' });
    // Each price at the day's rate, rounded down to a whole peso.
    return [BOUGHT, listed => expect(prices(app, listed)).toEqual({ section: [397, 'MXN'], book: [178, 'MXN'], post: [934, 'MXN'] })];
  }],
  ['paid in yen, which have no decimals', {}, async app => {
    await app.rates();
    await app.buy([], { currency: 'JPY' });
    return [BOUGHT, listed => expect(prices(app, listed)).toEqual({ section: [3104, 'JPY'], book: [1397, 'JPY'], post: [7299, 'JPY'] })];
  }],
  ['paid in pesos and there is no rate of the day any more', {}, async app => {
    await app.rates();
    await app.buy([app.ids.book], { currency: 'MXN' });
    await app.rates(Date.now() - 30 * 24 * 3600_000);
    return [{ ...BOUGHT, book: 'owned', section: 'currency_unavailable', post: 'currency_unavailable' }, listed => expect(listed.purchasable).toEqual([])];
  }],
];

describe('what the app of an offer can sell a buyer', () => {
  it.each(CASES)('answers the same in the list and in the pass to someone who %s', async (_name, options, situation) => {
    const app = await appOffer(options);
    const [expected, also] = await situation(app);
    const listed = await agree(app, expected);
    await also?.(listed);
  });

  it('shows a product until it is paid and then lists it as owned, with calls to the server alone', async () => {
    const app = await appOffer();
    const { ids } = app;
    await app.buy();
    const before = await app.lookup();
    expect(before.ownedProductIds.sort()).toEqual([ids.main, ids.bonus].sort());
    expect(before.purchasable).toEqual([
      { productId: ids.section, price: 19.99, currency: 'USD' }, { productId: ids.book, price: 9, currency: 'USD' }, { productId: ids.post, price: 47, currency: 'USD' },
    ]);
    const { body } = await app.pass(ids.section);
    // An open pass is neither owned nor a reason to stop offering the product.
    expect(await app.lookup()).toEqual(before);
    await app.pay(body.url);
    const after = await app.lookup();
    expect(after.ownedProductIds.sort()).toEqual([ids.main, ids.bonus, ids.section].sort());
    expect(after.purchasable.map(item => item.productId)).toEqual([ids.book, ids.post]);
    expect(await app.pass(ids.section)).toEqual({ status: 200, body: { owned: true } });
    // One add-on never lets anyone else in, nor the buyer into another one.
    expect(await app.lookup('otra@example.com')).toEqual({ ownedProductIds: [], purchasable: [] });
  });

  it('reads the list without creating orders or sessions and without asking Stripe', async () => {
    const app = await appOffer();
    await app.buy();
    const saved = async () => [await rows(app.t, 'orders'), await rows(app.t, 'transactions'), app.stripe.requests.length];
    const before = await saved();
    for (let i = 0; i < 3; i++) await app.lookup();
    expect(await saved()).toEqual(before);
  });

  it('sells at the prices, the language and the discount of the market of the first purchase', async () => {
    const app = await appOffer();
    const { t, admin, ids, offerId } = app;
    const spanish = await admin.mutation(api.stores.create, { offerId, language: 'es', status: 'active', subdomain: 'fitness-es',
      prices: repriced(app.prices, ids.section, { price: 1499, reference: undefined }).filter(entry => entry.productId !== ids.book) });
    await admin.mutation(api.stores.setDirectCheckout, { id: spanish, enabled: true });
    const session = await app.buy([], { subdomain: 'fitness-es' });
    // The PDF has no price there; the section costs something else.
    expect((await app.lookup()).purchasable).toEqual([{ productId: ids.section, price: 14.99, currency: 'USD' }, { productId: ids.post, price: 47, currency: 'USD' }]);
    expect((await app.pass(ids.book)).body).toEqual({ error: 'not_available' });
    // The wheel of her purchase unlocked the post-purchase discount: that is her price.
    await t.mutation(api.post_purchase.spin, { sessionId: session });
    expect((await app.lookup()).purchasable[1]).toEqual({ productId: ids.post, price: 32.9, currency: 'USD' });
    const { body } = await app.pass(ids.post);
    expect((await app.saleOf(body.url)).order).toMatchObject({ storeId: spanish, storeLanguage: 'es', total: 3290, downsell: true, fromApp: true });
    expect(app.stripe.requests.at(-1).body).toMatchObject({ locale: 'es', 'line_items[0][price_data][unit_amount]': '3290' });
  });
});

describe('the pass of a product', () => {
  it('is the address of the payment page, with the pass in its fragment alone', async () => {
    vi.spyOn(console, 'error'); vi.spyOn(console, 'log'); vi.spyOn(console, 'warn');
    const app = await appOffer();
    const { ids } = app;
    const parentSession = await app.buy([], { country: 'MX', attribution: { source: 'meta', campaign: 'verano' } });
    const created = app.stripe.requests.length;
    const { status, body } = await app.pass(ids.section);
    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'url']);
    const url = new URL(body.url);
    expect([url.origin, url.pathname, url.search]).toEqual([SITE, '/app-checkout', '']);
    const pass = url.hash.slice(1);
    expect(pass).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    // A child of her purchase, in its currency, with its country and campaign.
    const parent = (await app.saleOf(parentSession)).order;
    const { order, payment } = await app.saleOf(body.url);
    expect(order).toMatchObject({
      parentOrderId: parent._id, fromApp: true, attemptId: pass, status: 'pending', storeId: app.storeId, offerId: app.offerId,
      currency: 'USD', total: 1999, country: 'MX', origin: 'direct', attribution: parent.attribution,
      items: [{ productId: ids.section, name: 'Calculadora', role: 'upsell', price: 1999 }],
    });
    expect(parent.attribution).toEqual({ source: 'meta', campaign: 'verano' });
    expect(order.buyer).toBeUndefined();
    // The page stops a minute before the Stripe session does.
    expect(body.expiresAt).toBe(payment.stripeSessionExpiresAt - 60_000);
    expect(body.expiresAt).toBeGreaterThan(Date.now() + 25 * 60_000);

    // One Stripe session: a Payment Element for card and Link, with her email, that returns to this site.
    expect(app.stripe.requests).toHaveLength(created + 1);
    const sent = app.stripe.requests.at(-1).body;
    expect(sent).toMatchObject({
      ui_mode: 'elements', mode: 'payment', 'allowed_payment_method_types[0]': 'card', 'allowed_payment_method_types[1]': 'link', customer_email: 'Ana@Example.com',
      return_url: `${SITE}/app-checkout/return?session_id={CHECKOUT_SESSION_ID}`, client_reference_id: order._id,
      'line_items[0][price_data][unit_amount]': '1999', 'line_items[0][price_data][product_data][name]': 'Calculadora',
      'metadata[utm_campaign]': 'verano',
    });
    expect(Object.keys(sent).filter(field => /name_collection|saved_payment|customer_creation|line_items\[1\]|allowed_payment_method_types\[2\]/.test(field))).toEqual([]);
    // The sessions of the store's own pages take every method, as before.
    expect(app.stripe.requests.slice(0, created).some(request => 'allowed_payment_method_types[0]' in request.body)).toBe(false);

    // The pass is written nowhere: not in a log, not in what Stripe is sent.
    const written = JSON.stringify([console.error.mock.calls, console.log.mock.calls, console.warn.mock.calls, app.stripe.requests]);
    expect(written).not.toContain(pass);
  });

  it('shares one order between passes while its charge stands, and opens another when the price changes', async () => {
    const app = await appOffer();
    const { t, admin, ids } = app;
    await app.buy();
    const first = (await app.pass(ids.section)).body;
    const sessions = () => app.stripe.requests.filter(request => request.method === 'POST' && request.url.endsWith('/checkout/sessions')).length;
    const opened = sessions();
    // The same pass again, from any number of clicks: one order and one Stripe session.
    const [second, third] = await Promise.all([app.pass(ids.section), app.pass(ids.section)]);
    expect([second.body, third.body]).toEqual([first, first]);
    expect(sessions()).toBe(opened);
    // Another product is another order.
    const book = (await app.pass(ids.book)).body;
    expect(book.url).not.toBe(first.url);
    expect((await rows(t, 'orders')).filter(order => order.fromApp)).toHaveLength(2);

    await admin.mutation(api.stores.setPrices, { id: app.storeId, prices: repriced(app.prices, ids.section, { price: 2499 }) });
    const repricedPass = (await app.pass(ids.section)).body;
    expect(repricedPass.url).not.toBe(first.url);
    expect((await app.saleOf(repricedPass.url)).order.total).toBe(2499);
    expect((await app.pass(ids.section)).body).toEqual(repricedPass);
    // The order of the old price can no longer be charged (see the page's check).
    expect(await t.mutation(api.app_checkout.check, { pass: app.passOf(first.url) })).toBe(false);
    expect(await t.mutation(api.app_checkout.check, { pass: app.passOf(repricedPass.url) })).toBe(true);
  });

  it('never shares an order with the post-purchase offer of the store\'s page, for the same product at the same price', async () => {
    const app = await appOffer();
    const { t, ids } = app;
    const parentSession = await app.buy();
    // She opened the offer on the page and left it there.
    const onPage = await app.startPost(parentSession);
    const fromApp = (await app.pass(ids.post)).body;
    const { order } = await app.saleOf(fromApp.url);
    expect(order).toMatchObject({ fromApp: true, total: onPage.total, status: 'pending' });
    expect(order._id).not.toBe(onPage.orderId);
    // And the page, opened again, goes back to its own attempt, not to the order of the app.
    const again = await app.startPost(parentSession);
    expect(again.orderId).toBe(onPage.orderId);
    expect((await rows(t, 'orders')).map(row => Boolean(row.fromApp))).toEqual([false, false, true]);
  });

  it('opens a new order once the session of the last one ran out', async () => {
    const app = await appOffer();
    const { t, ids } = app;
    await app.buy();
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = (await app.pass(ids.section)).body;
    vi.setSystemTime(first.expiresAt - 30_000);
    const second = (await app.pass(ids.section)).body;
    expect(second.url).not.toBe(first.url);
    expect(second.expiresAt).toBeGreaterThan(first.expiresAt);
    // Out of time, the first pass opens no payment form and no Stripe session.
    vi.setSystemTime(first.expiresAt);
    expect(await t.query(api.app_checkout.view, { pass: app.passOf(first.url) })).toEqual({ status: 'ended', appUrl: APP_URL, productId: ids.section });
    expect(await t.action(api.app_checkout.session, { pass: app.passOf(first.url) })).toBeNull();
    expect(await t.mutation(api.app_checkout.check, { pass: app.passOf(first.url) })).toBe(false);
    expect((await t.query(api.app_checkout.view, { pass: app.passOf(second.url) })).status).toBe('open');
  });

  it('recovers on the next request when Stripe failed to open the session', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = await appOffer();
    const { t, ids } = app;
    await app.buy();
    // Stripe fails the next new key, and replays that failure for the key from then on.
    const stripe = globalThis.fetch;
    let failed;
    vi.stubGlobal('fetch', async (url, init) => {
      const key = String(url).endsWith('/checkout/sessions') && init.headers['Idempotency-Key'];
      if (key && (failed ??= key) === key) return Response.json({ error: { type: 'api_error' } }, { status: 500 });
      return stripe(url, init);
    });
    expect(await app.pass(ids.section)).toEqual({ status: 500, body: { error: 'unavailable' } });
    const [order] = (await rows(t, 'orders')).filter(row => row.fromApp);
    const { status, body } = await app.pass(ids.section);
    expect(status).toBe(200);
    // The same order, now with a session.
    expect(app.passOf(body.url)).toBe(order.attemptId);
    expect((await rows(t, 'orders')).filter(row => row.fromApp)).toHaveLength(1);
    expect((await app.saleOf(body.url)).payment.stripeCheckoutSessionId).toMatch(/^cs_test_/);
    expect(JSON.stringify(console.error.mock.calls)).not.toContain(order.attemptId);
  });

  it('refuses a currency it cannot charge in without creating anything', async () => {
    const app = await appOffer();
    await app.rates();
    await app.buy([], { currency: 'MXN' });
    const open = (await app.pass(app.ids.section)).body;
    expect((await app.saleOf(open.url)).order).toMatchObject({ currency: 'MXN', total: 39700, base: { amount: 1999, currency: 'USD', rate: 19.8847 } });
    await app.rates(Date.now() - 30 * 24 * 3600_000);
    const saved = async () => [await rows(app.t, 'orders'), await rows(app.t, 'transactions'), app.stripe.requests.length];
    const before = await saved();
    expect(await app.pass(app.ids.book)).toEqual({ status: 409, body: { error: 'currency_unavailable' } });
    // The pass of the section is not handed out again, and its order cannot be charged.
    expect(await app.pass(app.ids.section)).toEqual({ status: 409, body: { error: 'currency_unavailable' } });
    expect(await saved()).toEqual(before);
    expect(await app.t.mutation(api.app_checkout.check, { pass: app.passOf(open.url) })).toBe(false);
  });

  it('holds a second payment of something already bought, and never the purchases that are not', async () => {
    const app = await appOffer();
    const { t, admin, ids } = app;
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
    vi.useFakeTimers();
    const parentSession = await app.buy();
    // She takes the post-purchase offer on its page: an extra from the app is another thing.
    await app.pay((await app.startPost(parentSession)).sessionId);
    const first = (await app.pass(ids.section)).body;
    await admin.mutation(api.stores.setPrices, { id: app.storeId, prices: repriced(app.prices, ids.section, { price: 2499 }) });
    const second = (await app.pass(ids.section)).body;
    await app.pay(first.url);
    expect(await statusOf(app, first.url)).toBe('paid');
    // Two passes of the same product were open: the second payment is not delivered.
    await app.pay(second.url);
    expect((await app.saleOf(second.url)).payment).toMatchObject({ status: 'needs_review', reviewReason: 'duplicate' });
    await advance(t, 1);
    const alert = app.resend.emails.at(-1).body;
    expect(alert.subject).toBe('Revisar cobro en Fitness');
    expect(alert.text).toContain('por una compra desde la app de un producto que este comprador ya tenía');
    expect(alert.text).not.toContain('post-compra');
    // The post-purchase product bought twice, once on each side, is held too.
    const other = await appOffer();
    const session = await other.buy();
    const pass = (await other.pass(other.ids.post)).body;
    await other.pay((await other.startPost(session)).sessionId);
    await other.pay(pass.url);
    expect((await other.saleOf(pass.url)).payment).toMatchObject({ status: 'needs_review', reviewReason: 'duplicate' });
  });
});

describe('POST /api/apps/checkout', () => {
  it('takes the key of the deployment alone, and asks for the offer, the product and the email', async () => {
    const app = await appOffer();
    const { offerId, ids } = app;
    await app.buy();
    const body = { offerId, productId: ids.section, email: EMAIL };
    for (const wrong of ['otra-clave', KEY.toUpperCase(), `${KEY}0`]) {
      expect(await app.request(CHECKOUT, body, wrong)).toEqual({ status: 401, body: { error: 'unauthorized' } });
    }
    // Without a key in the deployment nobody sells, whatever they send.
    vi.stubEnv('ORDER_LOOKUP_API_KEY', '');
    for (const any of [KEY, 'otra-clave']) {
      expect(await app.request(CHECKOUT, body, any)).toEqual({ status: 503, body: { error: 'not_configured' } });
    }
    vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
    for (const invalid of [{ offerId, email: EMAIL }, { offerId, productId: '', email: EMAIL }, { offerId, productId: 42, email: EMAIL },
      { offerId, productId: ids.section }, { offerId, productId: ids.section, email: '' }, { offerId, productId: ids.section, email: `${'a'.repeat(320)}@b.co` }]) {
      expect(await app.request(CHECKOUT, invalid)).toEqual({ status: 400, body: { error: 'invalid_request' } });
    }
    expect((await rows(app.t, 'orders')).filter(order => order.fromApp)).toEqual([]);
    const response = await app.t.fetch(CHECKOUT, { method: 'POST', headers: { Authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((await response.json()).url).toContain('#');
    // An address that never bought is told so, whatever it asks for.
    expect(await app.pass(ids.section, 'nadie@example.com')).toEqual({ status: 403, body: { error: 'not_eligible' } });
    expect(await app.pass('no-es-un-id', 'nadie@example.com')).toEqual({ status: 403, body: { error: 'not_eligible' } });
  });
});
