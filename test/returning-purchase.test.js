import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, content, openStore } from './helpers';
import { postLabels, returnPurchaseCopy } from '../shared/purchase-copy.js';
import { dismissReminder, forgetPurchaseSession, readPurchaseSession, reminderDismissed, savePurchaseSession } from '../src/storefront/returning-purchase.js';

// The store's classic landing, saved at `subdomain` and published.
const publishLanding = async (admin, storeId, subdomain) => {
  await admin.mutation(api.landings.saveDraft, { storeId, subdomain, template: 'classic', draft: content });
  await admin.mutation(api.landings.publish, { storeId });
};

const ADMIN = 'returning-owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function store(t, admin, subdomain, status = 'active') {
  const { storeId } = await openStore(admin, { name: subdomain, status, main: { key: 'main', name: 'Libro', price: 1000 } });
  await publishLanding(admin, storeId, subdomain);
  return storeId;
}

// A Stripe session of `storeId` with the given payment status.
const purchase = (t, storeId, sessionId, status = 'paid') => t.run(async ctx => {
  const { offerId } = await ctx.db.get(storeId);
  const landing = await ctx.db.query('landings').withIndex('by_offer', q => q.eq('offerId', offerId)).first();
  const orderId = await ctx.db.insert('orders', { storeId, offerId, landingId: landing._id, attemptId: sessionId, status, currency: 'USD', total: 1000, items: [] });
  return ctx.db.insert('transactions', { orderId, status, amount: 1000, currency: 'USD', stripeCheckoutSessionId: sessionId, deliveries: [] });
});

describe('reminder on the landing for a returning buyer', () => {
  it('confirms only a paid purchase of the same active store', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const mine = await store(t, admin, 'mi-tienda');
    const other = await store(t, admin, 'otra-tienda');
    await purchase(t, mine, 'cs_test_paid');
    await purchase(t, other, 'cs_test_other');
    const transactionId = await purchase(t, mine, 'cs_test_refunded');
    await t.run(ctx => ctx.db.patch(transactionId, { status: 'refunded' }));
    await purchase(t, mine, 'cs_test_pending', 'pending');
    const ask = (subdomain, sessionId) => t.query(api.storefront.returningPurchase, { subdomain, sessionId });

    expect(await ask('mi-tienda', 'cs_test_paid')).toBe(true);
    expect(await ask('MI-TIENDA', 'cs_test_paid')).toBe(true);
    expect(await ask('otra-tienda', 'cs_test_paid')).toBe(false);
    expect(await ask('mi-tienda', 'cs_test_other')).toBe(false);
    expect(await ask('mi-tienda', 'cs_test_refunded')).toBe(false);
    expect(await ask('mi-tienda', 'cs_test_pending')).toBe(false);
    expect(await ask('mi-tienda', 'cs_test_unknown')).toBe(false);
    expect(await ask('mi-tienda', 'pi_not_a_session')).toBe(false);
    expect(await ask('no-existe', 'cs_test_paid')).toBe(false);
    // Nothing but a yes or no: no links, amounts or buyer data.
    expect(typeof await ask('mi-tienda', 'cs_test_paid')).toBe('boolean');

    await t.run(ctx => ctx.db.patch(mine, { status: 'draft' }));
    expect(await ask('mi-tienda', 'cs_test_paid')).toBe(false);
  });

  it('keeps access and the recorded order independent of new drafts and renamed products', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const { offerId, storeId, ids } = await openStore(admin, { language: 'pt', subdomain: 'antigo' });
    await publishLanding(admin, storeId, 'antigo');
    await purchase(t, storeId, 'cs_test_old');
    const old = { productId: ids.main, role: 'main', name: 'Edição antiga', price: 1000 };
    await t.run(async ctx => {
      const order = await ctx.db.query('orders').first();
      await ctx.db.patch(order._id, { items: [old], storeLanguage: 'pt' });
      const offer = await ctx.db.get(offerId);
      await ctx.db.patch(offerId, { purchasePublished: { ...offer.purchasePublished, postLabels: { paidTitle: 'Old override' } } });
      await ctx.db.patch(ids.main, { name: 'Edição nova' });
    });
    await admin.mutation(api.landings.savePurchaseDraft, { offerId, content: { ...content, purchaseStyle: { accentColor: '#056733' } } });
    const delivery = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_old' });
    expect(delivery.items[0].name).toBe(old.name);
    expect(delivery.deliveries[0].productName).toBe(old.name);
    expect(delivery.presentation.accentColor).not.toBe('#056733');
    expect(postLabels(delivery.presentation).paidTitle).toBe(postLabels({}, 'pt').paidTitle);
    expect(await t.query(api.storefront.returningPurchase, { subdomain: 'antigo', sessionId: 'cs_test_old' })).toBe(true);
  });

  it('shows its texts in the store language, English by default', () => {
    expect(returnPurchaseCopy('es').button).toBe('Ver tu compra');
    expect(returnPurchaseCopy('pt').button).toBe('Ver sua compra');
    expect(returnPurchaseCopy(undefined).button).toBe('See your purchase');
  });
});

describe('purchase saved in this browser', () => {
  function storage() {
    const data = new Map();
    return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key), data };
  }

  it('keeps one Stripe session per store, forgets it when told and remembers a closed reminder per tab', () => {
    const local = storage(); const session = storage();
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session });
    expect(readPurchaseSession('mi-tienda')).toBe('');
    savePurchaseSession('Mi-Tienda', 'cs_test_a1');
    savePurchaseSession('mi-tienda', 'not a session');
    savePurchaseSession('', 'cs_test_b2');
    expect(readPurchaseSession('mi-tienda')).toBe('cs_test_a1');
    expect(readPurchaseSession('otra-tienda')).toBe('');
    // A value written by hand that is not a session id is ignored.
    local.setItem('purchase-session:otra-tienda', 'javascript:alert(1)');
    expect(readPurchaseSession('otra-tienda')).toBe('');

    forgetPurchaseSession('mi-tienda', 'cs_test_other');
    expect(readPurchaseSession('mi-tienda')).toBe('cs_test_a1');
    forgetPurchaseSession('mi-tienda', 'cs_test_a1');
    expect(readPurchaseSession('mi-tienda')).toBe('');

    expect(reminderDismissed('mi-tienda')).toBe(false);
    dismissReminder('mi-tienda');
    expect(reminderDismissed('mi-tienda')).toBe(true);
    expect(local.data.has('purchase-reminder-closed:mi-tienda')).toBe(false);
  });

  it('shows nothing and does not fail when storage is blocked', () => {
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
    vi.stubGlobal('window', { localStorage: blocked, sessionStorage: blocked });
    expect(() => savePurchaseSession('mi-tienda', 'cs_test_a1')).not.toThrow();
    expect(readPurchaseSession('mi-tienda')).toBe('');
    expect(reminderDismissed('mi-tienda')).toBe(false);
    expect(() => dismissReminder('mi-tienda')).not.toThrow();
  });
});
