import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { campaign, campaignEnv, paidSession, repriced, start } from './campaign-fixture';
import { mockStripe, rows, sendWebhook, stripeEvent } from './helpers';
import { quickPostPurchaseQuote } from '../convex/lib/post_purchase';

campaignEnv();
afterEach(() => vi.useRealTimers());

// No public API or test backdoor. Stand in for the original, private, verified visit.
async function purchase({ delay = 0, eventFields = {} } = {}) {
  const fixture = await campaign();
  const { t, admin, offerId } = fixture;
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 30 } });
  const stripe = mockStripe();
  vi.useFakeTimers({ toFake: ['Date'] });
  const { orderId, sessionId, total } = await start(t);
  const created = Math.floor(Date.now() / 1000);
  const event = { ...paidSession(sessionId, total), livemode: false, created, ...eventFields };
  vi.setSystemTime(Date.now() + delay);
  expect((await sendWebhook(t, event)).status).toBe(200);
  const grant = { orderId, paymentIntentId: event.data.object.payment_intent,
    visit: crypto.randomUUID(), consentVersion: 'test' };
  const check = (quote, visit = grant.visit, permission = grant, receipt = sessionId) =>
    t.run(ctx => quickPostPurchaseQuote(ctx, permission, visit, receipt, quote));
  return { ...fixture, stripe, check, event, grant, sessionId, created };
}

it('separates the test grant from receipt, email, other visits and other purchases', async () => {
  const { t, grant, sessionId, check, stripe } = await purchase();
  const preview = await check();
  expect(preview.state).toBe('preview');
  for (const proof of [null, '', sessionId, grant.orderId, 'buyer@example.com', crypto.randomUUID()]) {
    expect(await check(preview.quote, proof)).toBeNull();
  }
  for (const permission of [null, { ...grant, consentVersion: '' },
    { ...grant, paymentIntentId: 'pi_other' }, { ...grant, orderId: 'other' }]) {
    expect(await check(preview.quote, grant.visit, permission)).toBeNull();
  }
  expect(await check(preview.quote, grant.visit, grant, 'cs_live_1')).toBeNull();
  const delivery = await t.query(api.storefront.getDelivery, { sessionId });
  expect(JSON.stringify(delivery)).not.toContain(grant.visit);
  expect(delivery.postPurchaseOffer.resumePayment).toBe(false);
  expect(stripe.requests).toHaveLength(1);
  expect(await rows(t, 'orders')).toHaveLength(1);
});

it('uses signed event time even with a late webhook, another delivery and an open quote', async () => {
  const { t, check, event, created } = await purchase({ delay: 12 * 60_000 });
  const deadline = (created + 1800) * 1000;
  const [tx] = await rows(t, 'transactions');
  expect(tx.stripePaidEventAt).toBe(created * 1000);
  expect(tx.paidAt).toBeGreaterThanOrEqual(tx.stripePaidEventAt + 12 * 60_000);
  vi.setSystemTime(deadline - 60_000);
  const { quote, expiresAt } = await check();
  expect(expiresAt).toBe(deadline);
  await sendWebhook(t, event);
  await sendWebhook(t, { ...event, id: 'evt_later', created: created + 1700 });
  vi.setSystemTime(deadline - 1);
  expect((await check(quote)).state).toBe('accepted');
  vi.setSystemTime(deadline);
  expect(await check(quote)).toBeNull();
  expect(await check()).toBeNull();
});

it.each([{ created: undefined }, { created: 0 }, { created: 9_000_000_000 }])(
  'keeps a normal receipt without opening the window for %o', async eventFields => {
    const { check, t, sessionId } = await purchase({ eventFields });
    expect(await check()).toBeNull();
    expect((await t.query(api.storefront.getDelivery, { sessionId })).status).toBe('paid');
  });

// The code never asks which Stripe mode it runs in: the keys of each environment decide.
it('opens the same window for a live payment as for a test one', async () => {
  const { check } = await purchase({ eventFields: { livemode: true } });
  expect((await check()).state).toBe('preview');
});

it('a first notification already 30 minutes late never opens a new window', async () => {
  const { check } = await purchase({ delay: 30 * 60_000 });
  expect(await check()).toBeNull();
});

