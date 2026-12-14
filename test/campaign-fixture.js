import { vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, content, product, openStore, openCheckout, WEBHOOK_SECRET, ADMIN, paidSession as paid, startCheckout } from './helpers';

// What the tests of a sale share: the campaign they sell, its environment, a visitor starting its
// checkout and Stripe reporting the payment.

// Registers the environment of a campaign for every test of the file that calls it.
export function campaignEnv() {
  beforeEach(() => {
    vi.stubEnv('ADMIN_EMAILS', ` ${ADMIN.toUpperCase()} , second@example.com`);
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
}

// An active campaign selling through its published checkout: main ebook $27, one bonus, two
// extras and a post-purchase offer.
// A store never changes its market: `language` opens it in another one, and `languages` are
// the ones its products have files in.
export async function campaign({ language = 'en', languages = [language] } = {}) {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids, prices } = await openStore(admin, { translated: true,
    name: 'Campaña inversión', language, languages, status: 'active', pixels: ['1234567890'],
    main: { key: 'main', name: 'Ebook principal', price: 2700 },
    bonuses: [{ key: 'bonus', name: 'Plantillas' }],
    upsells: [{ key: 'upsellA', name: 'Audiolibro', price: 900 }, { key: 'upsellB', name: 'Checklist', price: 500 }],
    post: { key: 'post', name: 'Curso avanzado', price: 4700 },
  });
  // A product of another offer: this store never sells it.
  const otherOfferId = await admin.mutation(api.offers.create, { name: 'Otra oferta', sourceLanguage: language });
  ids.other = await admin.mutation(api.products.create, { offerId: otherOfferId, ...product('Producto ajeno', 'other', 'main', [language]) });
  await admin.mutation(api.offer_checkout.saveDraft, { offerId, content });
  await admin.mutation(api.offer_checkout.publish, { offerId });
  await openCheckout(admin, storeId, 'inversion');
  return { t, admin, ids, offerId, storeId, prices };
}

// The store's price table with one entry changed (stores.setPrices takes the whole table).
export const repriced = (prices, productId, change) => prices.some(entry => entry.productId === productId)
  ? prices.map(entry => entry.productId === productId ? { ...entry, ...change } : entry)
  : [...prices, { productId, ...change }];

export const attempt = () => crypto.randomUUID();
export const start = (t, upsellProductIds = [], attemptId = attempt()) => startCheckout(t, { upsellProductIds, attemptId });
export const paidSession = (sessionId, amount, extra = {}) => paid(sessionId, amount, { customer_details: { email: 'buyer@example.com', name: 'Compradora' }, ...extra });
