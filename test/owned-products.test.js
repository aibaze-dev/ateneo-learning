import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, mockResend, stripeEvent, sendWebhook, paidSession, openStore, openCheckout, startCheckout, rows, WEBHOOK_SECRET, ADMIN } from './helpers';

const KEY = 'lookup-key-test-only';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const OWNED = '/api/orders/owned-products';
const EXISTS = '/api/orders/paid-exists';
const ROUTES = [EXISTS, OWNED];
// What each route answers about a buyer with nothing.
const NOTHING = { [EXISTS]: { exists: false }, [OWNED]: { ownedProductIds: [], purchasable: [] } };

// Ana pays with one spelling of her address and the app asks with another.
const ana = { customer_details: { email: 'Ana@Example.com', name: 'Ana' } };
const EMAIL = '  ANA@example.COM ';

// An offer with every kind of product, selling in two markets.
async function campaign({ bonuses = [{ key: 'bonus', name: 'Recetario' }] } = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const store = await openStore(admin, {
    translated: true, languages: ['en', 'es'], subdomain: 'curso', bonuses,
    upsells: [{ key: 'extra', name: 'Plan de 30 días', price: 900 }, { key: 'other', name: 'Lista de compras', price: 500 }],
    post: { key: 'post', name: 'Curso avanzado', price: 4700 },
  });
  await openCheckout(admin, store.storeId, 'curso');
  const spanish = await admin.mutation(api.stores.create, { offerId: store.offerId, language: 'es', status: 'active', subdomain: 'curso-es', prices: store.prices });
  await openCheckout(admin, spanish);
  mockStripe(); mockResend();
  return { t, admin, ...store };
}