it('rejects stale product, stage, price and currency, including a spin in another view', async () => {
  const { t, check, stripe, sessionId, ids, admin, storeId, prices, offerId } = await purchase();
  const { quote } = await check();
  expect(quote).toEqual({ productId: ids.post, currency: 'USD', total: 4700, stage: 'offer' });
  for (const patch of [{ productId: ids.other }, { currency: 'EUR' }, { total: 1 }, { stage: 'downsell' }]) {
    expect((await check({ ...quote, ...patch })).state).toBe('changed');
  }
  await t.mutation(api.post_purchase.spin, { sessionId });
  const changed = await check(quote);
  expect(changed).toMatchObject({ state: 'changed', quote: { stage: 'downsell', total: 3290 } });
  expect((await check(changed.quote)).state).toBe('accepted');
  await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.post, { price: 3000 }) });
  expect(await check(changed.quote)).toMatchObject({ state: 'changed', quote: { total: 2100 } });
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
  expect(await check(changed.quote)).toBeNull();
  expect(stripe.requests).toHaveLength(1);
});

it('removes eligibility on refund, even when a quote was already displayed', async () => {
  const { check, t, grant } = await purchase();
  const { quote } = await check();
  await sendWebhook(t, stripeEvent('charge.refunded', {
    payment_intent: grant.paymentIntentId, currency: 'usd', refunded: true, amount_refunded: 2700,
  }));
  expect(await check(quote)).toBeNull();
});

async function oneClick({ consent = true, enabled = true } = {}) {
  const fixture = await campaign();
  const { t, admin, offerId } = fixture;
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 30 } });
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', enabled ? 'true' : '');
  vi.useFakeTimers({ toFake: ['Date'] });
  const stripe = mockStripe();
  const base = { subdomain: 'inversion', elements: true, emailOnly: true, oneClick: true,
    via: 'path', attemptId: crypto.randomUUID(), upsellProductIds: [] };
  const parent = await t.action(api.checkout.start, base);
  const { sessionId, orderId, cardVisit, total } = parent;
  if (!enabled) return { stripe, parent };
  const proof = { parentSessionId: sessionId, visit: cardVisit };
  expect(cardVisit).toBeTruthy();
  const delivery = { sessionId, attemptId: base.attemptId, email: 'ana@example.com' };
  expect(await t.mutation(api.checkout.setDeliveryEmail, { ...delivery, visit: 'other', saveCard: true })).toBe(false);
  expect(await t.mutation(api.checkout.setDeliveryEmail, { ...delivery, visit: cardVisit, saveCard: consent })).toBe(true);
  const created = Math.floor(Date.now() / 1000);
  await sendWebhook(t, { ...paidSession(sessionId, total), created, livemode: false });
  const method = { type: 'card', livemode: false, id: 'pm_card', customer: 'cus_parent', card: { brand: 'visa', last4: '4242' } };
  const main = { id: sessionId, livemode: false, mode: 'payment', ui_mode: 'elements', customer: 'cus_parent',
    currency: 'usd', status: 'complete', payment_status: 'paid', amount_total: total, client_reference_id: orderId,
    saved_payment_method_options: { payment_method_save: 'enabled' },
    payment_intent: { id: 'pi_' + sessionId, metadata: { orderId }, amount_received: total,
      status: 'succeeded', currency: 'usd', livemode: false, customer: 'cus_parent', payment_method: method } };
  const fetch = globalThis.fetch;
  const external = vi.fn(async (url, init) => {
    if (url.endsWith(sessionId + '?expand[]=payment_intent.payment_method')) return Response.json(main);
    return fetch(url, init);
  });
  vi.stubGlobal('fetch', external);
  const preview = () => t.action(api.quick_checkout.preview, proof);
  const post = { parentSessionId: sessionId, elements: true, via: 'path', attemptId: crypto.randomUUID() };
  const open = (displayed, overrides = {}) => t.action(api.checkout.startPostPurchase, { ...post,
    downsell: displayed.stage === 'downsell', quick: { visit: cardVisit, displayed }, ...overrides });
  const authorize = (child, displayed) => t.action(api.quick_checkout.authorize, { ...proof, childSessionId: child.sessionId, displayed });
  return { ...fixture, main, method, stripe, external, proof, preview, open, post, parent, authorize, created };
}

it('leaves Checkout unchanged without the test flag and rejects a withheld consent before contacting Stripe', async () => {
  const off = await oneClick({ enabled: false });
  expect(off.parent.cardVisit).toBeUndefined();
  expect(off.stripe.requests[0].body.customer_creation).toBeUndefined();
  const { preview, external } = await oneClick({ consent: false });
  expect(await preview()).toBeNull();
  expect(external).not.toHaveBeenCalled();
});

