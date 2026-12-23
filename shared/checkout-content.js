import { CHECKOUT_VERSION, checkoutOptions } from './checkout-copy.js';
import { POST_PURCHASE_CONTENT } from './post-purchase.js';
import { tieTexts } from './locales/index.js';
import { DEFAULT_ACCENT } from './purchase-theme.js';
import { NOTICE_REGION_BY_LANGUAGE } from './purchase-notices.js';
import { isHexColor } from './limits.js';

// The checkout of an offer: what its seller sets for /checkout, /oferta, /post-purchase, their popups
// and the post-purchase offer. It is saved on the offer and every market shows it. The fixed
// texts of those pages are not part of it: they follow the language of each market
// (shared/locales). The list matches `checkoutContent` in convex/schema.ts.
export const EMPTY_CHECKOUT = {
  version: CHECKOUT_VERSION,
  checkout: {}, postOptions: {}, popupOptions: {},
  // A hex, or empty for the default color (DEFAULT_ACCENT in purchase-theme.js).
  purchaseStyle: { accentColor: '' },
  postPurchaseBenefits: POST_PURCHASE_CONTENT.postPurchaseBenefits,
  postPurchaseVideo: POST_PURCHASE_CONTENT.postPurchaseVideo,
  guarantee: { enabled: true, mode: 'lifetime', text: '' },
  footer: { brandName: '', termsUrl: '', privacyUrl: '', refundUrl: '', statementDescriptor: '' },
};

// Pure upgrade of one version at a time. Never consult the other document
// (draft or published), nor restore content omitted by a market translation.
export function upgradeCheckout(content) {
  return {
    ...content,
    version: CHECKOUT_VERSION,
    checkout: checkoutOptions(content?.checkout, content?.version),
    guarantee: { ...EMPTY_CHECKOUT.guarantee },
  };
}

// A saved checkout with every part the form edits. `language` is the one the editor shows it in:
// a title nobody rewrote is shown in it, whatever language it was saved in (tieTexts).
export function normalizeCheckout(content = {}, language) {
  const upgraded = upgradeCheckout(content);
  const normalized = { version: upgraded.version };
  for (const [key, defaults] of Object.entries(EMPTY_CHECKOUT)) {
    if (key !== 'version') normalized[key] = tieTexts(key, { ...defaults, ...upgraded[key] }, language);
  }
  normalized.postPurchaseBenefits.items = normalized.postPurchaseBenefits.items.map(item => ({ ...item }));
  return normalized;
}

// Whether the saved draft has something the buyers do not see yet.
const comparable = content => JSON.stringify(normalizeCheckout(content, 'en'));
export const checkoutPending = (draft, published) => Boolean(draft) && comparable(draft) !== comparable(published);

// The checkout as one market shows it: the document, the color that paints its pages (its own
// or the default) and the region its example purchase notices come from.
export const shownCheckout = (content, language) => ({
  ...upgradeCheckout(content),
  style: { accentColor: isHexColor(content?.purchaseStyle?.accentColor) ? content.purchaseStyle.accentColor : DEFAULT_ACCENT },
  activity: { noticeRegion: NOTICE_REGION_BY_LANGUAGE[language] },
});
// What every page and email around a purchase is dressed with: the store's language and the
// checkout's color, brand and legal links. `content` is a shown checkout, or none.
export const purchasePresentation = (content, language) => ({
  language: language ?? '',
  accentColor: content?.style?.accentColor ?? '',
  brandName: content?.footer?.brandName ?? '',
  termsUrl: content?.footer?.termsUrl ?? '',
  privacyUrl: content?.footer?.privacyUrl ?? '',
  ...(content?.footer?.refundUrl && { refundUrl: content.footer.refundUrl }),
  ...(content?.footer?.statementDescriptor && { statementDescriptor: content.footer.statementDescriptor }),
});

// The color sent for the checkout: a six-digit hex in lower case, or '' to go back to the
// default one. null: it is neither.
export const CHECKOUT_COLOR_ERROR = 'El color tiene que ser un hex de seis dígitos, por ejemplo #7c3aed.';
export function cleanCheckoutColor(value) {
  if (typeof value !== 'string') return null;
  const color = value.trim().toLowerCase();
  return color === '' || isHexColor(color) ? color : null;
}

// The agent that built the landing sends its main color to the checkout of the offer:
// POST <site>/api/offers/checkout-color/<offerId> with { "color": "#rrggbb" } (convex/http.ts).
export const CHECKOUT_COLOR_PATH = '/api/offers/checkout-color/';

// What the seller gives that agent. `upload`: { url, token } of the deployment's upload access,
// the same one the custom landing is sent with.
export function checkoutColorPrompt({ upload, offerId, offerName = '' }) {
  if (!upload?.url || !upload.token || !offerId) throw new Error('Faltan los datos de subida para preparar el prompt.');
  const url = new URL(CHECKOUT_COLOR_PATH + encodeURIComponent(offerId), upload.url).href;
  return [
    `Configurá el color del checkout de mi oferta de Ateneo${offerName ? ` («${offerName}»)` : ''} para que combine con la landing de venta que ya tenés en este proyecto.`,
    '',
    'QUÉ COLOR MANDAR',
    'El checkout, la página de gracias, sus pop-ups y sus mails se pintan con un solo color, y de él sale toda su paleta. Mandá el color principal de la landing: el de sus botones de compra. Si el botón es un degradado, su tono más intenso; si es blanco, negro o gris, el color de acento de la marca. No toques la landing: solo leé su color.',
    '',
    'CÓMO MANDARLO',
    'Va como hex de seis dígitos, con este comando:',
    `curl -sS -X POST "${url}" -H "Authorization: Bearer ${upload.token}" -H "Content-Type: application/json" --data '{"color":"#RRGGBB"}'`,
    'Reemplazá #RRGGBB por el color (por ejemplo #7c3aed). Con "ok": true quedó guardado en el borrador del checkout: no se publica solo, yo lo reviso y publico desde el panel. Con "errors", corregí lo que dicen y volvé a mandarlo.',
    'Usá el token únicamente en el encabezado de esa petición.',
    '',
    'RESPUESTA: decime solo qué color mandaste y de qué parte de la landing lo tomaste.',
  ].join('\n');
}
