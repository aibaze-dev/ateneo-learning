import { vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, mockResend, stripeEvent, sendWebhook, paidSession, product, openStore, openCheckout, startCheckout, rows, WEBHOOK_SECRET, ADMIN } from './helpers';

// What the tests of the sale from an offer's app share: an offer whose main product is an app,
// a buyer, and the three requests of the app's backend.

export const SITE = 'https://auth-test.convex.site';
export const APP_URL = 'https://fitness.example.com';
export const SECTION_URL = 'https://fitness.example.com/calculadora';
// The key of the deployment, which the app's backend sends.
export const KEY = 'lookup-key-test-only';
export const OWNED = '/api/orders/owned-products';
export const CHECKOUT = '/api/apps/checkout';
// The status each refusal of the pass is answered with.
export const STATUS = { not_configured: 503, not_eligible: 403, not_available: 409, pending_review: 409, currency_unavailable: 409 };

// Ana pays with one spelling of her address and the app asks with another.
export const ana = { customer_details: { email: 'Ana@Example.com', name: 'Ana' } };
export const EMAIL = '  ANA@example.COM ';

export function appEnv() {
  beforeEach(() => {
    vi.stubEnv('ADMIN_EMAILS', ADMIN);
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
    vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
}

const APP = { key: 'main', name: 'App Fitness', price: 2700, type: 'app', appUrl: APP_URL, files: undefined };
const POST = { key: 'post', name: 'Curso avanzado', price: 4700, downsellPercent: 30 };

// An app sold at fitness (in English) with a free bonus, three extras and a post-purchase
// product: a premium section of the app at 19.99 with a regular price, a PDF at 9, and an extra
// this market has no price for. `ids.foreign` is a product of another offer.
// `main` and `post` replace those products.
export async function appOffer({ main = APP, post = POST, pixels = [], stripe: stripeOptions, resend: resendStatuses } = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const store = await openStore(admin, {
    name: 'Fitness', translated: true, languages: ['en', 'es'], subdomain: 'fitness', pixels, main, post,
    bonuses: [{ key: 'bonus', name: 'Recetario' }],
    upsells: [
      { key: 'section', name: 'Calculadora', price: 1999, reference: 3900, type: 'app', appUrl: SECTION_URL, files: undefined },
      { key: 'book', name: 'Plan de 30 días', price: 900 },
      { key: 'unpriced', name: 'Lista de compras' },
    ],
  });
  await openCheckout(admin, store.storeId, 'fitness');
  const otherOfferId = await admin.mutation(api.offers.create, { name: 'Otra oferta', sourceLanguage: 'en' });
  const foreign = await admin.mutation(api.products.create, { offerId: otherOfferId, ...product('Producto ajeno', 'foreign') });
  const stripe = mockStripe(stripeOptions);
  const resend = mockResend(resendStatuses);
  const { offerId } = store;

  const request = async (path, body, bearer = KEY) => {
    const response = await t.fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  // The sale behind a pass (the address the app got) or a Stripe session.
  const saleOf = async reference => {
    const orders = await rows(t, 'orders'), payments = await rows(t, 'transactions');
    const pass = reference.includes('#') ? new URL(reference).hash.slice(1) : null;
    const payment = pass ? payments.find(row => row.orderId === orders.find(order => order.attemptId === pass)?._id)
      : payments.find(row => row.stripeCheckoutSessionId === reference);
    return { payment, order: orders.find(order => order._id === payment.orderId) };
  };
  // Stripe reporting the payment of an order: its own amount, paid by Ana, unless the test says.
  const settle = async (reference, { amount, live, payer = ana } = {}) => {
    const { order, payment } = await saleOf(reference);
    const event = paidSession(payment.stripeCheckoutSessionId, amount ?? order.total, { currency: order.currency.toLowerCase(), ...payer });
    await sendWebhook(t, live ? { ...event, livemode: true } : event);
    return payment.stripeCheckoutSessionId;
  };
  return {
    t, admin, stripe, resend, ...store, ids: { ...store.ids, foreign }, request, saleOf,
    // What the app's backend asks: what a buyer has and can buy, and the pass of a product.
    lookup: async (email = EMAIL) => (await request(OWNED, { offerId, email })).body,
    pass: (productId, email = EMAIL) => request(CHECKOUT, { offerId, productId, email }),
    passOf: url => new URL(url).hash.slice(1),
    // Ana buys the app at its checkout, with the extras named. Returns the Stripe session.
    buy: async (upsellProductIds = [], extra = {}) => {
      const session = await startCheckout(t, { subdomain: 'fitness', upsellProductIds, ...extra });
      await sendWebhook(t, paidSession(session.sessionId, session.total, { currency: session.currency.toLowerCase(), ...ana }));
      return session.sessionId;
    },
    // She takes the post-purchase offer on the page of that purchase.
    startPost: parentSessionId => t.action(api.checkout.startPostPurchase, { parentSessionId, attemptId: crypto.randomUUID(), via: 'path' }),
    // She pays the order of a pass (or of a session).
    pay: settle,
    // The pass of a product, paid. Returns its address.
    buyFromApp: async productId => {
      const { body } = await request(CHECKOUT, { offerId, productId, email: EMAIL });
      await settle(body.url);
      return body.url;
    },
    refund: sessionId => sendWebhook(t, stripeEvent('charge.refunded', { payment_intent: `pi_${sessionId}`, refunded: true })),
    // A charge given back before it ever delivered keeps no marker of the access it gave.
    neverDelivered: async reference => {
      const { payment } = await saleOf(reference);
      await t.run(ctx => ctx.db.patch(payment._id, { accessGrantedAt: undefined }));
    },
    // A dispute the seller lost, as it leaves the order and its payment.
    lose: async reference => {
      const { payment, order } = await saleOf(reference);
      await t.run(async ctx => {
        await ctx.db.patch(order._id, { status: 'lost' });
        await ctx.db.patch(payment._id, { status: 'lost' });
      });
    },
    // The day's rates, for a buyer who pays in another currency; `fetchedAt` in the past ages them.
    rates: (fetchedAt = Date.now()) => t.run(async ctx => {
      const row = await ctx.db.query('fxRates').first();
      const data = { base: 'USD', date: '2026-12-13', rates: { MXN: 19.8847, JPY: 155.3 }, chargeable: ['USD', 'MXN', 'JPY'], fetchedAt };
      if (row) await ctx.db.replace(row._id, data); else await ctx.db.insert('fxRates', data);
    }),
  };
}