it('only the original visit can see a verified card, never the receipt, wallet or another customer', async () => {
  const { preview, t, proof, main, method, stripe, parent } = await oneClick();
  expect(stripe.requests[0].body).toMatchObject({ customer_creation: 'always',
    'saved_payment_method_options[payment_method_save]': 'enabled' });
  expect(await preview()).toEqual({ brand: 'visa', last4: '4242', expiresAt: expect.any(Number),
    quote: { productId: expect.any(String), stage: 'offer', total: 4700, currency: 'USD' } });
  expect(await t.action(api.quick_checkout.preview, { ...proof, visit: parent.sessionId })).toBeNull();
  const receipt = await t.query(api.storefront.getDelivery, { sessionId: parent.sessionId });
  expect(receipt.postPurchaseOffer.resumePayment).toBe(false);
  for (const value of [proof.visit, method.id, main.customer, '4242']) expect(JSON.stringify(receipt)).not.toContain(value);
  method.card.wallet = { type: 'apple_pay' };
  expect(await preview()).toBeNull();
  delete method.card.wallet;
  method.customer = 'cus_other';
  expect(await preview()).toBeNull();
  method.customer = main.customer;
  main.payment_intent.id = 'pi_other';
  expect(await preview()).toBeNull();
});

it('hides the saved card when the key may not read it, and shows it again once it can', async () => {
  const { preview, external } = await oneClick();
  external.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(preview()).rejects.toThrow('403');
  expect((await preview()).last4).toBe('4242');
});

it('allows an issued checkout at minute 29 to finish later, without allowing another start', async () => {
  const { t, preview, open, authorize, stripe, parent, created } = await oneClick();
  const { quote } = await preview();
  vi.setSystemTime((created + 1740) * 1000);
  const child = await open(quote);
  expect(child.expiresAt).toBeGreaterThan((created + 1800) * 1000);
  expect(stripe.requests.at(-1).body.customer).toBe('cus_parent');
  expect(stripe.requests.at(-1).body.customer_email).toBeUndefined();
  vi.setSystemTime((created + 1800) * 1000);
  expect(await preview()).toBeNull();
  await expect(open(quote)).rejects.toThrow();
  expect(await authorize(child, quote)).toBe('pm_card');
  expect((await t.query(api.storefront.getDelivery, { sessionId: child.sessionId })).status).toBe('pending');
  await sendWebhook(t, { ...paidSession(child.sessionId, child.total), livemode: false, created: created + 1801 });
  const delivery = await t.query(api.storefront.getDelivery, { sessionId: parent.sessionId });
  expect(delivery.postPurchaseOffer).toBeNull();
  expect((await rows(t, 'orders')).every(order => order.status === 'paid' && order.buyer.email === 'ana@example.com')).toBe(true);
});

it('an open offer loses its authority after a spin, even on redirect and ordinary retry', async () => {
  const { t, preview, open, authorize, parent, post } = await oneClick();
  const { quote } = await preview();
  const full = await open(quote);
  await t.mutation(api.post_purchase.spin, { sessionId: parent.sessionId });
  expect(await authorize(full, quote)).toBeNull();
  await expect(open(quote)).rejects.toThrow();
  await expect(t.action(api.checkout.startPostPurchase, post)).rejects.toThrow();
  const { quote: prize } = await preview();
  const fetch = globalThis.fetch;
  const retire = vi.fn();
  vi.stubGlobal('fetch', async (url, init) => {
    const session = { id: full.sessionId, livemode: false, mode: 'payment', ui_mode: 'elements',
      currency: 'usd', status: 'open', payment_status: 'unpaid', amount_total: full.total,
      client_reference_id: full.orderId, payment_intent: null };
    if (url.endsWith(full.sessionId + '?expand[]=payment_intent')) return Response.json(session);
    if (url.endsWith(full.sessionId + '/expire')) {
      retire();
      return Response.json({ ...session, status: 'expired' });
    }
    return fetch(url, init);
  });
  const child = await open(prize, { attemptId: crypto.randomUUID() });
  expect(retire).toHaveBeenCalledOnce();
  expect(child.total).toBe(3290);
  expect(await authorize(full, prize)).toBeNull();
  expect(await authorize(child, prize)).toBe('pm_card');
});

