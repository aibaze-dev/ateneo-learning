import { checkoutOptions } from './checkout-copy.js';

// What a store sells with (checkout, /oferta, /gracias, their popups and the post-purchase
// offer) is edited and published from Checkout, apart from the landing. Both are saved as the
// same kind of document; these are the parts of it that belong to the checkout.
// The list matches `purchaseFields` in convex/schema.ts.
export const PURCHASE_KEYS = ['postLabels', 'postOptions', 'backPopup', 'popupOptions', 'checkout', 'purchaseStyle', 'postPurchase', 'postPurchaseBenefits', 'postPurchaseVideo'];
// One fact for the whole store: the landing's while a landing is published, the checkout's otherwise.
export const SHARED_KEYS = ['guarantee', 'footer'];

// `base` with the checkout's parts taken from `purchase`. The text next to the checkout timer
// lives inside the landing's offer bar and is the checkout's too.
export function withPurchase(base, purchase, { shared = false } = {}) {
  if (!purchase) return base;
  const result = { ...base };
  for (const key of shared ? [...PURCHASE_KEYS, ...SHARED_KEYS] : PURCHASE_KEYS) {
    if (purchase[key] === undefined) delete result[key];
    else result[key] = purchase[key];
  }
  const timerLabel = purchase.promotion?.timerLabel;
  if (base.promotion && timerLabel !== undefined) result.promotion = { ...base.promotion, timerLabel };
  return result;
}

// Only the checkout's parts, to tell whether it has saved changes that are not live yet.
function purchasePart(content, shared) {
  if (!content) return '';
  const { postLabels, postPurchase, backPopup, checkout, ...settings } = withPurchase({}, content, { shared });
  return JSON.stringify({ ...settings, checkout: checkoutOptions(checkout) });
}
export const purchasePending = (draft, published, { shared = false } = {}) => Boolean(draft) && purchasePart(draft, shared) !== purchasePart(published, shared);

// A color as the purchase pages take it: a six-digit hex.
export const isHexColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
// The color of the purchase pages: the checkout's own, then the one sent with the custom landing
// the store shows, then the quiz's while no landing is published, then the one saved with the
// classic landing.
export function purchaseAccent({ own, customColor, quizColor, landingAccent } = {}) {
  if (isHexColor(own)) return { accentColor: own, source: 'own' };
  if (isHexColor(customColor)) return { accentColor: customColor, source: 'custom' };
  if (isHexColor(quizColor)) return { accentColor: quizColor, source: 'quiz' };
  return { accentColor: landingAccent || '', source: 'landing' };
}

// The color sent with a custom landing (`custom`: its row) counts while that landing is what the
// store's address shows. The checkout's draft takes the draft's color, also before the first
// publication unless a classic landing holds the address (`classicLive`).
export function customLandingColor(custom, { draft = false, classicLive = false } = {}) {
  if (!custom) return null;
  if (!draft) return custom.customPublicationId ? custom.customPublicationColor ?? null : null;
  return custom.customPublicationId || (custom.customDraftId && !classicLive) ? custom.customDraftColor ?? null : null;
}