const call = (t, path, body, key) => t.fetch(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const answer = async (t, path, body, key) => {
  const response = await call(t, path, body, key);
  expect(response.status).toBe(200);
  return response.json();
};

const open = (t, upsellProductIds = [], subdomain = 'curso') => startCheckout(t, { subdomain, upsellProductIds });
const buy = async (t, amount, upsellProductIds, subdomain) => {
  const { sessionId } = await open(t, upsellProductIds, subdomain);
  await sendWebhook(t, paidSession(sessionId, amount, ana));
  return sessionId;
};
const buyPost = async (t, parentSessionId) => {
  const { sessionId } = await t.action(api.checkout.startPostPurchase, { parentSessionId, attemptId: crypto.randomUUID(), via: 'path' });
  await sendWebhook(t, paidSession(sessionId, 4700, ana));
};
const refund = (t, sessionId) => sendWebhook(t, stripeEvent('charge.refunded', { payment_intent: `pi_${sessionId}`, refunded: true }));
// The order of a checkout session and its payment, as the database has them.
const sale = async (t, sessionId) => {
  const payment = (await rows(t, 'transactions')).find(row => row.stripeCheckoutSessionId === sessionId);
  return { payment, order: (await rows(t, 'orders')).find(row => row._id === payment.orderId) };
};
// A charge given back before it ever delivered keeps no marker of the access it gave.
const neverDelivered = async (t, sessionId) => {
  const { payment } = await sale(t, sessionId);
  await t.run(ctx => ctx.db.patch(payment._id, { accessGrantedAt: undefined }));
};
// A dispute the seller lost, as it leaves the order and its payment (test/disputes.test.js
// covers how Stripe gets them there).
const lose = async (t, sessionId) => {
  const { payment, order } = await sale(t, sessionId);
  await t.run(async ctx => {
    await ctx.db.patch(order._id, { status: 'lost' });
    await ctx.db.patch(payment._id, { status: 'lost' });
  });
};

// Each case buys something and names the products Ana ends up with, by their key in the offer.
const CASES = [
  ['nothing was bought', {}, async () => []],
  ['only the main product was bought', { bonuses: [] }, async ({ t }) => {
    await buy(t, 2700);
    return ['main'];
  }],
  ['the main product came with its bonuses', { bonuses: [{ key: 'bonus', name: 'Recetario' }, { key: 'guide', name: 'Guía rápida' }] }, async ({ t }) => {
    await buy(t, 2700);
    return ['main', 'bonus', 'guide'];
  }],
  ['the checkout added several extras', {}, async ({ t, ids }) => {
    await buy(t, 4100, [ids.extra, ids.other]);
    return ['main', 'bonus', 'extra', 'other'];
  }],
  ['the post-purchase offer was taken', {}, async ({ t }) => {
    await buyPost(t, await buy(t, 2700));
    return ['main', 'bonus', 'post'];
  }],
  ['the purchases were made at different times, with products in more than one order', {}, async ({ t, ids }) => {
    await buyPost(t, await buy(t, 3600, [ids.extra]));
    await buy(t, 3200, [ids.other]);
    await buy(t, 3600, [ids.extra]);
    expect((await rows(t, 'orders')).map(order => order.status)).toEqual(['paid', 'paid', 'paid', 'paid']);
    return ['main', 'bonus', 'extra', 'other', 'post'];
  }],
  ['the purchases were made in two markets of the offer', {}, async ({ t, ids }) => {
    await buy(t, 2700);
    await buy(t, 3600, [ids.extra], 'curso-es');
    expect(new Set((await rows(t, 'orders')).map(order => order.storeId)).size).toBe(2);
    return ['main', 'bonus', 'extra'];
  }],
  ['the order was opened and never paid', {}, async ({ t, ids }) => {
    const { sessionId } = await open(t, [ids.extra]);
    expect((await sale(t, sessionId)).order.status).toBe('pending');
    return [];
  }],
  ['the payment is held for review', {}, async ({ t, ids }) => {
    const { sessionId } = await open(t, [ids.extra]);
    // Stripe charged another amount than the order's.
    await sendWebhook(t, paidSession(sessionId, 100, ana));
    expect((await sale(t, sessionId)).order.status).toBe('needs_review');
    return [];
  }],
  ['only one of two orders is paid, the other one is in review', {}, async ({ t, ids }) => {
    await buy(t, 2700);
    const { sessionId } = await open(t, [ids.extra]);
    await sendWebhook(t, paidSession(sessionId, 100, ana));
    return ['main', 'bonus'];
  }],
  ['the order was refunded after it delivered', {}, async ({ t, ids }) => {
    const sessionId = await buy(t, 3600, [ids.extra]);
    await refund(t, sessionId);
    expect((await sale(t, sessionId)).order.status).toBe('refunded');
    return ['main', 'bonus', 'extra'];
  }],
  ['the order was refunded before it ever delivered', {}, async ({ t, ids }) => {
    const sessionId = await buy(t, 3600, [ids.extra]);
    await refund(t, sessionId);
    await neverDelivered(t, sessionId);
    return [];
  }],
  ['a dispute was lost after the order delivered', {}, async ({ t }) => {
    await lose(t, await buy(t, 2700));
    return ['main', 'bonus'];
  }],
  ['a dispute was lost on an order that never delivered', {}, async ({ t }) => {
    const sessionId = await buy(t, 2700);
    await lose(t, sessionId);
    await neverDelivered(t, sessionId);
    return [];
  }],
  // The app lets in whoever owns its main product: an add-on alone is not that.
  ['an add-on is left without the main purchase that brought it', {}, async ({ t }) => {
    const sessionId = await buy(t, 2700);
    await buyPost(t, sessionId);
    await refund(t, sessionId);
    await neverDelivered(t, sessionId);
    return ['post'];
  }],
];

describe('POST /api/orders/owned-products', () => {
  it.each(CASES)('lists what the buyer has access to when %s', async (_name, options, purchases) => {
    const fixture = await campaign(options);
    const { t, offerId, ids } = fixture;
    const expected = (await purchases(fixture)).map(name => ids[name]).sort();
    const body = { offerId, email: EMAIL };

    const owned = await answer(t, OWNED, body, KEY);
    // The two fields of the contract and nothing else; each product once.
    expect(owned).toEqual({ ownedProductIds: expect.any(Array), purchasable: [] });
    expect([...owned.ownedProductIds].sort()).toEqual(expected);
    // The address as Ana typed it reads the same.
    expect(await answer(t, OWNED, { offerId, email: ana.customer_details.email }, KEY)).toEqual(owned);

    // paid-exists agrees product by product, and without one it is «has anything».
    for (const productId of Object.values(ids)) {
      expect(await answer(t, EXISTS, { ...body, productId }, KEY)).toEqual({ exists: expected.includes(productId) });
    }
    expect(await answer(t, EXISTS, body, KEY)).toEqual({ exists: expected.length > 0 });
    // Nobody else owns any of it.
    expect(await answer(t, OWNED, { offerId, email: 'otra@example.com' }, KEY)).toEqual(NOTHING[OWNED]);
  });

  it('answers nothing for another offer, an id that is not an offer and a malformed one', async () => {
    const { t, admin, offerId, storeId } = await campaign();
    await buy(t, 2700);
    const other = await openStore(admin, { name: 'Otra', subdomain: 'otra' });
    expect((await answer(t, OWNED, { offerId, email: EMAIL }, KEY)).ownedProductIds).toHaveLength(2);
    for (const id of [other.offerId, storeId, 'no-es-un-id']) {
      expect(await answer(t, OWNED, { offerId: id, email: EMAIL }, KEY)).toEqual(NOTHING[OWNED]);
    }
  });
});

describe('the key of the buyer lookups', () => {
  const body = offerId => ({ offerId, email: EMAIL });
  const refused = async (t, path, payload, key, status, error) => {
    const response = await call(t, path, payload, key);
    expect([response.status, await response.json()]).toEqual([status, { error }]);
  };
  async function offers() {
    const fixture = await campaign();
    return { ...fixture, other: await openStore(fixture.admin, { name: 'Otra', subdomain: 'otra' }) };
  }

  it.each(ROUTES)('%s takes the key of the deployment for any offer, and no other', async path => {
    const { t, offerId, other } = await offers();
    await buy(t, 2700);
    expect(await answer(t, path, body(offerId), KEY)).not.toEqual(NOTHING[path]);
    for (const id of [other.offerId, 'no-es-un-id']) expect(await answer(t, path, body(id), KEY)).toEqual(NOTHING[path]);

    for (const wrong of [null, 'otra-clave', KEY.toUpperCase(), `${KEY}0`]) {
      await refused(t, path, body(offerId), wrong, 401, 'unauthorized');
      // The key is checked before the body is read.
      await refused(t, path, 'no json', wrong, 401, 'unauthorized');
    }
  });

  it.each(ROUTES)('%s asks for the offer and the email once the key is good', async path => {
    const { t, offerId } = await offers();
    for (const invalid of [
      { offerId }, { offerId, email: '' }, { offerId, email: 42 }, { offerId, email: null }, { offerId, email: `${'a'.repeat(320)}@b.co` },
      { email: EMAIL }, { offerId: '', email: EMAIL }, { offerId: 42, email: EMAIL }, 'no json', '[]', 'null', '"texto"',
    ]) {
      await refused(t, path, invalid, KEY, 400, 'invalid_request');
    }
  });

  it.each(ROUTES)('%s is not set up while the deployment has no key', async path => {
    const { t, offerId } = await offers();
    vi.stubEnv('ORDER_LOOKUP_API_KEY', '');
    for (const key of [KEY, 'otra-clave', null]) await refused(t, path, body(offerId), key, 503, 'not_configured');
    await refused(t, path, 'no json', null, 503, 'not_configured');
  });
});
