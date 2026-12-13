import { formatLandingText } from './purchase-notices.js';
import { defaultTexts, section } from './locales/index.js';
// Not editable: the note under the support band on /gracias. **text** is shown in bold.
export const SPAM_NOTICE_COPY = section('spamNotice');
export const spamNotice = (language, email) => formatLandingText(SPAM_NOTICE_COPY[language] ?? SPAM_NOTICE_COPY.en, { email });
// Fixed texts of the buyer's support chat on /soporte, in the store's language. The form
// before the first message keeps its editable texts (supportEmail, supportSend…).
export const SUPPORT_CHAT_COPY = section('supportChat');
export const supportChatCopy = language => SUPPORT_CHAT_COPY[language] ?? SUPPORT_CHAT_COPY.en;
// Fixed texts of the email that answers a support message, in the store's language
// (shared/languages.js: STORE_LANGUAGE_CODES). A store without a language uses English,
// like every other default text.
export const SUPPORT_REPLY_COPY = section('supportReply');
export const supportReplyCopy = language => SUPPORT_REPLY_COPY[language] ?? SUPPORT_REPLY_COPY.en;
// Recovery email an admin sends from "Checkouts fallidos" to someone who left their email in
// the checkout and did not buy. Fixed texts in the store's language, like the support reply.
export const RECOVERY_COPY = section('recovery');
export const recoveryCopy = language => RECOVERY_COPY[language] ?? RECOVERY_COPY.en;
export const POST_OPTION_FIELDS = { showCover: 'Mostrar portada de la oferta', showDiscount: 'Mostrar etiqueta de ahorro', showTrust: 'Mostrar sellos de confianza', showPaymentNote: 'Mostrar aclaración de cobro separado' };
export const POPUP_OPTION_FIELDS = { backCheckout: 'Mostrar oferta al volver atrás en el checkout', postEnabled: 'Mostrar ofertas post-compra', postOnLoad: 'Abrir post-compra al confirmar la compra', postOnReturn: 'Reabrir post-compra al volver a la pestaña', postOnExit: 'Reabrir post-compra al salir con el mouse', postDownsell: 'Mostrar segunda oferta con descuento', postFinal: 'Mostrar última oportunidad' };
export const POST_OPTION_DEFAULTS = Object.fromEntries(Object.keys(POST_OPTION_FIELDS).map(key => [key, true]));
export const POPUP_OPTION_DEFAULTS = Object.fromEntries(Object.keys(POPUP_OPTION_FIELDS).map(key => [key, true]));
// Descriptive texts may be left empty; titles, actions and accessible names fall back to their default.
export const POST_OPTIONAL_FIELDS = ['linksEyebrow', 'linksSubtitle', 'emailedText', 'savedText', 'paymentNote', 'rights'];
// The fixed texts of /gracias, the purchase emails and the support page: they follow the store's
// language. `content.language` carries it from the server.
export const postLabels = (content = {}, language = content?.language) => defaultTexts('postLabels', language);
export const postOptions = (content = {}) => ({ ...POST_OPTION_DEFAULTS, ...content.postOptions });
export const popupOptions = (content = {}) => ({ ...POPUP_OPTION_DEFAULTS, ...content.popupOptions });
export const purchaseText = (copy, key, values = {}) => formatLandingText(copy[key], values);
export function offerProductText(product) {
  return { name: product.name, description: product.description || '' };
}

// The texts of the discount pop-ups and of /oferta: `backPopup` in the store's language.
export function backPopupConfig(view = {}) {
  return defaultTexts('backPopup', view.store?.language ?? view.content?.language);
}
export const RESULT_STATES = ['paid', 'saved', 'empty', 'loading', 'missing', 'pending', 'needs_review', 'failed', 'expired', 'refunded'];
export const PURCHASE_PREVIEW_STATES = { offer: 'Oferta', preparing: 'Preparando pago', error: 'Error al iniciar pago', payment: 'Formulario de pago', processing: 'Procesando pago', 'payment-error': 'Error al confirmar el pago', 'payment-loading': 'Cargando medios de pago', videoError: 'Error del video', paid: 'Compra confirmada con email', saved: 'Compra confirmada sin email', empty: 'Sin links cargados', loading: 'Buscando compra', missing: 'Compra no encontrada', pending: 'Pago pendiente', needs_review: 'Pago en revisión', failed: 'Pago rechazado', expired: 'Pago vencido', refunded: 'Compra reembolsada' };
export const POPUP_PREVIEW_TARGETS = { 'popup-exit-checkout': 'Salida del checkout', 'popup-back-checkout': 'Ver oferta del checkout', 'popup-offer-final': 'Último descuento en /oferta', 'popup-back-page': 'Página de oferta con descuento' };
