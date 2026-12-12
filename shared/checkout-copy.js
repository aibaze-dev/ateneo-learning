import { formatLandingText, viewLanguage } from './landing-copy.js';
import { isStoreLanguage, stripeLanguage } from './languages.js';
import { defaultTexts, isDefaultText, section, tieTexts, withValues } from './locales/index.js';

// One catalog drives defaults, form controls and server validation.
// Their texts are `checkout` (and `notice`) in each language of shared/locales; `value` is the English one.
const FIELDS = {
  secure: { group: 'header', label: 'Pago seguro' },
  back: { group: 'header', label: 'Enlace para volver' },
  title: { group: 'header', label: 'Título principal (accesibilidad)' },
  guarantee: { group: 'header', label: 'Garantía con días' },
  guaranteeFallback: { group: 'header', label: 'Garantía sin días' },
  personalTitle: { group: 'personal', label: 'Título de datos personales' },
  emailLabel: { group: 'personal', label: 'Etiqueta de email' },
  emailPlaceholder: { group: 'personal', label: 'Ejemplo de email' },
  nameLabel: { group: 'personal', label: 'Etiqueta de nombre' },
  namePlaceholder: { group: 'personal', label: 'Ejemplo de nombre' },
  emailHint: { group: 'personal', label: 'Ayuda del email' },
  paymentTitle: { group: 'payment', label: 'Título del pago' },
  pay: { group: 'payment', label: 'Botón de pago' },
  processing: { group: 'payment', label: 'Pago en proceso' },
  summaryTitle: { group: 'summary', label: 'Título del resumen' },
  total: { group: 'summary', label: 'Etiqueta del total' },
  savings: { group: 'summary', label: 'Ahorro' },
  oneBonus: { group: 'summary', label: 'Un bono incluido' },
  manyBonuses: { group: 'summary', label: 'Varios bonos incluidos' },
  free: { group: 'summary', label: 'Etiqueta gratis' },
  upsellTitle: { group: 'extras', label: 'Título de extras' },
  add: { group: 'extras', label: 'Botón para agregar' },
  added: { group: 'extras', label: 'Botón de extra agregado' },
  discount: { group: 'extras', label: 'Etiqueta de descuento' },
  activityText: { group: 'activity', label: 'Barra de actividad' },
  purchaseText: { group: 'activity', label: 'Aviso de compra' },
  purchaseLocationText: { group: 'activity', label: 'Ubicación del aviso' },
  noticeAge: { group: 'activity', label: 'Antigüedad del aviso' },
  noticeExample: { group: 'activity', label: 'Etiqueta del aviso simulado' },
  noticeClose: { group: 'activity', label: 'Cerrar aviso (accesibilidad)' },
  privacy: { group: 'legal', label: 'Enlace de privacidad' },
  terms: { group: 'legal', label: 'Enlace de términos' },
  legalLabel: { group: 'legal', label: 'Nombre del menú legal (accesibilidad)' },
  loading: { group: 'errors', label: 'Carga de medios de pago' },
  loadingSecure: { group: 'errors', label: 'Carga inicial del pago' },
  unavailable: { group: 'errors', label: 'Pagos deshabilitados' },
  retry: { group: 'errors', label: 'Botón para reintentar' },
  loadError: { group: 'errors', label: 'Error de carga del pago' },
  methodError: { group: 'errors', label: 'Error del medio de pago' },
  sessionError: { group: 'errors', label: 'Error al iniciar la compra' },
  expiredError: { group: 'errors', label: 'Sesión de pago vencida' },
  renew: { group: 'errors', label: 'Botón para reabrir el pago' },
  confirmError: { group: 'errors', label: 'Error al confirmar' },
  changedError: { group: 'errors', label: 'Cambio de precio o moneda' },
  emailError: { group: 'errors', label: 'Email requerido' },
  nameError: { group: 'errors', label: 'Nombre requerido' },
  exitEmoji: { group: 'exit', label: 'Símbolo del popup' },
  exitTitle: { group: 'exit', label: 'Título del popup' },
  exitIntro: { group: 'exit', label: 'Introducción del popup' },
  exitAccess: { group: 'exit', label: 'Acceso' },
  exitOneBonus: { group: 'exit', label: 'Un bono' },
  exitBonuses: { group: 'exit', label: 'Varios bonos' },
  exitSavings: { group: 'exit', label: 'Ahorro del popup' },
  exitSinglePayment: { group: 'exit', label: 'Pago único' },
  exitSecure: { group: 'exit', label: 'Seguridad del pago' },
  exitButton: { group: 'exit', label: 'Botón del popup' },
  exitGuaranteeDays: { group: 'exit', label: 'Cierre con días de garantía' },
  exitGuarantee: { group: 'exit', label: 'Cierre con garantía sin días' },
  exitClosing: { group: 'exit', label: 'Cierre sin garantía' },
  exitClose: { group: 'exit', label: 'Cerrar popup (accesibilidad)' },
  urgencyText: { group: 'boost', label: 'Barra de urgencia (antes del contador)' },
  spotsText: { group: 'boost', label: 'Cupos disponibles' },
  trustPayLabel: { group: 'boost', label: 'Sello de pago · línea chica' },
  trustPayText: { group: 'boost', label: 'Sello de pago · línea destacada' },
  trustApprovedLabel: { group: 'boost', label: 'Sello de contenido · línea chica' },
  trustApprovedText: { group: 'boost', label: 'Sello de contenido · línea destacada' },
  trustDataLabel: { group: 'boost', label: 'Sello de datos · línea chica' },
  trustDataText: { group: 'boost', label: 'Sello de datos · línea destacada' },
  trustGuaranteeLabel: { group: 'boost', label: 'Sello de garantía · días' },
  trustGuaranteeText: { group: 'boost', label: 'Sello de garantía · línea destacada' },
};
export const CHECKOUT_FIELDS = withValues(FIELDS, 'checkout');
// The texts of the conversion pieces may be left empty: an empty one hides that line or seal.
const BOOST_TEXTS = Object.keys(FIELDS).filter(key => FIELDS[key].group === 'boost');
export const CHECKOUT_OPTIONAL_FIELDS = [...BOOST_TEXTS, 'guaranteeFallback', 'emailHint', 'purchaseText', 'purchaseLocationText', 'noticeAge', 'noticeExample', 'exitEmoji', 'exitClosing', 'exitGuarantee', 'exitGuaranteeDays'];
export const CHECKOUT_GROUPS = { header: 'Encabezado y confianza', personal: 'Datos personales', payment: 'Pago', summary: 'Resumen de compra', extras: 'Extras', activity: 'Actividad y avisos', legal: 'Enlaces legales', errors: 'Carga, errores y validación', boost: 'Urgencia, cupos y sellos', exit: 'Popup al salir' };
export const CHECKOUT_FLAGS = { showActivity: 'Mostrar barra de actividad simulada', showTimer: 'Mostrar contador (en el checkout, el vencimiento real de la sesión de pago)', notifications: 'Mostrar avisos de compra simulados', showTrust: 'Mostrar sellos de confianza', showGuarantee: 'Mostrar garantía configurada', showExit: 'Mostrar popup al salir' };
// Optional conversion pieces: every one starts off, so a checkout only changes when its seller turns them on.
export const CHECKOUT_BOOST_FLAGS = {
  showUrgencyBar: 'Barra roja de urgencia arriba, con cuenta regresiva',
  showProductHeader: 'Tarjeta con el producto y su precio arriba del formulario',
  numberedSteps: 'Pasos numerados (1 Datos personales · 2 Medio de pago)',
  showSpots: 'Cupos disponibles con punto en vivo',
  showTrustGrid: 'Grilla de 4 sellos de confianza debajo del pago',
  compactSummary: 'Resumen del pedido plegable en celulares',
  spotsDecrease: 'Los cupos bajan solos mientras el visitante mira',
};
// Flags of those pieces that start on (they refine a piece that is itself off by default).
const BOOST_FLAGS_ON = ['spotsDecrease'];
// Numbers of those pieces: minutes of the urgency countdown and spots it starts with.
// `flag`: the piece the number belongs to, so the panel shows it next to its switch.
export const CHECKOUT_BOOST_NUMBERS = {
  urgencyMinutes: { flag: 'showUrgencyBar', label: 'Minutos de la cuenta regresiva', min: 1, max: 120, value: 10 },
  spotsLeft: { flag: 'showSpots', label: 'Cupos al entrar', min: 1, max: 9999, value: 20 },
  spotsMin: { flag: 'showSpots', label: 'Cupos mínimos (no baja de acá)', min: 0, max: 9999, value: 3, hint: 'Si es mayor que los cupos al entrar, el número queda fijo.' },
};
// Own colors of those pieces; empty keeps the default one.
export const CHECKOUT_BOOST_COLORS = { urgencyColor: { flag: 'showUrgencyBar', label: 'Color de la barra de urgencia', fallback: '#d9361a' } };
export const isBoostColor = value => value === '' || /^#[0-9a-f]{6}$/i.test(value);
const BOOST_DEFAULTS = {
  ...Object.fromEntries(Object.keys(CHECKOUT_BOOST_FLAGS).map(key => [key, BOOST_FLAGS_ON.includes(key)])),
  ...Object.fromEntries(Object.entries(CHECKOUT_BOOST_NUMBERS).map(([key, field]) => [key, field.value])),
  ...Object.fromEntries(Object.keys(CHECKOUT_BOOST_COLORS).map(key => [key, ''])),
};
export const CHECKOUT_DEFAULTS = { ...Object.fromEntries(Object.entries(CHECKOUT_FIELDS).map(([key, field]) => [key, field.value])), ...Object.fromEntries(Object.keys(CHECKOUT_FLAGS).map(key => [key, true])), ...BOOST_DEFAULTS, paymentLocale: 'en' };
export const checkoutText = (copy, key, values = {}) => formatLandingText(copy[key], values);
// The editor's checkout preview mounts no Stripe form: these stand in for Stripe's own card
// labels (card, number, expiry, security code, and how the expiry is written) in the payment form language.
export const PAYMENT_PREVIEW_LABELS = section('paymentPreview');
// What a checkout starts with in a language: its texts, every option on, and Stripe's form
// in the language of the store.
const FLAGS = Object.fromEntries(Object.keys(CHECKOUT_FLAGS).map(key => [key, true]));
export const checkoutDefaults = language => ({ ...defaultTexts('checkout', language), ...FLAGS, ...BOOST_DEFAULTS, paymentLocale: stripeLanguage(language) });
// The language of Stripe's payment form: the store's, unless the seller left it to the browser.
// A draft saves no language of its own for the form (convex/landings.ts), so `chosen` is a
// language only in content saved before a store had one language: there, one that is neither
// English (what every checkout started with) nor the store's was picked on purpose, and stays.
export function paymentLocale(chosen, storeLanguage) {
  if (chosen === 'auto') return 'auto';
  if (!isStoreLanguage(storeLanguage)) return stripeLanguage(chosen);
  return stripeLanguage(isStoreLanguage(chosen) && chosen !== 'en' ? chosen : storeLanguage);
}
// Texts follow the store's language until the seller rewrites them (tieTexts).
export function checkoutConfig(view = {}) {
  const content = view.content ?? {};
  const language = viewLanguage(view);
  const defaults = checkoutDefaults(language);
  const copy = tieTexts('checkout', { ...defaults,
    notifications: content.activity?.notifications ?? true,
    purchaseText: content.activity?.purchaseText ?? defaults.purchaseText,
    purchaseLocationText: content.activity?.purchaseLocationText ?? defaults.purchaseLocationText,
    guaranteeFallback: tieTexts('guarantee', { title: content.guarantee?.title }, language).title ?? defaults.guaranteeFallback,
    ...content.checkout,
  }, language);
  // The editor saves this line with the title of the landing's guarantee, which is its fallback.
  if (isDefaultText('guarantee', 'title', copy.guaranteeFallback, language)) copy.guaranteeFallback = defaultTexts('guarantee', language).title;
  copy.paymentLocale = paymentLocale(content.checkout?.paymentLocale, view.store?.language);
  if (/^\s*surname\s*\*?\s*$/i.test(copy.nameLabel)) copy.nameLabel = defaults.nameLabel;
  if (/^\s*(your )?surname\s*$/i.test(copy.namePlaceholder)) copy.namePlaceholder = defaults.namePlaceholder;
  return copy;
}
