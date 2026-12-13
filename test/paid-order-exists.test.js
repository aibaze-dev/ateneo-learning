import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, content, openStore, WEBHOOK_SECRET } from './helpers';

const ADMIN = 'owner@example.com';
const KEY = 'lookup-key-test-only';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  vi.stubEnv('ORDER_LOOKUP_API_KEY', KEY);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const publish = async (admin, storeId, subdomain) => {
  await admin.mutation(api.landings.saveDraft, { storeId, subdomain, template: 'classic', draft: content });
  await admin.mutation(api.landings.publish, { storeId });
};

async function campaign(name = 'Campaña', subdomain = 'inversion') {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const store = await openStore(admin, { translated: true, name, subdomain, languages: ['en', 'es'], post: { key: 'post', name: 'Curso avanzado', price: 4700, enabled: false } });
  await publish(admin, store.storeId, subdomain);
  return { t, admin, ...store };
}

const start = (t, subdomain = 'inversion') => t.action(api.checkout.start, { subdomain, upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', elements: true });
const pay = (t, sessionId, email) => sendWebhook(t, stripeEvent('checkout.session.completed', {
  id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: 2700, currency: 'usd',
  customer_details: { email, name: 'Compradora' },
}));
const check = (t, body, key = KEY) => t.fetch('/api/orders/paid-exists', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const exists = async (t, offerId, email) => (await (await check(t, { offerId, email })).json()).exists;

describe('POST /api/orders/paid-exists', () => {
  it('finds a paid order ignoring case and spaces in the email, and returns only a boolean', async () => {
    const { t, offerId } = await campaign();
    mockStripe(); mockResend(); mockDiscord();
    const { sessionId } = await start(t);
    await pay(t, sessionId, 'Ana.Perez@Example.COM');
    const response = await check(t, { offerId, email: '  ana.perez@example.com ' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ exists: true });
    expect(await exists(t, offerId, 'ANA.PEREZ@EXAMPLE.COM')).toBe(true);
    expect(await exists(t, offerId, 'ana.perez @example.com\n')).toBe(true);
    expect(await exists(t, offerId, 'otra@example.com')).toBe(false);
    expect(await exists(t, offerId, 'ana.perez+1@example.com')).toBe(false);
  });

  it('ignores orders that are not paid, including a draft email on a pending order', async () => {
    const { t, offerId } = await campaign();
    mockStripe();
    const { sessionId } = await start(t);
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'borrador@example.com', name: 'Borrador' });
    expect(await exists(t, offerId, 'borrador@example.com')).toBe(false);
  });

  it('is scoped to the offer, whichever of its stores sold', async () => {
    const { t, admin, offerId, storeId, ids } = await campaign();
    const spanish = await admin.mutation(api.stores.create, { offerId, language: 'es', status: 'active', subdomain: 'inversion-es', prices: [{ productId: ids.main, price: 2700 }] });
    // The landing published from the first store is the offer's: the Spanish store shows it too.
    mockStripe(); mockResend(); mockDiscord();
    const { sessionId } = await start(t, 'inversion-es');
    await pay(t, sessionId, 'ana@example.com');
    const other = await openStore(admin, { name: 'Otra', main: { key: 'main', name: 'Otro ebook', price: 1000 } });
    expect(await exists(t, offerId, 'ana@example.com')).toBe(true);
    expect(await exists(t, other.offerId, 'ana@example.com')).toBe(false);
    // The id of a store is not the id of its offer.
    expect(await exists(t, spanish, 'ana@example.com')).toBe(false);
    expect(await exists(t, storeId, 'ana@example.com')).toBe(false);
  });

  it('is false again once the order is refunded', async () => {
    const { t, offerId } = await campaign();
    mockStripe(); mockResend(); mockDiscord();
    const { sessionId } = await start(t);
    await pay(t, sessionId, 'ana@example.com');
    await sendWebhook(t, stripeEvent('charge.refunded', { payment_intent: `pi_${sessionId}`, refunded: true }));
    expect(await exists(t, offerId, 'ana@example.com')).toBe(false);
  });

  it('answers false for a malformed or unknown offer id', async () => {
    const { t } = await campaign();
    expect(await exists(t, 'no-es-un-id', 'ana@example.com')).toBe(false);
  });

  it('requires the shared key and valid input', async () => {
    const { t, offerId, storeId } = await campaign();
    expect((await check(t, { offerId, email: 'a@b.co' }, null)).status).toBe(401);
    expect((await check(t, { offerId, email: 'a@b.co' }, 'otra-clave')).status).toBe(401);
    expect((await check(t, { offerId })).status).toBe(400);
    expect((await check(t, { email: 'a@b.co' })).status).toBe(400);
    // The body of the previous version, by store, is no longer a valid request.
    expect((await check(t, { storeId, email: 'a@b.co' })).status).toBe(400);
    expect((await check(t, { offerId, email: 42 })).status).toBe(400);
    expect((await check(t, 'no json')).status).toBe(400);
    vi.stubEnv('ORDER_LOOKUP_API_KEY', '');
    expect((await check(t, { offerId, email: 'a@b.co' })).status).toBe(503);
  });
});
