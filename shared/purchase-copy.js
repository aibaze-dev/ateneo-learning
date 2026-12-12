import { CHECKOUT_FIELDS, CHECKOUT_OPTIONAL_FIELDS } from './checkout-copy.js';
import { formatLandingText, viewLanguage } from './landing-copy.js';
import { defaultTexts, isDefaultText, section, tieTexts, translations, withValues } from './locales/index.js';
// Editable texts of /gracias, the purchase email and the support form: where the panel shows each
// one. Their texts are the `post` section of each language; `value` is the English one.
const POST_FIELDS = {
  paidEyebrow: { group: 'confirmation', label: 'Etiqueta de compra confirmada' },
  paidTitle: { group: 'confirmation', label: 'Título de agradecimiento' },
  emailedText: { group: 'confirmation', label: 'Mensaje con email enviado' },
  savedText: { group: 'confirmation', label: 'Mensaje sin envío por email' },
  celebrationTitle: { group: 'confirmation', label: 'Título de la animación de felicitaciones' },
  celebrationText: { group: 'confirmation', label: 'Texto de la animación de felicitaciones' },
  linksTitle: { group: 'access', label: 'Título de accesos' },
  linksEyebrow: { group: 'access', label: 'Etiqueta de accesos' },
  linksSubtitle: { group: 'access', label: 'Subtítulo de accesos' },
  groupMain: { group: 'access', label: 'Grupo del producto principal' },
  groupBonus: { group: 'access', label: 'Grupo de bonos gratis' },
  groupExtras: { group: 'access', label: 'Grupo de productos agregados' },
  free: { group: 'access', label: 'Etiqueta de bono gratis' },
  open: { group: 'access', label: 'Botón de acceso' },
  download: { group: 'access', label: 'Botón de descarga' },
  downloading: { group: 'access', label: 'Descarga en curso' },
  webBadge: { group: 'access', label: 'Etiqueta de accesos web (apps y links)' },
  openSite: { group: 'access', label: 'Botón de accesos web' },
  seeLinks: { group: 'access', label: 'Botón para ver todos los accesos' },
  summaryTitle: { group: 'access', label: 'Título del resumen de compra' },
  summaryTotal: { group: 'access', label: 'Total del resumen de compra' },
  emptyLinks: { group: 'access', label: 'Compra sin accesos' },
  discount: { group: 'offer', label: 'Etiqueta de ahorro' },
  offerDescription: { group: 'offer', label: 'Descripción accesible de la oferta' },
  benefitsTitle: { group: 'offer', label: 'Título alternativo de beneficios' },
  preparing: { group: 'offer', label: 'Preparando el pago' },
  startError: { group: 'offer', label: 'Error al iniciar el pago' },
  access: { group: 'offer', label: 'Sello de acceso' },
  secure: { group: 'offer', label: 'Sello de seguridad' },
  paymentNote: { group: 'offer', label: 'Aclaración del cobro' },
  close: { group: 'offer', label: 'Cerrar oferta (accesibilidad)' },
  videoTitle: { group: 'video', label: 'Título alternativo del video' },
  videoError: { group: 'video', label: 'Error del video' },
  videoUnsupported: { group: 'video', label: 'Video incompatible' },
  videoOpen: { group: 'video', label: 'Enlace para abrir el video' },
  loadingTitle: { group: 'states', label: 'Buscando compra' },
  missingTitle: { group: 'states', label: 'Compra no encontrada' },
  missingText: { group: 'states', label: 'Ayuda de compra no encontrada' },
  pendingTitle: { group: 'states', label: 'Título de pago pendiente' },
  pendingText: { group: 'states', label: 'Texto de pago pendiente' },
  reviewTitle: { group: 'states', label: 'Título de pago en revisión' },
  reviewText: { group: 'states', label: 'Texto de pago en revisión' },
  refundedTitle: { group: 'states', label: 'Título de reembolso' },
  refundedText: { group: 'states', label: 'Texto de reembolso' },
  failedTitle: { group: 'states', label: 'Título de pago incompleto' },
  failedText: { group: 'states', label: 'Pago rechazado' },
  expiredText: { group: 'states', label: 'Pago vencido' },
  back: { group: 'states', label: 'Botón para volver' },
  rights: { group: 'footer', label: 'Derechos del pie' },
  terms: { group: 'footer', label: 'Enlace de términos' },
  privacy: { group: 'footer', label: 'Enlace de privacidad' },
  legal: { group: 'footer', label: 'Nombre del menú legal' },
  emailSubject: { group: 'email', label: 'Asunto del email' },
  emailPreheader: { group: 'email', label: 'Texto de vista previa en la bandeja' },
  emailGreeting: { group: 'email', label: 'Saludo' },
  emailIntro: { group: 'email', label: 'Mensaje de bienvenida' },
  emailKeep: { group: 'email', label: 'Nota final' },
  supportTitle: { group: 'support', label: 'Título de ayuda en el email y la página de gracias' },
  supportText: { group: 'support', label: 'Texto de ayuda' },
  supportLink: { group: 'support', label: 'Botón de contacto' },
  supportPageTitle: { group: 'support', label: 'Título de la página de soporte' },
  supportPageText: { group: 'support', label: 'Texto de la página de soporte' },
  supportEmail: { group: 'support', label: 'Campo de email' },
  supportMessage: { group: 'support', label: 'Campo de mensaje' },
  supportPlaceholder: { group: 'support', label: 'Ejemplo dentro del mensaje' },
  supportSend: { group: 'support', label: 'Botón de enviar' },
  supportSending: { group: 'support', label: 'Botón mientras envía' },
  supportSentTitle: { group: 'support', label: 'Título de mensaje enviado' },
  supportSentText: { group: 'support', label: 'Texto de mensaje enviado' },
  supportError: { group: 'support', label: 'Error al enviar' },
  supportBack: { group: 'support', label: 'Link para volver' },
};
export const POST_LABEL_FIELDS = withValues(POST_FIELDS, 'postLabels');
// Default texts in the store's language (stores.language). English lives in POST_LABEL_FIELDS;
// every key here must exist there. A text the admin edited always wins over these defaults.
export const POST_LABEL_TRANSLATIONS = translations('post');
// Not editable: the note under the support band on /gracias. **text** is shown in bold.
export const SPAM_NOTICE_COPY = section('spamNotice');
export const spamNotice = (language, email) => formatLandingText(SPAM_NOTICE_COPY[language] ?? SPAM_NOTICE_COPY.en, { email });
// Fixed texts of the buyer's support chat on /soporte, in the store's language. The form
// before the first message keeps its editable texts (supportEmail, supportSend…).
export const SUPPORT_CHAT_COPY = section('supportChat');
export const supportChatCopy = language => SUPPORT_CHAT_COPY[language] ?? SUPPORT_CHAT_COPY.en;
// Fixed texts of the landing's floating notice for someone who already bought in this browser.
export const RETURN_PURCHASE_COPY = section('returnPurchase');
export const returnPurchaseCopy = language => RETURN_PURCHASE_COPY[language] ?? RETURN_PURCHASE_COPY.en;
// Fixed texts of the email that answers a support message, in the store's language
// (shared/languages.js: STORE_LANGUAGE_CODES). A store without a language uses English,
// like every other default text.
export const SUPPORT_REPLY_COPY = section('supportReply');
export const supportReplyCopy = language => SUPPORT_REPLY_COPY[language] ?? SUPPORT_REPLY_COPY.en;
// Recovery email an admin sends from "Checkouts fallidos" to someone who left their email in
// the checkout and did not buy. Fixed texts in the store's language, like the support reply.
export const RECOVERY_COPY = section('recovery');
export const recoveryCopy = language => RECOVERY_COPY[language] ?? RECOVERY_COPY.en;
export const FINAL_DISCOUNT_TEXT = section('finalDiscount');
// Texts of the discount pop-ups and of /oferta: `backPopup` and `finalDiscount` in each language.
const BACK_FIELDS = {
  modalTitle: { label: 'Título del popup' },
  modalSubtitle: { label: 'Texto del popup' },
  acceptText: { label: 'Botón para ver la oferta' },
  declineText: { label: 'Botón para rechazar' },
  pageTitle: { label: 'Título de la oferta' },
  pageSubtitle: { label: 'Descripción de la oferta' },
  pageDecline: { label: 'Botón para rechazar el precio de la oferta' },
  promoApplied: { label: 'Aviso de código promocional aplicado' },
  finalTitle: { label: 'Título del pop-up de descuento final' },
  finalAccept: { label: 'Botón para aceptar el descuento final' },
  finalDecline: { label: 'Botón para rechazar el descuento final' },
  finalDiscountText: { label: 'Texto del pop-up de descuento final' },
  close: { label: 'Cerrar popup (accesibilidad)' },
  offerLabel: { label: 'Nombre del resumen' },
  savings: { label: 'Etiqueta del ahorro' },
  bonuses: { label: 'Bonos incluidos' },
  subtotal: { label: 'Subtotal' },
  discount: { label: 'Descuento' },
  cta: { label: 'Botón para comprar con descuento' },
};
export const BACK_POPUP_FIELDS = withValues(BACK_FIELDS, 'backPopup');
export const POST_LABEL_DEFAULTS = Object.fromEntries(Object.entries(POST_LABEL_FIELDS).map(([key, field]) => [key, field.value]));
export const POST_LABEL_GROUPS = { confirmation: 'Confirmación de compra', access: 'Links y entrega', offer: 'Textos adicionales de la oferta', video: 'Video', states: 'Estados de la compra', footer: 'Pie y enlaces legales', email: 'Email de compra', support: 'Soporte' };
export const POST_OPTION_FIELDS = { showCover: 'Mostrar portada de la oferta', showDiscount: 'Mostrar etiqueta de ahorro', showTrust: 'Mostrar sellos de confianza', showPaymentNote: 'Mostrar aclaración de cobro separado' };
export const POPUP_OPTION_FIELDS = { landingExit: 'Mostrar popup al salir de la landing', backLanding: 'Mostrar oferta al volver atrás en la landing', backCheckout: 'Mostrar oferta al volver atrás en el checkout', postEnabled: 'Mostrar ofertas post-compra', postOnLoad: 'Abrir post-compra al confirmar la compra', postOnReturn: 'Reabrir post-compra al volver a la pestaña', postOnExit: 'Reabrir post-compra al salir con el mouse', postDownsell: 'Mostrar segunda oferta con descuento', postFinal: 'Mostrar última oportunidad' };
export const POST_OPTION_DEFAULTS = Object.fromEntries(Object.keys(POST_OPTION_FIELDS).map(key => [key, true]));
export const POPUP_OPTION_DEFAULTS = Object.fromEntries(Object.keys(POPUP_OPTION_FIELDS).map(key => [key, true]));
export const LANDING_EXIT_FIELDS = Object.fromEntries(Object.entries(CHECKOUT_FIELDS).filter(([, field]) => field.group === 'exit'));
// The texts of the downsell popup and its page that the offer keeps with the discount.
export const DOWNSELL_TEXT_KEYS = ['modalTitle', 'modalSubtitle', 'acceptText', 'declineText', 'pageTitle', 'pageSubtitle'];
export const DOWNSELL_DEFAULTS = Object.fromEntries(Object.entries(BACK_POPUP_FIELDS).filter(([key]) => ['modalTitle', 'modalSubtitle', 'acceptText', 'declineText', 'pageTitle', 'pageSubtitle'].includes(key)).map(([key, field]) => [key, field.value]));
// Descriptive texts may be left empty; titles, actions and accessible names fall back to their default.
export const POST_OPTIONAL_FIELDS = ['linksEyebrow', 'linksSubtitle', 'emailedText', 'savedText', 'paymentNote', 'rights'];
export const BACK_POPUP_OPTIONAL_FIELDS = ['modalSubtitle', 'pageSubtitle', 'finalDiscountText'];
export const LANDING_EXIT_OPTIONAL_FIELDS = CHECKOUT_OPTIONAL_FIELDS.filter(key => key in LANDING_EXIT_FIELDS);
export const filledTexts = (values = {}, optional = []) => Object.fromEntries(Object.entries(values ?? {}).filter(([key, value]) => typeof value === 'string' && (optional.includes(key) || value.trim())));
// Defaults follow the store's language; `content.language` carries it from the server. A text
// the seller rewrote wins; one that is still a default follows the language (tieTexts).
export const postLabelDefaults = language => defaultTexts('postLabels', language);
export const postLabels = (content = {}, language = content?.language) => ({ ...postLabelDefaults(language), ...tieTexts('postLabels', filledTexts(content?.postLabels, POST_OPTIONAL_FIELDS), language) });
export const postOptions = (content = {}) => ({ ...POST_OPTION_DEFAULTS, ...content.postOptions });
export const popupOptions = (content = {}) => ({ ...POPUP_OPTION_DEFAULTS, ...content.popupOptions });
export const purchaseText = (copy, key, values = {}) => formatLandingText(copy[key], values);
export const landingExitConfig = (view = {}) => {
  const language = viewLanguage(view);
  const defaults = defaultTexts('landingExit', language);
  const copy = { ...defaults,
    // The button repeats the landing's own call to action.
    exitButton: tieTexts('hero', { ctaText: view.content?.hero?.ctaText }, language).ctaText || defaults.exitButton,
    ...tieTexts('landingExit', filledTexts(view.content?.landingExit, LANDING_EXIT_OPTIONAL_FIELDS), language),
  };
  // This pop-up once started with the title of the checkout's.
  if (isDefaultText('checkout', 'exitTitle', copy.exitTitle, language)) copy.exitTitle = defaults.exitTitle;
  return copy;
};
// Offer-page overrides belong to the landing and follow the product ID if bonuses are reordered.
export function offerProductText(product, content) {
  const override = content?.offerProducts?.[product.productId];
  return {
    name: override?.name ?? product.name,
    description: override?.description ?? (product.shortDescription || product.description || ''),
  };
}

