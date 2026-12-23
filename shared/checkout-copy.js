import { stripeLanguage } from './languages.js';
import { defaultTexts, section, formatText } from './locales/index.js';

// One presentation in every market. Keep accepting the old flags and numbers in
// Convex while older documents and clients exist, but never let them override it.
export const CHECKOUT_VERSION = 2;
export const CHECKOUT_SECONDS = 899;
export const CHECKOUT_SHOPPERS = 6;
export const CHECKOUT_FLAGS = {
  notifications: 'Mostrar avisos de compra simulados',
  showExit: 'Mostrar popup al salir',
};
export const CHECKOUT_FIXED = {
  showActivity: true, showTimer: true, showTrust: true, showGuarantee: true,
  showUrgencyBar: true, showProductHeader: true, numberedSteps: true,
  showTrustGrid: true, compactSummary: true, showSpots: false, spotsDecrease: false,
};
export const CHECKOUT_BOOST_NUMBERS = {
  urgencyMinutes: { label: 'Minutos de la cuenta regresiva', min: 1, max: 120 },
  spotsLeft: { label: 'Cupos al entrar', min: 1, max: 9999 },
  spotsMin: { label: 'Cupos mínimos', min: 0, max: 9999 },
};
const SETTINGS = { showExit: true, notifications: false, urgencyColor: '' };

// The fixed texts of the checkout are the `checkout` section of each language in shared/locales.
export const checkoutDefaults = language => ({
  ...defaultTexts('checkout', language), ...CHECKOUT_FIXED, ...SETTINGS, paymentLocale: stripeLanguage(language),
});
export const CHECKOUT_DEFAULTS = checkoutDefaults('en');
export const checkoutText = (copy, key, values = {}) => formatText(copy[key], values);
// The editor's checkout preview mounts no Stripe form: these stand in for Stripe's own card
// labels (card, number, expiry, security code, and how the expiry is written) in the payment form language.
export const PAYMENT_PREVIEW_LABELS = section('paymentPreview');

// Ignore old floating notices on first read. A later explicit choice in the new
// editor persists. Only settings that differ from the defaults are stored.
export function checkoutOptions(settings, version) {
  return Object.fromEntries(Object.entries(SETTINGS)
    .filter(([key, fallback]) => settings?.[key] !== undefined && settings[key] !== fallback
      && (key !== 'notifications' || version === CHECKOUT_VERSION))
    .map(([key]) => [key, settings[key]]));
}

export function checkoutConfig(view = {}) {
  const language = view.store?.language ?? view.content?.language;
  return {
    ...checkoutDefaults(language),
    ...checkoutOptions(view.content?.checkout, view.content?.version),
  };
}