it('isolates ordinary/email and quick sessions even when an attempt or redirect proof is replayed', async () => {
  const { t, preview, open, parent, post, stripe } = await oneClick();
  const { quote } = await preview();
  const fast = await open(quote);
  await expect(open(quote, { fromEmail: true })).rejects.toThrow();
  await expect(t.action(api.checkout.startPostPurchase, { ...post, fromEmail: true })).rejects.toThrow();
  expect(await t.action(api.checkout.resumeRedirect, {
    sessionId: fast.sessionId, proof: parent.sessionId, subdomain: 'inversion',
  })).toBeNull();
  const normal = await t.action(api.checkout.startPostPurchase, { ...post, attemptId: crypto.randomUUID(), fromEmail: true });
  expect(normal.clientSecret).not.toBe(fast.clientSecret);
  expect(stripe.requests.at(-1).body.customer).toBeUndefined();
  expect(stripe.requests.at(-1).body.customer_email).toBe('ana@example.com');
  expect((await rows(t, 'orders')).find(order => order._id === fast.orderId).fromEmail).toBeUndefined();
});

it('keeps the wheel discount on a fresh email return without sharing the saved card', async () => {
  const { t, parent, post, stripe } = await oneClick();
  await t.mutation(api.post_purchase.spin, { sessionId: parent.sessionId });
  const recovered = await t.action(api.checkout.startPostPurchase, {
    ...post, attemptId: crypto.randomUUID(), fromEmail: true, downsell: true,
  });
  expect(recovered).toMatchObject({ total: 3290, currency: 'USD' });
  expect(recovered.cardVisit).toBeUndefined();
  const body = stripe.requests.at(-1).body;
  expect(body.customer).toBeUndefined();
  expect(body.customer_email).toBe('ana@example.com');
  expect(await t.mutation(api.checkout.checkPostPurchase, {
    parentSessionId: parent.sessionId, sessionId: recovered.sessionId,
  })).toBe(true);
  await sendWebhook(t, paidSession(recovered.sessionId, recovered.total));
  const receipt = await t.query(api.storefront.getDelivery, { sessionId: parent.sessionId });
  expect(receipt.postPurchaseOffer).toBeNull();
});

// An authorized quick session as Stripe reports it, before any attempt reached it.
async function authorized() {
  const fixture = await oneClick();
  const { t, preview, open, proof, authorize, post } = fixture;
  const { quote } = await preview();
  const child = await open(quote);
  await authorize(child, quote);
  const session = { id: child.sessionId, livemode: false, mode: 'payment', ui_mode: 'elements',
    currency: 'usd', status: 'open', payment_status: 'unpaid', amount_total: child.total,
    client_reference_id: child.orderId, payment_intent: null };
  const expire = vi.fn(() => Response.json({ ...session, status: 'expired' }));
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (url, init) => {
    if (url.endsWith('?expand[]=payment_intent')) return Response.json(session);
    if (url.endsWith('/expire')) return expire();
    return fetch(url, init);
  });
  const check = () => t.action(api.quick_checkout.outcome, { ...proof, childSessionId: child.sessionId });
  const recover = () => t.action(api.checkout.startPostPurchase, { ...post, attemptId: crypto.randomUUID(), fromEmail: true });
  return { ...fixture, child, session, expire, check, recover };
}

it('blocks a spin across tabs during bank verification and releases it on expiry even with one click disabled', async () => {
  const { t, parent, child, session, check } = await authorized();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', '');
  session.payment_intent = { metadata: { orderId: child.orderId }, status: 'requires_action', amount_received: 0 };
  const spin = () => t.mutation(api.post_purchase.spin, { sessionId: parent.sessionId });
  expect(await check()).toBe('pending');
  await expect(spin()).rejects.toThrow('El pago todavía no se confirmó.');
  await sendWebhook(t, stripeEvent('checkout.session.expired', { id: child.sessionId }));
  expect(await spin()).toEqual({ percent: 30 });
});

it('gives a lost confirmation the same grace period as recovery before retiring an empty session', async () => {
  const { check, expire } = await authorized();
  expect(await check()).toBe('pending');
  expect(expire).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 60_000);
  expect(await check()).toBe('retry');
  expect(expire).toHaveBeenCalledOnce();
});

