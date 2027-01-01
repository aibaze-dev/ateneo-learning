import { POST_HELP_STEP, POST_STEPS } from './email-calendar.js';
import { defaultTexts, section, formatText } from './locales/index.js';
// Not editable: the note under the support band on /post-purchase. **text** is shown in bold.
export const SPAM_NOTICE_COPY = section('spamNotice');
export const spamNotice = (language, email) => formatText(SPAM_NOTICE_COPY[language] ?? SPAM_NOTICE_COPY.en, { email });
// Fixed texts of the buyer's support chat on /soporte, in the store's language. The form
// before the first message keeps its editable texts (supportEmail, supportSend…).
export const SUPPORT_CHAT_COPY = section('supportChat');
export const supportChatCopy = language => SUPPORT_CHAT_COPY[language] ?? SUPPORT_CHAT_COPY.en;
// Fixed texts of the email that answers a support message, in the store's language
// (shared/languages.js: STORE_LANGUAGE_CODES). A store without a language uses English,
// like every other default text.
export const SUPPORT_REPLY_COPY = section('supportReply');
export const supportReplyCopy = language => SUPPORT_REPLY_COPY[language] ?? SUPPORT_REPLY_COPY.en;
// Automatic recovery emails to someone who left their email in
// the checkout and did not buy. Fixed texts in the store's language, like the support reply.
export const RECOVERY_COPY = section('recovery');
export const recoveryCopy = language => RECOVERY_COPY[language] ?? RECOVERY_COPY.en;
// The wheel after a «No» to the post-purchase offer, and the emails that bring the buyer back
// to it, with the page that stops them.
export const WHEEL_COPY = section('wheel');
export const wheelCopy = language => WHEEL_COPY[language] ?? WHEEL_COPY.en;
export const OFFER_EMAIL_COPY = section('offerEmail');
export const offerEmailCopy = language => OFFER_EMAIL_COPY[language] ?? OFFER_EMAIL_COPY.en;
// The payment page of a purchase made from the offer's app (src/storefront/AppCheckout.jsx), and
// where it returns from Stripe. Everything else that page says is the checkout's and the
// purchase page's own.
export const APP_CHECKOUT_COPY = section('appCheckout');
export const appCheckoutCopy = language => APP_CHECKOUT_COPY[language] ?? APP_CHECKOUT_COPY.en;
export const POST_OPTION_FIELDS = { showCover: 'Mostrar portada de la oferta', showDiscount: 'Mostrar etiqueta de ahorro', showTrust: 'Mostrar sellos de confianza', showPaymentNote: 'Mostrar aclaración de cobro separado' };
const postDelays = POST_STEPS.map(step => step.label).join(', ');
export const POST_FINAL_DELAY = POST_STEPS.find(step => step.unlockFinal).label;
export const POST_EMAIL_DESCRIPTION = `Si no compra el adicional, puede recibir hasta cuatro emails desde el pago principal (${postDelays}). Si el pago del adicional vence o falla, se programa una ayuda a los ${POST_HELP_STEP.delayMs / 60_000} minutos de iniciarlo. Si coincide con otro email, se combinan.`;
export const POPUP_OPTION_FIELDS = { backCheckout: 'Mostrar oferta al volver atrás en el checkout', postEnabled: 'Mostrar ofertas post-compra', postOnLoad: 'Abrir post-compra al confirmar la compra', postOnReturn: 'Abrir la ruleta en un modal al volver a la pestaña', postOnExit: 'Abrir la ruleta en un modal al salir con el mouse', postDownsell: 'Mostrar la ruleta con descuento', postEmails: 'Enviar hasta cuatro emails de post-compra y una ayuda de pago si corresponde', postFinal: `Desbloquear el último descuento a las ${POST_FINAL_DELAY}` };
export const POST_OPTION_DEFAULTS = Object.fromEntries(Object.keys(POST_OPTION_FIELDS).map(key => [key, true]));
export const POPUP_OPTION_DEFAULTS = Object.fromEntries(Object.keys(POPUP_OPTION_FIELDS).map(key => [key, true]));
// Descriptive texts may be left empty; titles, actions and accessible names fall back to their default.
export const POST_OPTIONAL_FIELDS = ['linksEyebrow', 'linksSubtitle', 'emailedText', 'savedText', 'paymentNote', 'rights'];
// The fixed texts of /post-purchase, the purchase emails and the support page: they follow the store's
// language. `content.language` carries it from the server.
export const postLabels = (content = {}, language = content?.language) => defaultTexts('postLabels', language);

// Use the same links and language before payment, on delivery and in emails.
export function legalLinks(presentation, includeMissing = false) {
  const labels = postLabels(presentation);
  return [
    { url: presentation.termsUrl, label: labels.terms },
    { url: presentation.privacyUrl, label: labels.privacy },
    { url: presentation.refundUrl, label: defaultTexts('checkout', presentation.language).refundPolicy },
  ].filter(link => includeMissing || link.url);
}

export const postOptions = (content = {}) => ({ ...POST_OPTION_DEFAULTS, ...content.postOptions });
export const popupOptions = (content = {}) => ({ ...POPUP_OPTION_DEFAULTS, ...content.popupOptions });
export const purchaseText = (copy, key, values = {}) => formatText(copy[key], values);
export function offerProductText(product) {
  return { name: product.name, description: product.description || '' };
}

// The texts of the discount pop-ups and of /oferta: `backPopup` in the store's language.
export function backPopupConfig(view = {}) {
  return defaultTexts('backPopup', view.store?.language ?? view.content?.language);
}
export const RESULT_STATES = ['paid', 'saved', 'empty', 'loading', 'missing', 'pending', 'needs_review', 'failed', 'expired', 'refunded'];
export const PURCHASE_PREVIEW_STATES = { offer: 'Oferta', celebration: 'Animación de compra confirmada', preparing: 'Preparando pago', error: 'Error al iniciar pago', payment: 'Formulario de pago', processing: 'Procesando pago', 'payment-error': 'Error al confirmar el pago', 'payment-loading': 'Cargando medios de pago', videoError: 'Error del video', paid: 'Compra confirmada con email', saved: 'Compra confirmada sin email', empty: 'Sin links cargados', loading: 'Buscando compra', missing: 'Compra no encontrada', pending: 'Pago pendiente', needs_review: 'Pago en revisión', failed: 'Pago rechazado', expired: 'Pago vencido', refunded: 'Compra reembolsada' };
export const POPUP_PREVIEW_TARGETS = {
  'popup-exit-checkout': 'Salida del checkout',
  'popup-back-checkout': 'Ver oferta del checkout',
  'popup-back-page': 'Página de oferta con descuento',
  'popup-offer-final': 'Último descuento en /oferta',
};
export const OFFER_PREVIEW_STATES = {
  'popup-back-page': POPUP_PREVIEW_TARGETS['popup-back-page'],
  'popup-offer-return': 'Oferta retomada desde un email',
  'popup-offer-unlocked': 'Oferta retomada con el descuento final',
};
