import { describe, it, expect, vi, beforeEach } from 'vitest';
import { api } from './api';
import { advance, product, rows, sendWebhook, stripeEvent } from './helpers';
import { appEnv, appOffer, APP_URL, SECTION_URL } from './app-checkout-fixture';
import { reviewEmail } from '../convex/lib/email_templates.ts';

// The main checkout of these tests has a browser behind it, as the server events of a pixel need.
vi.mock('../convex/lib/request_ip', () => ({
  clientIp: async () => '192.0.2.8',
  clientRequest: async () => ({ userAgent: 'Browser test', ip: '192.0.2.8' }),
}));

appEnv();
beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test_only');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
});

const PDF = slug => `https://files.example.com/${slug}.pdf`;
const delivery = (app, sessionId) => app.t.query(api.storefront.getDelivery, { sessionId });
const urls = page => page.deliveries.map(link => link.url);
// The delivery emails Resend was asked to send, oldest first.
const sent = app => app.resend.emails.map(email => email.body);
const parentOf = async (app, session) => (await app.saleOf(session)).order;

// A purchase from the app is an order like any other: it delivers what it sold, once, to the
// address of the first purchase and in its language. Nothing here is new behavior of the delivery.
describe('what a purchase from the app delivers', () => {
  it.each([
    ['a PDF', 'book', [PDF('book')]],
    ['a section of the app, by its own address', 'section', [SECTION_URL]],
    ['the post-purchase product, an e-book', 'post', [PDF('post')]],
  ])('emails %s alone to the buyer of the first purchase', async (_name, name, links) => {
    const app = await appOffer();
    vi.useFakeTimers();
    const parentSession = await app.buy();
    await advance(app.t, 1);
    const before = sent(app).length;
    const { body } = await app.pass(app.ids[name]);
    // Whoever pays, the purchase goes to the address of the first one.
    await app.pay(body.url, { payer: { customer_details: { email: 'otra@example.com', name: 'Otra' } } });
    await advance(app.t, 1);
    const emails = sent(app).slice(before);
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toEqual(['Ana@Example.com']);
    for (const link of links) expect(emails[0].text).toContain(link);
    // Not what she already received.
    expect(emails[0].text).not.toContain(PDF('bonus'));
    expect((await app.saleOf(body.url)).order.buyer).toEqual({ email: 'Ana@Example.com', name: 'Ana' });
    expect(urls(await delivery(app, (await app.saleOf(body.url)).payment.stripeCheckoutSessionId))).toEqual([APP_URL, PDF('bonus'), ...links]);
    // The page of the first purchase hands over what was bought later too.
    expect(urls(await delivery(app, parentSession))).toEqual([APP_URL, PDF('bonus'), ...links]);
  });

  it('delivers every file of an e-book, and a post-purchase product that is an app by its address', async () => {
    const PRO = 'https://fitness.example.com/pro';
    const app = await appOffer({ post: { key: 'post', name: 'Plan Pro', price: 4700, type: 'app', appUrl: PRO, files: undefined } });
    const { admin, ids, offerId, storeId } = app;
    const files = ['en', 'es'].map(language => ({ language, deliverables: [{ title: 'Guía', url: PDF('guia') }, { title: 'Planilla', url: PDF('planilla') }] }));
    const pack = await admin.mutation(api.products.create, { offerId, ...product('Pack', 'pack', 'upsell', ['en'], { files }) });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: [...app.prices, { productId: pack, price: 1200 }] });
    vi.useFakeTimers();
    const parentSession = await app.buy();
    await app.buyFromApp(pack);
    await app.buyFromApp(ids.post);
    await advance(app.t, 1);
    const [, packEmail, proEmail] = sent(app);
    expect(packEmail.text).toContain(PDF('guia'));
    expect(packEmail.text).toContain(PDF('planilla'));
    expect(proEmail.text).toContain(PRO);
    expect(proEmail.text).not.toContain(PDF('guia'));
    expect(urls(await delivery(app, parentSession))).toEqual([APP_URL, PDF('bonus'), PDF('guia'), PDF('planilla'), PRO]);
    expect((await app.lookup()).ownedProductIds).toEqual(expect.arrayContaining([pack, ids.post]));
  });

  it('writes to the buyer in the language of the market they bought in', async () => {
    const app = await appOffer();
    const spanish = await app.admin.mutation(api.stores.create, { offerId: app.offerId, language: 'es', status: 'active', subdomain: 'fitness-es', prices: app.prices });
    await app.admin.mutation(api.stores.setDirectCheckout, { id: spanish, enabled: true });
    vi.useFakeTimers();
    await app.buy([], { subdomain: 'fitness-es' });
    await app.buyFromApp(app.ids.book);
    await advance(app.t, 1);
    const [first, extra] = sent(app);
    expect(extra.html).toContain('<html lang="es">');
    expect(extra.subject).toBe(first.subject);
    expect(extra.to).toEqual(['Ana@Example.com']);
  });

  it('delivers an app and an e-book bought together at the checkout, as before', async () => {
    const app = await appOffer();
    vi.useFakeTimers();
    const session = await app.buy([app.ids.book, app.ids.section]);
    await advance(app.t, 1);
    expect(urls(await delivery(app, session))).toEqual([APP_URL, PDF('bonus'), SECTION_URL, PDF('book')]);
    const [email] = sent(app);
    for (const link of [APP_URL, PDF('bonus'), SECTION_URL, PDF('book')]) expect(email.text).toContain(link);
  });

  it('delivers nothing and grants nothing while the payment is open, declined or held for review', async () => {
    const app = await appOffer();
    const { t, ids } = app;
    vi.useFakeTimers();
    const parentSession = await app.buy();
    await advance(t, 1);
    const nothing = async () => {
      await advance(t, 1);
      expect(sent(app).filter(email => email.to.includes('Ana@Example.com'))).toHaveLength(1);
      expect((await app.lookup()).ownedProductIds).not.toContain(ids.section);
      expect(urls(await delivery(app, parentSession))).toEqual([APP_URL, PDF('bonus')]);
    };
    const { body } = await app.pass(ids.section);
    const { order, payment } = await app.saleOf(body.url);
    await nothing();
    // A declined card: Stripe reports the failure and the order stays open.
    await sendWebhook(t, stripeEvent('payment_intent.payment_failed', {
      id: 'pi_declined', status: 'requires_payment_method', amount: 1999, currency: 'usd', metadata: { orderId: order._id },
      last_payment_error: { code: 'card_declined', decline_code: 'generic_decline', payment_method: { type: 'card' } },
    }));
    expect((await app.saleOf(body.url)).order.status).toBe('pending');
    await nothing();
    expect(urls(await delivery(app, payment.stripeCheckoutSessionId))).toEqual([]);
    await app.pay(body.url, { amount: 100 });
    await nothing();
    // The team is told about the charge; the buyer gets no links.
    expect(sent(app).at(-1)).toMatchObject({ to: ['owner@example.com'], subject: 'Revisar cobro en Fitness' });
  });
});

