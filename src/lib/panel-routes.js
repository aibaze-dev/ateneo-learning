export const offersPath = '/panel/ofertas';
export const offerPath = offerId => `${offersPath}/${offerId}`;
export const productsPath = offerId => `${offerPath(offerId)}/productos`;
export const storePath = storeId => `/panel/tiendas/${storeId}`;
// The checkout of an offer, previewed in one of its markets; `hash` opens a section of the editor.
export const offerCheckoutPath = (offerId, storeId, hash = '') => `${offerPath(offerId)}/checkout${storeId ? `?mercado=${storeId}` : ''}${hash}`;
// The translations of an offer in one language.
export const offerLanguagesPath = (offerId, language) => `${offerPath(offerId)}/idiomas?idioma=${language}`;

// Switching stores keeps the section, but leaves resource-specific editors.
export function storeSwitchPath(pathname, nextStoreId) {
  const match = pathname.match(/^\/panel\/tiendas\/[^/]+\/(analiticas|configuracion|precios|landings|quiz|custom|contactos|cobros|fallidos|soporte)(?:\/|$)/);
  return `${storePath(nextStoreId)}${match ? `/${match[1]}` : ''}`;
}
