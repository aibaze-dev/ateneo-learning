// Every address of the panel is written here, once: the screens, the menu, the <Route> patterns
// and the links between screens all come from these helpers.

export const panelPath = '/panel';

// The screens that belong to no offer.
export const globalPath = `${panelPath}/global`;
export const globalAnalyticsPath = `${globalPath}/analiticas`;
export const globalRecoveryPath = `${globalPath}/recuperacion`;
export const globalMetaAdsPath = `${globalPath}/meta-ads`;
export const languagesPath = `${panelPath}/idiomas`;
export const offersPath = `${panelPath}/ofertas`;
export const newOfferPath = `${offersPath}/nueva`;
export const storesPath = `${panelPath}/tiendas`;

// The sections of an offer and of one of its markets: the last segment of their address. The
// home of each one has no segment.
export const OFFER_SECTIONS = {
  products: 'productos',
  checkout: 'checkout',
  languages: 'idiomas',
  postPurchase: 'post-compra',
  downsell: 'downsell',
  settings: 'configuracion',
};
export const STORE_SECTIONS = {
  prices: 'precios',
  analytics: 'analiticas',
  landings: 'landings',
  quiz: 'quiz',
  custom: 'custom',
  contacts: 'contactos',
  orders: 'cobros',
  failed: 'fallidos',
  support: 'soporte',
  settings: 'configuracion',
};
// What a link carries besides its address.
export const QUERY = { order: 'pedido', language: 'idioma', market: 'mercado', role: 'rol', recoveryErrors: 'errores' };
// The switch on a market's home that opens its checkout without a landing or a quiz.
export const DIRECT_CHECKOUT_ID = 'checkout-directo';

const withSection = (base, section) => (section ? `${base}/${section}` : base);
const withQuery = (path, name, value) => (value ? `${path}?${name}=${value}` : path);

export const offerPath = offerId => `${offersPath}/${offerId}`;
export const offerSectionPath = (offerId, section) => withSection(offerPath(offerId), section);
export const productsPath = offerId => offerSectionPath(offerId, OFFER_SECTIONS.products);
// One product; `language` opens the tab of that language.
export const productPath = (offerId, productId, language) => withQuery(`${productsPath(offerId)}/${productId}`, QUERY.language, language);
// The form of a new product, already placed in a role (main, bonus, upsell, post_purchase).
export const newProductPath = (offerId, role) => withQuery(`${productsPath(offerId)}/nuevo`, QUERY.role, role);
// The checkout of an offer, previewed in one of its markets; `hash` opens a section of the editor.
export const offerCheckoutPath = (offerId, storeId, hash = '') => `${withQuery(offerSectionPath(offerId, OFFER_SECTIONS.checkout), QUERY.market, storeId)}${hash}`;
// The same screen, on the market the seller picks in it.
export const marketSearch = storeId => `?${QUERY.market}=${storeId}`;
// The translations of an offer in one language.
export const offerLanguagesPath = (offerId, language) => withQuery(offerSectionPath(offerId, OFFER_SECTIONS.languages), QUERY.language, language);

export const storePath = storeId => `${storesPath}/${storeId}`;
export const storeSectionPath = (storeId, section) => withSection(storePath(storeId), section);
// Where picking a market leads: straight to its numbers. Its home is one more section of the menu.
export const marketEntryPath = storeId => storeSectionPath(storeId, STORE_SECTIONS.analytics);
export const orderPath = (storeId, orderId) => withQuery(storeSectionPath(storeId, STORE_SECTIONS.orders), QUERY.order, orderId);
export const recoveryErrorsPath = (storeId, flow) => withQuery(storeSectionPath(storeId, STORE_SECTIONS.failed), QUERY.recoveryErrors, flow);
export const directCheckoutPath = storeId => `${storePath(storeId)}#${DIRECT_CHECKOUT_ID}`;

// A path as the panel's own <Routes> declares it: relative to where the panel is mounted.
export const panelRoute = path => path.slice(panelPath.length + 1);

// Switching stores keeps the section, but leaves resource-specific editors. From anywhere else,
// the home of a market included, it opens the market where picking it always does.
const storeSection = new RegExp(`^${storePath('[^/]+')}/(${Object.values(STORE_SECTIONS).join('|')})(?:/|$)`);
export function storeSwitchPath(pathname, nextStoreId) {
  const section = pathname.match(storeSection)?.[1];
  return section ? storeSectionPath(nextStoreId, section) : marketEntryPath(nextStoreId);
}
