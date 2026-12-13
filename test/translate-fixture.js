import { api } from './api';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { ADMIN, backend, signedIn, openStore, openCheckout } from './helpers';

// What the tests of the translation of an offer share: an offer written in Spanish, the markets
// it opens in other languages, and the panel's calls that translate and correct its texts.

// Every text the translator was asked for (`calls` is what mockTranslator returns).
export const sent = calls => calls.flatMap(call => JSON.parse(call.messages[0].content));

// An offer written in Spanish and its Spanish store, selling at «tienda» with its checkout on its
// own. Every product has a file in each of `languages`.
export const spanishOffer = languages => async (offer = {}) => {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId, ids } = await openStore(admin, { name: 'Tienda', language: 'es', languages, main: { key: 'main', name: 'Ebook', price: 2700 }, ...offer });
  await openCheckout(admin, storeId, 'tienda');
  return { t, admin, offerId, storeId, ids, main: ids.main };
};
// What the checkout's editor sends: its defaults in Spanish, plus what the seller wrote.
export const saveCheckout = (f, draft) => f.admin.mutation(api.offer_checkout.saveDraft, { offerId: f.offerId, content: normalizeCheckout(draft, 'es') });
export const publishCheckout = f => f.admin.mutation(api.offer_checkout.publish, { offerId: f.offerId });
// Another store of the offer, selling at «tienda-<language>» once its products are translated.
export const open = async (f, language, extra = {}) => {
  const id = await f.admin.mutation(api.stores.create, { offerId: f.offerId, language, status: 'active', subdomain: `tienda-${language}`, prices: [{ productId: f.main, price: 2700 }], ...extra });
  await openCheckout(f.admin, id);
  return id;
};
export const status = async (f, language = 'pt') => (await f.admin.query(api.translations.status, { offerId: f.offerId })).languages.find(row => row.language === language);
export const list = (f, language = 'pt') => f.admin.query(api.translations.list, { offerId: f.offerId, language });
export const row = async (f, source, language = 'pt') => (await list(f, language)).texts.find(item => item.source === source);
export const translate = (f, language = 'pt') => f.admin.action(api.translations.translatePending, { offerId: f.offerId, language });
export const saveText = (f, key, text, language = 'pt') => f.admin.mutation(api.translations.saveText, { offerId: f.offerId, language, key, text });
export const setMedia = (f, key, url, language = 'pt') => f.admin.mutation(api.translations.setMedia, { offerId: f.offerId, language, key, url });
export const checkout = (f, subdomain) => f.t.query(api.storefront.getCheckout, { subdomain });

export const PAY = 'Comprar por {importe}';
export const BRAND = 'Finanzas claras';
export const footer = (brandName, termsUrl = '') => ({ brandName, termsUrl, privacyUrl: '' });
