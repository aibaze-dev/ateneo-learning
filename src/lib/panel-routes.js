export const offersPath = '/panel/ofertas';
export const offerPath = offerId => `${offersPath}/${offerId}`;
export const productsPath = offerId => `${offerPath(offerId)}/productos`;
export const storePath = storeId => `/panel/tiendas/${storeId}`;

// Switching stores keeps the section, but leaves resource-specific editors.
export function storeSwitchPath(pathname, nextStoreId) {
  const match = pathname.match(/^\/panel\/tiendas\/[^/]+\/(analiticas|configuracion|precios|landings|quiz|custom|contactos|landing|checkout|cobros|fallidos|soporte)(?:\/|$)/);
  return `${storePath(nextStoreId)}${match ? `/${match[1]}` : ''}`;
}