export function backPopupConfig(view = {}) {
  const language = viewLanguage(view);
  return { ...defaultTexts('backPopup', language),
    ...tieTexts('backPopup', Object.fromEntries(Object.keys(DOWNSELL_DEFAULTS).filter(key => view.downsell?.[key]?.trim()).map(key => [key, view.downsell[key]])), language),
    ...tieTexts('backPopup', filledTexts(view.content?.backPopup, BACK_POPUP_OPTIONAL_FIELDS), language),
  };
}
export const PURCHASE_PREVIEW_STATES = { offer: 'Oferta', preparing: 'Preparando pago', error: 'Error al iniciar pago', payment: 'Formulario de pago', processing: 'Procesando pago', 'payment-error': 'Error al confirmar el pago', 'payment-loading': 'Cargando medios de pago', videoError: 'Error del video', paid: 'Compra confirmada con email', saved: 'Compra confirmada sin email', empty: 'Sin links cargados', loading: 'Buscando compra', missing: 'Compra no encontrada', pending: 'Pago pendiente', needs_review: 'Pago en revisión', failed: 'Pago rechazado', expired: 'Pago vencido', refunded: 'Compra reembolsada' };
export const POPUP_PREVIEW_TARGETS = { 'popup-exit-landing': 'Salida de la landing', 'popup-exit-checkout': 'Salida del checkout', 'popup-back-checkout': 'Ver oferta del checkout', 'popup-offer-final': 'Último descuento en /oferta', 'popup-back-page': 'Página de oferta con descuento' };