it('waits through bank authentication and permits the form only after verified failure', async () => {
  const { child, session, check, recover } = await authorized();
  session.payment_intent = { metadata: { orderId: child.orderId }, status: 'requires_action', amount_received: 0 };
  expect(await check()).toBe('pending');
  await expect(recover()).rejects.toThrow();
  session.payment_intent.status = 'requires_payment_method';
  expect(await check()).toBe('retry');
  expect((await recover()).total).toBe(4700);
});

it('frees an authorized session that never got a payment attempt after a minute, never one in bank verification', async () => {
  const { child, session, expire, recover } = await authorized();
  vi.setSystemTime(Date.now() + 59_000);
  await expect(recover()).rejects.toThrow();
  vi.setSystemTime(Date.now() + 1_000);
  session.payment_intent = { metadata: { orderId: child.orderId }, status: 'requires_action', amount_received: 0 };
  await expect(recover()).rejects.toThrow();
  expect(expire).not.toHaveBeenCalled();
  session.payment_intent = null;
  expect((await recover()).total).toBe(4700);
  expect(expire).toHaveBeenCalledOnce();
});

it('finishes what it started once the switch is removed: the form stays blocked and the card is detached', async () => {
  const { t, child, session, expire, recover, preview, created } = await authorized();
  session.payment_intent = { metadata: { orderId: child.orderId }, status: 'requires_action', amount_received: 0 };
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', '');
  expect(await preview()).toBeNull();
  await expect(recover()).rejects.toThrow();
  expect(expire).not.toHaveBeenCalled();
  // The bank refuses it. Past the session's own expiry the cleanup detaches the card all the same.
  session.payment_intent.status = 'requires_payment_method';
  const detach = vi.fn(() => Response.json({}));
  const fetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (url, init) => url.endsWith('/payment_methods/pm_card/detach') ? detach() : fetch(url, init));
  vi.setSystemTime((created + 2 * 3600) * 1000);
  const [parent] = await rows(t, 'transactions');
  await t.action(api.quick_checkout.cleanup, { id: parent._id });
  expect(detach).toHaveBeenCalledOnce();
  expect((await rows(t, 'transactions'))[0].cardVisit).toBeUndefined();
});

it('still resolves a payment in flight after the switch is turned off', async () => {
  const { child, session, check } = await authorized();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', '');
  session.payment_intent = { metadata: { orderId: child.orderId }, status: 'requires_action', amount_received: 0 };
  expect(await check()).toBe('pending');
  session.payment_intent.status = 'requires_payment_method';
  expect(await check()).toBe('retry');
});

it('rechecks the normal form and redirect price when a different tab wins the discount', async () => {
  const { t, post, parent } = await oneClick();
  const child = await t.action(api.checkout.startPostPurchase, post);
  const verify = () => t.mutation(api.checkout.checkPostPurchase, { parentSessionId: parent.sessionId, sessionId: child.sessionId });
  expect(await verify()).toBe(true);
  await t.mutation(api.post_purchase.spin, { sessionId: parent.sessionId });
  expect(await verify()).toBe(false);
  expect(await t.query(api.checkout.redirectCart, { proof: parent.sessionId, sessionId: child.sessionId, subdomain: 'inversion' })).toBeNull();
});

it('cleans only the verified temporary card, retrying if Stripe is unavailable', async () => {
  const { t, preview, created, external } = await oneClick();
  const [tx] = await rows(t, 'transactions');
  vi.setSystemTime((created + 1800) * 1000);
  const detach = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValue(Response.json({}));
  vi.stubGlobal('fetch', async (url, init) => url.endsWith('/payment_methods/pm_card/detach') ? detach() : external(url, init));
  const clean = () => t.action(api.quick_checkout.cleanup, { id: tx._id });
  await clean();
  expect(await preview()).toBeNull();
  expect((await rows(t, 'transactions'))[0].cardVisit).toBeTruthy();
  await clean();
  expect(detach).toHaveBeenCalledTimes(2);
  expect((await rows(t, 'transactions'))[0].cardVisit).toBeUndefined();
});

// The card and its detach call, as the cleanup of a paid main purchase finds them.
async function saved() {
  const fixture = await oneClick();
  const { t, created, external } = fixture;
  const [tx] = await rows(t, 'transactions');
  vi.setSystemTime((created + 1800) * 1000);
  const detach = vi.fn(() => Response.json({}));
  vi.stubGlobal('fetch', async (url, init) => url.endsWith('/payment_methods/pm_card/detach') ? detach() : external(url, init));
  const clean = () => t.action(api.quick_checkout.cleanup, { id: tx._id });
  const visit = async () => (await rows(t, 'transactions'))[0].cardVisit;
  return { ...fixture, detach, clean, visit };
}

