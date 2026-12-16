import { STORE_SECTIONS, directCheckoutPath, newProductPath, offerCheckoutPath, offerLanguagesPath, productPath, storePath, storeSectionPath } from '@/lib/panel-routes.js';
import { PRODUCT_ROLE } from '../products/product-roles.js';

// Where the seller fixes what the server says a market lacks before it can sell (`issues` of
// offers.checklist, from convex/lib/sale.ts saleIssues). The text of each one is the server's
// `message`; the panel only knows which screen each `kind` leads to.
const ISSUE_PATHS = {
  main: (market, offerId) => newProductPath(offerId, 'main'),
  price: market => storeSectionPath(market.storeId, STORE_SECTIONS.prices),
  file: (market, offerId, issue) => productPath(offerId, issue.productId, market.language),
  translation: (market, offerId) => offerLanguagesPath(offerId, market.language),
};

// Whether a market sells and what it still lacks: the one place the panel decides it. `market`
// is a row of offers.checklist. `required` keeps it from selling, `pending` and `optional` do not.
// Count actions, not strings. A required product translation is already a sales
// blocker, so it must not be listed a second time under translations.
export function marketStatus(market, offerId) {
  const languages = offerLanguagesPath(offerId, market.language);
  const settings = storeSectionPath(market.storeId, STORE_SECTIONS.settings);
  const prices = storeSectionPath(market.storeId, STORE_SECTIONS.prices);
  const required = market.issues.map(issue => ({
    label: issue.message, to: ISSUE_PATHS[issue.kind]?.(market, offerId, issue) ?? storePath(market.storeId),
  }));
  // The server sends these three as facts of the market, without an issue or a message of their own.
  if (!market.subdomain) required.push({ label: 'Definir el subdominio', to: settings });
  if (!market.published) required.push({
    label: 'Publicar una landing o un quiz', to: storeSectionPath(market.storeId, STORE_SECTIONS.landings), checkout: directCheckoutPath(market.storeId),
  });
  if (market.status !== 'active') required.push({ label: 'Activar el mercado en borrador', to: settings });

  const blocked = new Set(market.issues.filter(issue => issue.kind === 'translation').map(issue => issue.productId));
  const pending = market.pendingProducts.filter(item => !blocked.has(item.productId)).map(item => ({
    label: `Traducir ${PRODUCT_ROLE[item.role].singular} «${item.name}»`, to: languages,
  }));
  const texts = market.pendingTexts - market.pendingProducts.length;
  if (texts) pending.push({ label: `Traducir ${texts} ${texts === 1 ? 'texto' : 'textos'} de la oferta`, to: languages });
  if (market.changes?.checkout) pending.push({ label: 'Revisar cambios sin publicar del checkout de la oferta', to: offerCheckoutPath(offerId, market.storeId) });
  if (market.changes?.custom) pending.push({ label: 'Revisar cambios sin publicar de la landing custom', to: storeSectionPath(market.storeId, STORE_SECTIONS.custom) });
  if (market.changes?.quiz) pending.push({ label: 'Revisar cambios sin publicar del quiz', to: storeSectionPath(market.storeId, STORE_SECTIONS.quiz) });
  const optional = market.unpriced.map(item => ({ label: `Poner precio a ${PRODUCT_ROLE[item.role].withArticle} · ${item.name}`, to: prices }));
  return { required, pending, optional, count: required.length + pending.length, selling: required.length === 0 };
}

export function taskSummary({ selling, count }) {
  if (!count) return 'En venta';
  if (selling) return `En venta · ${count} ${count === 1 ? 'tarea' : 'tareas'}`;
  return `${count} ${count === 1 ? 'pendiente' : 'pendientes'}`;
}
