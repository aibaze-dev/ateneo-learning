import business from '../src/config/businessData.json';

// Every store prices its offer in the currency of the business. Buyers elsewhere pay in their
// own: Stripe converts at the checkout (Adaptive Pricing), and the order stays in this one.
export const BASE_CURRENCY = business.currency;

// How amounts of each currency are counted and written: the base one, what a buyer paid in
// their own (formatStripeAmount) and the ones ad spend is typed in.
// `digits` is how many decimals Stripe counts for the currency: prices are stored as
// integers in that minor unit (except ISK, encoded by stripeAmount). It is set here, not read from
// Intl, because they can disagree (Intl gives COP 0 decimals, Stripe charges it with 2).
// `locale` is how buyers of that currency write prices. Check both before adding a currency.
export const CURRENCIES = [
  { code: 'USD', digits: 2, locale: 'en-US' },
  { code: 'EUR', digits: 2, locale: 'es-ES' },
  { code: 'GBP', digits: 2, locale: 'en-GB' },
  { code: 'PLN', digits: 2, locale: 'pl-PL' },
  { code: 'CAD', digits: 2, locale: 'en-CA' },
  { code: 'AUD', digits: 2, locale: 'en-AU' },
  { code: 'MXN', digits: 2, locale: 'es-MX' },
  { code: 'ARS', digits: 2, locale: 'es-AR' },
  { code: 'BRL', digits: 2, locale: 'pt-BR' },
  { code: 'CLP', digits: 0, locale: 'es-CL' },
  { code: 'COP', digits: 2, locale: 'es-CO' },
  { code: 'PEN', digits: 2, locale: 'es-PE' },
  { code: 'UYU', digits: 2, locale: 'es-UY' },
  { code: 'PYG', digits: 0, locale: 'es-PY' },
  { code: 'BOB', digits: 2, locale: 'es-BO' },
  { code: 'CRC', digits: 2, locale: 'es-CR' },
  { code: 'DOP', digits: 2, locale: 'es-DO' },
  { code: 'GTQ', digits: 2, locale: 'es-GT' },
  { code: 'JPY', digits: 0, locale: 'ja-JP' },
  { code: 'SEK', digits: 2, locale: 'sv-SE' },
  { code: 'DKK', digits: 2, locale: 'da-DK' },
  { code: 'NOK', digits: 2, locale: 'nb-NO' },
  { code: 'TRY', digits: 2, locale: 'tr-TR' },
  { code: 'RON', digits: 2, locale: 'ro-RO' },
  { code: 'HUF', digits: 2, locale: 'hu-HU' },
  { code: 'CZK', digits: 2, locale: 'cs-CZ' },
  { code: 'RUB', digits: 2, locale: 'ru-RU' },
  { code: 'RSD', digits: 2, locale: 'sr-RS' },
  { code: 'UAH', digits: 2, locale: 'uk-UA' },
  { code: 'MKD', digits: 2, locale: 'mk-MK' },
  { code: 'ALL', digits: 2, locale: 'sq-AL' },
  { code: 'ISK', digits: 0, locale: 'is-IS' },
  { code: 'AMD', digits: 2, locale: 'hy-AM' },
  { code: 'GEL', digits: 2, locale: 'ka-GE' },
  { code: 'KZT', digits: 2, locale: 'kk-KZ' },
  { code: 'KRW', digits: 0, locale: 'ko-KR' },
  { code: 'INR', digits: 2, locale: 'hi-IN' },
  { code: 'BDT', digits: 2, locale: 'bn-BD' },
  { code: 'IDR', digits: 2, locale: 'id-ID' },
  { code: 'MYR', digits: 2, locale: 'ms-MY' },
  { code: 'VND', digits: 0, locale: 'vi-VN' },
  { code: 'THB', digits: 2, locale: 'th-TH' },
];

// Prices in ISK stay in whole krónur through discounts and reporting. Only Stripe's
// API uses the historical two-decimal encoding (and never accepts fractions).
export function stripeAmount(amount, currency) {
  return currency.toUpperCase() === 'ISK' ? amount * 100 : amount;
}
export function fromStripeAmount(amount, currency) {
  return currency?.toUpperCase() === 'ISK' ? amount / 100 : amount;
}

const BY_CODE = new Map(CURRENCIES.map(currency => [currency.code, currency]));
const find = code => BY_CODE.get(String(code ?? '').trim().toUpperCase());

export function isSupportedCurrency(code) {
  return Boolean(find(code));
}

// Decimals of the minor unit. Codes saved before the list existed fall back to Intl.
export function currencyDigits(code) {
  const known = find(code);
  if (known) return known.digits;
  try { return new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2; } catch { return 2; }
}

// Formats an amount in minor units. Buyers see the symbol as written in their country
// (R$ 19,99); `code: true` shows the ISO code instead (BRL 19,99) for the admin, where
// stores in USD, MXN and ARS would otherwise all read "$".
export function formatCurrency(amount, currency, { code = false } = {}) {
  const digits = currencyDigits(currency);
  const value = amount / 10 ** digits;
  try {
    return new Intl.NumberFormat(find(currency)?.locale ?? 'en-US', {
      style: 'currency', currency, currencyDisplay: code ? 'code' : 'symbol',
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${currency}`;
  }
}

// What a buyer paid in their own currency, as Stripe reports it (`presentment_details`): any
// currency, in Stripe's minor unit. Its decimals are Stripe's, which Intl does not always share
// (it gives RSD and LBP none). A currency outside the list is written in `locale`; `code: true`
// shows its ISO code instead of the symbol, as the panel does.
// A total as a receipt writes it, with the code of its currency after the amount: «$» alone is
// the dollar, the Mexican peso and a dozen more. Left as it is where the amount already names it.
export function withCurrencyCode(text, currency) {
  const code = String(currency ?? '').trim().toUpperCase();
  return !code || text.toUpperCase().includes(code) ? text : `${text} ${code}`;
}

// What the buyer reads as the total they paid, on /gracias and in the receipt email: the amount
// in their own currency when Stripe converted the price (`presentment`), the order's otherwise.
export function paidTotal({ total, currency, presentment }, locale) {
  return presentment
    ? withCurrencyCode(formatStripeAmount(presentment.amount, presentment.currency, { locale }), presentment.currency)
    : withCurrencyCode(formatCurrency(total, currency), currency);
}

const STRIPE_ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
const STRIPE_THREE_DECIMAL = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND']);
export function formatStripeAmount(amount, currency, { locale = 'en-US', code: asCode = false } = {}) {
  const code = String(currency ?? '').trim().toUpperCase();
  const known = find(code);
  const unit = STRIPE_ZERO_DECIMAL.has(code) ? 0 : STRIPE_THREE_DECIMAL.has(code) ? 3 : 2;
  const value = amount / 10 ** unit;
  // Krónur are whole, although Stripe counts them with two decimals.
  const digits = known?.digits ?? unit;
  try {
    return new Intl.NumberFormat(known?.locale ?? locale, { style: 'currency', currency: code, currencyDisplay: asCode ? 'code' : 'symbol', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${code}`;
  }
}
