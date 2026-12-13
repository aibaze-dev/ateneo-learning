import { formatLandingText } from './purchase-notices.js';
import { stripeLanguage } from './languages.js';
import { defaultTexts, section } from './locales/index.js';
import { HEX_COLOR } from './limits.js';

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
export const isBoostColor = value => value === '' || HEX_COLOR.test(value);
const BOOST_DEFAULTS = {
  ...Object.fromEntries(Object.keys(CHECKOUT_BOOST_FLAGS).map(key => [key, BOOST_FLAGS_ON.includes(key)])),
  ...Object.fromEntries(Object.entries(CHECKOUT_BOOST_NUMBERS).map(([key, field]) => [key, field.value])),
  ...Object.fromEntries(Object.keys(CHECKOUT_BOOST_COLORS).map(key => [key, ''])),
};
// The fixed texts of the checkout are the `checkout` section of each language in shared/locales.
export const CHECKOUT_DEFAULTS = { ...defaultTexts('checkout', 'en'), ...Object.fromEntries(Object.keys(CHECKOUT_FLAGS).map(key => [key, true])), ...BOOST_DEFAULTS, paymentLocale: 'en' };
export const checkoutText = (copy, key, values = {}) => formatLandingText(copy[key], values);
// The editor's checkout preview mounts no Stripe form: these stand in for Stripe's own card
// labels (card, number, expiry, security code, and how the expiry is written) in the payment form language.
export const PAYMENT_PREVIEW_LABELS = section('paymentPreview');
// What a checkout starts with in a language: its texts, every option on, and Stripe's form
// in the language of the store.
const FLAGS = Object.fromEntries(Object.keys(CHECKOUT_FLAGS).map(key => [key, true]));
export const checkoutDefaults = language => ({ ...defaultTexts('checkout', language), ...FLAGS, ...BOOST_DEFAULTS, paymentLocale: stripeLanguage(language) });

const optionKeys = new Set([...Object.keys(FLAGS), ...Object.keys(BOOST_DEFAULTS)]);
export const checkoutOptions = settings => Object.fromEntries(
  Object.entries(settings ?? {}).filter(([key, value]) => optionKeys.has(key) && value !== undefined)
);

export function checkoutConfig(view = {}) {
  const language = view.store?.language ?? view.content?.language;
  return {
    ...checkoutDefaults(language),
    ...checkoutOptions(view.content?.checkout),
  };
}
