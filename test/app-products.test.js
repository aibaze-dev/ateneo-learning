import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, content, product, openStore, WEBHOOK_SECRET } from './helpers';

const ADMIN = 'owner@example.com';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const APP_URL = 'https://app.example.com/entrar';
const app = (overrides = {}) => product('Mi App', 'app', 'main', [], { description: 'Una web-app externa', type: 'app', appUrl: APP_URL, files: undefined, ...overrides });
const pdf = [{ language: 'en', deliverables: [{ title: 'PDF', url: 'https://files.example.com/a.pdf', kind: 'file' }] }];

async function emptyOffer() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const offerId = await admin.mutation(api.offers.create, { name: 'App', sourceLanguage: 'en' });
  return { t, admin, offerId };
}

describe('app products', () => {
  it('saves an app whose only deliverable is its link', async () => {
    const { admin, offerId } = await emptyOffer();
    // Files sent with an app are not kept: the link is all it delivers.
    const id = await admin.mutation(api.products.create, { offerId, ...app({ files: pdf }) });
    const saved = await admin.query(api.products.get, { id });
    expect(saved).toMatchObject({ type: 'app', role: 'main', name: 'Mi App', appUrl: APP_URL });
    expect(saved.files).toBeUndefined();
    // An edit keeps it an app with its link.
    await admin.mutation(api.products.update, { id, ...app({ name: 'Mi App Pro', description: 'Editada' }) });
    expect(await admin.query(api.products.get, { id })).toMatchObject({ type: 'app', name: 'Mi App Pro', description: 'Editada', appUrl: APP_URL });
  });

  it('requires exactly one valid link', async () => {
    const { admin, offerId } = await emptyOffer();
    const create = overrides => admin.mutation(api.products.create, { offerId, ...app(overrides) });
    await expect(create({ appUrl: undefined })).rejects.toThrow('Link de la app: ingresá un link.');
    // A file is not the link of an app.
    await expect(create({ appUrl: undefined, files: pdf })).rejects.toThrow('Link de la app: ingresá un link.');
    for (const appUrl of ['', '  ', 'javascript:alert(1)']) await expect(create({ appUrl })).rejects.toThrow('Link de la app');
    expect(await admin.query(api.products.list, { offerId })).toEqual([]);
  });

  it('is sold as the main product and delivers the app link, named after the product, once paid', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const { storeId, ids } = await openStore(admin, {
      name: 'App', subdomain: 'miapp',
      main: { key: 'main', name: 'Mi App', price: 2700, description: 'Una web-app externa', type: 'app', appUrl: APP_URL, files: undefined },
      post: { key: 'post', name: 'Curso', price: 4700, enabled: false },
    });
    await admin.mutation(api.landings.saveDraft, { storeId, subdomain: 'miapp', template: 'classic', draft: content });
    await admin.mutation(api.landings.publish, { storeId });
    mockStripe(); mockResend(); mockDiscord();
    const { sessionId } = await t.action(api.checkout.start, { subdomain: 'miapp', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', elements: true });
    await sendWebhook(t, stripeEvent('checkout.session.completed', {
      id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: 2700, currency: 'usd',
      customer_details: { email: 'ana@example.com', name: 'Ana' },
    }));
    const [transaction] = await t.run(ctx => ctx.db.query('transactions').collect());
    expect(transaction).toMatchObject({ status: 'paid', deliveries: [{ productName: 'Mi App', title: 'Mi App', url: APP_URL }] });
    // A rename keeps the delivered link in step with the name.
    await admin.mutation(api.products.update, { id: ids.main, ...app({ name: 'Mi App Pro' }) });
    expect((await t.query(api.storefront.getDelivery, { sessionId })).deliveries).toMatchObject([{ title: 'Mi App Pro', url: APP_URL, kind: 'link' }]);
  });
});