it.each([
  ['missing type', ({ method }) => { delete method.type; }],
  ['missing customer', ({ method }) => { delete method.customer; }],
  ['different customer', ({ method }) => { method.customer = 'cus_other'; }],
  ['different intent owner', ({ main }) => { main.payment_intent.customer = 'cus_other'; }],
  ['missing key', () => vi.stubEnv('STRIPE_SECRET_KEY', '')],
])('keeps cleanup pending without detaching an unverified card (%s)', async (_, change) => {
  const fixture = await saved();
  change(fixture);
  await fixture.clean();
  expect(fixture.detach).not.toHaveBeenCalled();
  expect(await fixture.visit()).toBeTruthy();
  const jobs = await fixture.t.run(ctx => ctx.db.system.query('_scheduled_functions').collect());
  expect(jobs.some(job =>
    job.name.includes('quick_checkout') && job.args[0].attempt === 1)).toBe(true);
});

it('never forgets a card it could not verify, and still detaches one whose order no longer matches', async () => {
  const { main, detach, clean, visit } = await saved();
  const intent = main.payment_intent.id;
  main.payment_intent.id = 'pi_other';
  await clean();
  expect(detach).not.toHaveBeenCalled();
  expect(await visit()).toBeTruthy();
  // A charge held for review no longer matches its order, but its card is attached all the same.
  main.payment_intent.id = intent;
  main.amount_total += 100;
  await clean();
  expect(detach).toHaveBeenCalledOnce();
  expect(await visit()).toBeUndefined();
});

it.each([['never saved', method => { method.customer = null; }], ['not a card', method => { method.type = 'link'; }]])(
  'closes a visit with nothing to detach (%s)', async (_, change) => {
    const { method, detach, clean, visit } = await saved();
    change(method);
    await clean();
    expect(detach).not.toHaveBeenCalled();
    expect(await visit()).toBeUndefined();
  });

it('alerts once, with identifiers only, when the card could not be detached after every retry', async () => {
  const { t, created, external } = await oneClick();
  const [tx] = await rows(t, 'transactions');
  vi.setSystemTime((created + 1800) * 1000);
  vi.stubEnv('DISCORD_ALERT_BOT_URL', 'https://discord.test/hook');
  const alerts = [];
  vi.stubGlobal('fetch', async (url, init) => {
    if (url === 'https://discord.test/hook') {
      alerts.push(JSON.parse(init.body).content);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/payment_methods/pm_card/detach')) return new Response(null, { status: 403 });
    return external(url, init);
  });
  await t.action(api.quick_checkout.cleanup, { id: tx._id, attempt: 7 });
  expect(alerts).toHaveLength(0);
  await expect(t.action(api.quick_checkout.cleanup, { id: tx._id, attempt: 8 })).rejects.toThrow();
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toContain(tx.orderId);
  expect(alerts[0]).toContain(tx.stripePaymentIntentId);
  expect(alerts[0]).not.toMatch(/ana@example\.com|4242|pm_card|cus_parent/);
  expect((await rows(t, 'transactions'))[0].cardVisit).toBeTruthy();
});

const mainArgs = () => ({
  subdomain: 'inversion', elements: true, emailOnly: true, oneClick: true, via: 'path',
  attemptId: crypto.randomUUID(), cardRetryKey: crypto.randomUUID(), upsellProductIds: [],
});

async function mainWithCard() {
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', 'true');
  const { t, admin, offerId, ids } = await campaign();
  await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 30 },
    downsell: { enabled: true, percent: 25 } });
  return { t, ids, open: args => t.action(api.checkout.start, args) };
}

// A rejected optional parameter is different from losing a response or rejecting the total.
function rejectParameter(param, status = 400, type = 'invalid_request_error') {
  mockStripe();
  const fetch = globalThis.fetch;
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    if (url.endsWith('/checkout/sessions')) {
      const body = Object.fromEntries(init.body);
      calls.push({ key: init.headers['Idempotency-Key'], body });
      if (body.customer_creation) {
        return Response.json({ error: { type, param } }, { status });
      }
    }
    return fetch(url, init);
  });
  return calls;
}