describe('what a purchase from the app leaves alone', () => {
  const PIXEL = '1234567890';
  const meta = { fbp: 'fb.1.1760000000000.1234', fbc: 'fb.1.1760000000000.AbC-123' };

  it('reports to no pixel, in the browser or from the server, while the first purchase still does', async () => {
    const app = await appOffer({ pixels: [PIXEL] });
    const { t, ids } = app;
    vi.stubEnv('META_CAPI_TOKENS', JSON.stringify({ [PIXEL]: 'test-token' }));
    const others = globalThis.fetch;
    const events = [];
    vi.stubGlobal('fetch', async (url, init) => {
      if (!String(url).startsWith('https://graph.facebook.com/')) return others(url, init);
      events.push(JSON.parse(init.body).data[0]);
      return Response.json({ events_received: 1 });
    });
    vi.useFakeTimers();
    const parentSession = await app.buy([], { meta });
    await advance(t, 1);
    // The purchase of the app itself is measured as always.
    expect(events.map(event => event.custom_data)).toEqual([{ value: 27, currency: 'USD', purchase_type: 'main' }]);
    expect(await delivery(app, parentSession)).toMatchObject({ metaPixelIds: [PIXEL], purchasePixelIds: [PIXEL] });

    const url = await app.buyFromApp(ids.section);
    await advance(t, 1);
    const { payment } = await app.saleOf(url);
    // The lists are there and empty: a payment without them would count for every pixel.
    expect(payment).toMatchObject({ status: 'paid', checkoutPixels: [], checkoutCapiPixels: [] });
    expect(payment.metaContext).toBeUndefined();
    expect(events).toHaveLength(1);
    const appSession = payment.stripeCheckoutSessionId;
    const page = await delivery(app, appSession);
    expect(page).toMatchObject({ status: 'paid', metaPixelIds: [], purchasePixelIds: [] });
    expect(await t.mutation(api.post_purchase.claimPurchaseEvent, { sessionId: appSession, reservationId: crypto.randomUUID() })).toBe(false);
    // A browser that came back with its cookies adds nothing to a session that never had a context.
    const open = (await app.pass(ids.book)).body.url;
    await t.mutation(api.meta.updateBrowser, { sessionId: (await app.saleOf(open)).payment.stripeCheckoutSessionId, meta });
    expect((await app.saleOf(open)).payment.metaContext).toBeUndefined();
    await app.pay(open);
    await advance(t, 1);
    expect(events).toHaveLength(1);
    // The first purchase keeps its own pixel, whatever was bought later.
    expect(await delivery(app, parentSession)).toMatchObject({ metaPixelIds: [PIXEL], purchasePixelIds: [PIXEL] });
  });

  it('starts, moves and stops no email of the store, and is credited to none', async () => {
    const app = await appOffer();
    const { t, ids } = app;
    vi.useFakeTimers();
    const parentSession = await app.buy();
    await advance(t, 1);
    const parent = await parentOf(app, parentSession);
    expect(parent.postEmailsStartedAt).toBeDefined();
    const schedule = JSON.stringify(parent.postSchedule);
    const untouched = async () => {
      const now = await parentOf(app, parentSession);
      expect(JSON.stringify(now.postSchedule)).toBe(schedule);
      expect(now.postPaymentStartedAt).toBeUndefined();
      expect(await rows(t, 'recoveryEmails')).toEqual([]);
    };

    // A click on an email of the offer, fresh: a payment of the offer would be credited to it.
    await t.run(async ctx => {
      const emailId = await ctx.db.insert('postPurchaseEmails', { orderId: parent._id, storeId: parent.storeId, emailKey: parent.buyerEmailKey, to: parent.buyer.email, step: 4,
        sentAt: Date.now(), delivery: { status: 'sent', attempts: 1, updatedAt: Date.now() } });
      await ctx.db.insert('emailClicks', { storeId: parent.storeId, flow: 'post', emailId, emailKey: parent.buyerEmailKey, parentOrderId: parent._id,
        clickedAt: Date.now(), navigationId: crypto.randomUUID(), destination: 'post', step: 4 });
    });
    await advance(t, 1);
    const paid = await app.buyFromApp(ids.section);
    await advance(t, 1);
    expect((await app.saleOf(paid)).payment).toMatchObject({ status: 'paid' });
    expect((await app.saleOf(paid)).payment.emailCredit).toBeUndefined();
    await untouched();

    // A pass left unpaid until its session ran out: no help email, no cart email.
    const abandoned = (await app.pass(ids.book)).body.url;
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: (await app.saleOf(abandoned)).payment.stripeCheckoutSessionId, payment_status: 'unpaid' }));
    await advance(t, 60);
    expect((await app.saleOf(abandoned)).order.status).toBe('expired');
    await untouched();

    // A pass still open when the first promotional email is due does not hold it back.
    await app.pass(ids.book);
    await advance(t, 12 * 60);
    const promotional = (await rows(t, 'postPurchaseEmails')).filter(row => row.dueAt !== undefined);
    expect(promotional.map(row => [row.step, row.delivery.error])).toEqual([[3, undefined]]);

    // A help email that was left waiting is woken by a payment of the offer, not by one from the app.
    const helpRows = async () => (await rows(t, 'postPurchaseEmails')).filter(row => row.step === 5).length;
    await t.run(async ctx => {
      const now = await ctx.db.get(parent._id);
      await ctx.db.patch(parent._id, { postSchedule: [...now.postSchedule, { step: 5, dueAt: Date.now() - 1 }] });
    });
    await app.buyFromApp(ids.book);
    await advance(t, 1);
    expect(await helpRows()).toBe(0);

    // The same things on the store's own page do move the emails: the fixture is live.
    const post = await app.startPost(parentSession);
    expect((await parentOf(app, parentSession)).postPaymentStartedAt).toBeDefined();
    await app.pay(post.sessionId);
    expect((await app.saleOf(post.sessionId)).payment.emailCredit).toMatchObject({ kind: 'attributed', flow: 'post' });
    await advance(t, 1);
    expect(await helpRows()).toBe(1);
  });

  it('counts as income after the purchase and never as the post-purchase offer taken', async () => {
    const app = await appOffer();
    const { t, admin, ids, offerId, storeId } = app;
    vi.useFakeTimers();
    const detail = async () => {
      await advance(t, 1);
      const { purchases, withPost, withExtras, mainUsd, extraUsd, postUsd } = await admin.action(api.analytics.offerDetail, { offerId, asOf: Date.now() });
      return { purchases, withPost, withExtras, mainUsd, extraUsd, postUsd };
    };
    const parentSession = await app.buy();
    const section = await app.buyFromApp(ids.section);
    expect(await detail()).toEqual({ purchases: 1, withPost: 0, withExtras: 0, mainUsd: 2700, extraUsd: 0, postUsd: 1999 });
    // The offer itself, taken on the page: now it counts.
    await app.pay((await app.startPost(parentSession)).sessionId);
    expect(await detail()).toEqual({ purchases: 1, withPost: 1, withExtras: 0, mainUsd: 2700, extraUsd: 0, postUsd: 6699 });

    // The panel is told which sale came from the app.
    const appOrder = (await app.saleOf(section)).order._id;
    const marks = list => list.map(row => [row._id === appOrder, row.isPostPurchase ?? row.postPurchase, row.fromApp]);
    const recent = await admin.query(api.orders.recentSales, {});
    expect(marks(recent).sort()).toEqual([[false, false, undefined], [false, true, undefined], [true, true, true]]);
    expect(marks(await admin.query(api.orders.list, { storeId })).sort()).toEqual([[false, false, undefined], [false, true, undefined], [true, true, true]]);
    const balance = await admin.action(api.analytics.offerBalance, { offerId });
    expect(balance.total).toMatchObject({ purchases: 1 });
    expect(balance.recent.map(row => [row.usd, row.postPurchase, row.fromApp]).sort()).toEqual([[1999, true, true], [2700, false, undefined], [4700, true, undefined]]);
    // And a dispute on it says so too.
    await t.run(async ctx => {
      for (const [objectId, orderId] of [['dp_app', appOrder], ['dp_main', (await ctx.db.query('orders').first())._id]]) {
        await ctx.db.insert('riskCases', { objectId, live: false, radar: false, eventId: `evt_${objectId}`, orderId, status: 'needs_response', outcome: '', updatedAt: Date.now(), unread: true, manual: true });
      }
    });
    const { items } = await admin.query(api.disputes.notices, {});
    expect(items.map(item => [item.objectId, Boolean(item.parentOrderId), item.fromApp]).sort()).toEqual([['dp_app', true, true], ['dp_main', false, undefined]]);
  });

  it('stays out of the report of the post-purchase emails', async () => {
    const app = await appOffer();
    const { t, admin, ids, storeId } = app;
    vi.useFakeTimers();
    const parentSession = await app.buy();
    await advance(t, 1);
    const parent = await parentOf(app, parentSession);
    const payments = async flow => {
      const { page } = await admin.query(api.recovery_report.page, { storeId, flow, from: 0, through: Date.now() + 1, series: 'payment', cursor: null });
      return page.map(row => row.purchaseId ?? (row.test ? 'test' : row));
    };
    const attempt = async () => (await admin.query(api.recovery_report.detail, { storeId, flow: 'post', orderId: parent._id })).postAttemptStatus;
    expect(await attempt()).toBeUndefined();

    const section = (await app.pass(ids.section)).body.url;
    expect(await attempt()).toBeUndefined();
    await app.pay(section, { live: true });
    expect(await payments('post')).toEqual([]);
    expect(await attempt()).toBeUndefined();

    // An attempt at the offer is what that report follows, even with a later pass open.
    const post = await app.startPost(parentSession);
    await app.pass(ids.book);
    expect(await attempt()).toBe('pending');
    await app.pay(post.sessionId, { live: true });
    expect(await attempt()).toBe('paid');
    expect(await payments('post')).toEqual([(await app.saleOf(post.sessionId)).order._id]);
    await app.pay((await app.pass(ids.book)).body.url, { live: true });
    expect(await attempt()).toBe('paid');
    expect(await payments('post')).toEqual([(await app.saleOf(post.sessionId)).order._id]);
  });

  it('leaves the post-purchase offer of the store\'s page as it was', async () => {
    const app = await appOffer();
    const { ids } = app;
    const parentSession = await app.buy();
    const offer = async () => (await delivery(app, parentSession)).postPurchaseOffer;
    const fresh = await offer();
    expect(fresh).toMatchObject({ productId: ids.post, price: 4700, stage: 'offer', resumePayment: false });

    // An extra paid from the app, and another pass left open: the page offers the same, and
    // asks nobody to resume a payment they never started there.
    await app.buyFromApp(ids.section);
    await app.pass(ids.book);
    expect(await offer()).toEqual(fresh);
    expect((await parentOf(app, parentSession)).postPaymentStartedAt).toBeUndefined();

    // Taking the offer on the page is a first payment of it: paid, not a duplicate.
    const post = await app.startPost(parentSession);
    expect(post.total).toBe(4700);
    expect((await rows(app.t, 'orders')).filter(order => order.fromApp).map(order => order._id)).not.toContain(post.orderId);
    await app.pay(post.sessionId);
    expect((await app.saleOf(post.sessionId)).payment).toMatchObject({ status: 'paid' });
    expect((await app.saleOf(post.sessionId)).payment.reviewReason).toBeUndefined();
    expect(await offer()).toBeNull();
  });

  it('stops offering the post-purchase product once it was bought from the app', async () => {
    const app = await appOffer();
    const parentSession = await app.buy();
    // An open pass for it changes nothing on the page.
    const { body } = await app.pass(app.ids.post);
    expect(await delivery(app, parentSession)).toMatchObject({ postPurchaseOffer: { resumePayment: false } });
    await app.pay(body.url);
    expect((await delivery(app, parentSession)).postPurchaseOffer).toBeNull();
    await expect(app.startPost(parentSession)).rejects.toThrow('Esta oferta ya no está disponible.');
    expect(await app.pass(app.ids.post)).toEqual({ status: 200, body: { owned: true } });
  });

  it('names the app in the alert of a charge held as a duplicate', () => {
    const data = { status: 'needs_review', email: null, storeName: 'Fitness', buyer: { email: 'ana@example.com', name: 'Ana' }, currency: 'USD', total: 1999,
      items: [], deliveries: [], charged: { amount: 1999, currency: 'USD' }, reviewReason: 'duplicate', paymentIntentId: 'pi_1' };
    expect(reviewEmail({ ...data, fromApp: true }).text).toContain('por una compra desde la app de un producto que este comprador ya tenía o ya había pagado en otra orden.');
    // The alert of the store's own post-purchase offer reads as it did.
    expect(reviewEmail(data).text).toContain('por una oferta post-compra que este comprador ya había pagado en otra orden.');
    for (const reason of ['cart', 'amount', 'late']) expect(reviewEmail({ ...data, reviewReason: reason, fromApp: true }).text).toBe(reviewEmail({ ...data, reviewReason: reason }).text);
  });
});
