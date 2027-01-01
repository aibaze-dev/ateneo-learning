import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, internal } from './api';
import { backend, signedIn, mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, paidSession, openStore, openCheckout, startCheckout, rows, WEBHOOK_SECRET, ADMIN } from './helpers';
import { accessOrders, ownedProductIds } from '../convex/lib/deliveries';

beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const KEY = 'ana@example.com';
const ana = { customer_details: { email: 'Ana@Example.com', name: 'Ana' } };

async function campaign() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const store = await openStore(admin, {
    subdomain: 'curso', bonuses: [{ key: 'bonus', name: 'Recetario' }],
    upsells: [{ key: 'extra', name: 'Plan de 30 días', price: 900 }, { key: 'other', name: 'Lista de compras', price: 500 }],
    post: { key: 'post', name: 'Curso avanzado', price: 4700 },
  });
  await openCheckout(admin, store.storeId, 'curso');
  mockStripe(); mockResend(); mockDiscord();
  return { t, ...store };
}

const buy = async (t, amount, upsellProductIds = []) => {
  const { sessionId } = await startCheckout(t, { subdomain: 'curso', upsellProductIds });
  await sendWebhook(t, paidSession(sessionId, amount, ana));
  return sessionId;
};
const access = (t, offerId) => t.run(ctx => accessOrders(ctx, offerId, KEY));
const owned = (t, offerId) => t.run(ctx => ownedProductIds(ctx, offerId, KEY));
const exists = (t, offerId, productId) => t.query(internal.orders.hasPaidOrder, { offerId, email: KEY, ...(productId ? { productId } : {}) });

describe('the products a buyer has access to', () => {
  it('lists each product once, from every order that gives access and from no other', async () => {
    const { t, offerId, ids } = await campaign();
    expect(await access(t, offerId)).toEqual([]);
    expect(await owned(t, offerId)).toEqual([]);

    const sessionId = await buy(t, 3600, [ids.extra]);
    const post = await t.action(api.checkout.startPostPurchase, { parentSessionId: sessionId, attemptId: crypto.randomUUID(), via: 'path' });
    // An order that was opened and not paid gives nothing.
    expect((await owned(t, offerId)).sort()).toEqual([ids.main, ids.bonus, ids.extra].sort());
    await sendWebhook(t, paidSession(post.sessionId, 4700, ana));
    // The same buyer buys the main product again: it and its bonus are in two orders.
    await buy(t, 2700);

    expect(await access(t, offerId)).toHaveLength(3);
    expect((await owned(t, offerId)).sort()).toEqual([ids.main, ids.bonus, ids.extra, ids.post].sort());
    expect(await t.run(ctx => ownedProductIds(ctx, offerId, 'otra@example.com'))).toEqual([]);
  });

  it('keeps a refunded order only while its payment holds the access it granted', async () => {
    const { t, offerId, ids } = await campaign();
    const sessionId = await buy(t, 2700);
    await sendWebhook(t, stripeEvent('charge.refunded', { payment_intent: `pi_${sessionId}`, refunded: true }));
    expect((await access(t, offerId)).map(order => order.status)).toEqual(['refunded']);
    expect(await exists(t, offerId)).toBe(true);
    expect(await exists(t, offerId, ids.main)).toBe(true);

    // A charge given back before it ever delivered has no marker.
    const [tx] = await rows(t, 'transactions');
    await t.run(ctx => ctx.db.patch(tx._id, { accessGrantedAt: undefined }));
    expect(await access(t, offerId)).toEqual([]);
    expect(await owned(t, offerId)).toEqual([]);
    expect(await exists(t, offerId)).toBe(false);
    expect(await exists(t, offerId, ids.main)).toBe(false);
  });
});