it.each([
  ['checkout', 'saved_payment_method_options[payment_method_save]', 3600],
  ['oferta', 'customer_creation', 2025],
  ['final', 'saved_payment_method_options', 1755],
])('continues %s on the same order when Stripe refuses only %s', async (stage, param, expected) => {
  const { t, ids, open } = await mainWithCard();
  const calls = rejectParameter(param);
  const args = { ...mainArgs(), downsell: stage !== 'checkout', finalDownsell: stage === 'final',
    upsellProductIds: stage === 'checkout' ? [ids.upsellA] : [] };
  const result = await open(args);
  expect(result.total).toBe(expected);
  expect(result.cardVisit).toBeUndefined();
  expect(calls).toHaveLength(2);
  expect(calls[1].key).not.toBe(calls[0].key);
  const { customer_creation, 'saved_payment_method_options[payment_method_save]': option, expires_at, ...normal } = calls[0].body;
  expect(customer_creation).toBe('always');
  expect(option).toBe('enabled');
  expect(calls[1].body).toEqual({ ...normal, expires_at: expect.any(String) });
  expect(await open({ ...args, retry: true })).toEqual(result);
  expect(calls).toHaveLength(2);
  const [tx] = await rows(t, 'transactions');
  expect(tx.cardVisit).toBeUndefined();
  expect(tx.cardRetryKey).toBeUndefined();
  expect(await rows(t, 'orders')).toHaveLength(1);
  expect(await t.mutation(api.checkout.setDeliveryEmail, {
    sessionId: result.sessionId, attemptId: args.attemptId, email: 'chosen@example.com',
  })).toBe(true);
  await sendWebhook(t, paidSession(result.sessionId, expected));
  const receipt = await t.query(api.storefront.getDelivery, { sessionId: result.sessionId });
  expect(receipt.status).toBe('paid');
  expect(receipt.deliveries).toHaveLength(stage === 'checkout' ? 3 : 2);
  expect((await rows(t, 'orders'))[0].buyer.email).toBe('chosen@example.com');
});

// Stripe created nothing on a definitive client error, whatever it named: the sale goes on.
it.each([['line_items[0][price_data][unit_amount]', 400], [null, 400], [null, 403], ['customer', 404]])(
  'keeps selling without saving after any definitive rejection: %s (%i)', async (param, status) => {
    const { t, open } = await mainWithCard();
    const calls = rejectParameter(param, status);
    const result = await open(mainArgs());
    expect(result.cardVisit).toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(calls[1].key).not.toBe(calls[0].key);
    expect(calls[1].body.customer_creation).toBeUndefined();
    expect(await rows(t, 'orders')).toHaveLength(1);
  });

it.each([[500, 'api_error'], [429, 'rate_limit_error'], [409, 'idempotency_error'], [400, 'idempotency_error'],
  [408, 'invalid_request_error'], [424, 'api_error'], [401, 'invalid_request_error']])(
  'never opens a second session after an ambiguous answer (%i %s)', async (status, type) => {
    const { open } = await mainWithCard();
    const calls = rejectParameter('customer_creation', status, type);
    await expect(open(mainArgs())).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

it.each([false, true])('retains only the original visit through a Stripe retry and lost response (downsell=%s)', async downsell => {
  const { t, open } = await mainWithCard();
  const stripe = mockStripe({ failFirst: 1 });
  const args = { ...mainArgs(), downsell };
  await expect(open(args)).rejects.toThrow();
  const first = await open({ ...args, retry: true });
  expect(first.cardVisit).toBeTruthy();
  expect(first.cardVisit).not.toBe(args.cardRetryKey);
  const replay = await open({ ...args, retry: true });
  expect(replay.cardVisit).toBe(first.cardVisit);
  expect(replay.sessionId).toBe(first.sessionId);
  for (const cardRetryKey of [undefined, args.attemptId, crypto.randomUUID()]) {
    const other = await open({ ...args, cardRetryKey, retry: true });
    expect(other.cardVisit).toBeUndefined();
    expect(other.hideSaveOption).toBe(true);
  }
  expect(stripe.requests.filter(request => request.method === 'POST')).toHaveLength(2);
  const contact = { sessionId: first.sessionId, attemptId: args.attemptId, email: 'chosen@example.com',
    saveCard: true, visit: first.cardVisit };
  expect(await t.mutation(api.checkout.setDeliveryEmail, contact)).toBe(true);
  expect((await rows(t, 'transactions'))[0].cardConsent.granted).toBe(true);
  await sendWebhook(t, paidSession(first.sessionId, first.total));
  expect((await rows(t, 'transactions'))[0].cardRetryKey).toBeUndefined();
});

it('keeps a plain retry plain when saving is re-enabled after Stripe opens the session', async () => {
  const { t, open } = await mainWithCard();
  const stripe = mockStripe({ failFirst: 1 });
  const args = mainArgs();
  await expect(open(args)).rejects.toThrow();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', '');
  const result = await open({ ...args, retry: true });
  expect(result.cardVisit).toBeUndefined();
  expect(stripe.requests.at(-1).body.customer_creation).toBeUndefined();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', 'true');
  expect(await open({ ...args, retry: true })).toEqual(result);
  expect((await rows(t, 'transactions'))[0].cardRetryKey).toBeUndefined();
});

it.each([false, true])('a disabled switch preserves payment and delivery, without a saved card (downsell=%s)', async downsell => {
  const { t, open } = await mainWithCard();
  mockStripe();
  const args = { ...mainArgs(), downsell };
  const { sessionId, cardVisit, total, orderId } = await open(args);
  vi.useFakeTimers();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', '');
  const contact = { sessionId, attemptId: args.attemptId, email: 'chosen@example.com', visit: cardVisit, saveCard: true };
  for (const invalid of [{ visit: 'wrong' }, { attemptId: crypto.randomUUID() }, { email: 'bad' }]) {
    expect(await t.mutation(api.checkout.setDeliveryEmail, { ...contact, ...invalid })).toBe(false);
  }
  expect(await t.mutation(api.checkout.setDeliveryEmail, contact)).toBe('without_saving');
  expect((await rows(t, 'transactions'))[0].cardConsent.granted).toBe(false);
  // Let the webhook transaction finish before running the immediate cleanup.
  const read = vi.fn(async () => Response.json({
    id: sessionId, livemode: false, mode: 'payment', ui_mode: 'elements', client_reference_id: orderId,
    currency: 'usd', amount_total: total, status: 'complete', payment_status: 'paid',
    customer: 'cus_parent', saved_payment_method_options: { payment_method_save: 'enabled' },
    payment_intent: { id: 'pi_' + sessionId, status: 'succeeded', livemode: false, customer: 'cus_parent',
      amount_received: total, currency: 'usd', metadata: { orderId }, payment_method: { id: 'pm_card', type: 'card', customer: null } },
  }));
  vi.stubGlobal('fetch', read);
  await sendWebhook(t, { ...paidSession(sessionId, total), livemode: false, created: Math.floor(Date.now() / 1000) });
  expect((await rows(t, 'orders'))[0]).toMatchObject({ status: 'paid', buyer: { email: 'chosen@example.com' } });
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  expect(read).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledWith(expect.stringContaining(sessionId + '?expand[]=payment_intent.payment_method'), expect.anything());
  expect((await rows(t, 'transactions'))[0].cardVisit).toBeUndefined();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', 'true');
  expect(await t.action(api.quick_checkout.preview, { parentSessionId: sessionId, visit: cardVisit })).toBeNull();
});

it.each(['sk_live_fixture', 'rk_live_fixture', 'rk_test_fixture'])('saves the card the same way whatever the key is (%s)', async key => {
  const { open } = await mainWithCard();
  const stripe = mockStripe();
  vi.stubEnv('STRIPE_SECRET_KEY', key);
  for (const downsell of [false, true]) {
    const result = await open({ ...mainArgs(), downsell });
    expect(result.cardVisit).toBeTruthy();
    expect(stripe.requests.at(-1).body.customer_creation).toBe('always');
    expect(stripe.requests.at(-1).body['saved_payment_method_options[payment_method_save]']).toBe('enabled');
  }
});

it.each([undefined, '', 'test', 'on', 'TRUE'])('stays off unless the switch is exactly true (%s)', async value => {
  const { open } = await mainWithCard();
  const stripe = mockStripe();
  vi.stubEnv('POST_PURCHASE_ONE_CLICK', value);
  const result = await open(mainArgs());
  expect(result.cardVisit).toBeUndefined();
  expect(stripe.requests.at(-1).body.customer_creation).toBeUndefined();
});
