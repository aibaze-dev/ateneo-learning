import business from '../src/config/businessData.json';

// Every store prices its offer in the currency of the business. A buyer elsewhere is shown and
// charged those prices in their own currency, converted here at the day's rate
// (shared/local-prices.js).
export const BASE_CURRENCY = business.currency;

// How amounts of the usual currencies are counted and written: the base one, the ones buyers
// elsewhere are charged in (shared/local-prices.js) and the ones ad spend is typed in.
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

// Stripe refuses charges above a maximum that depends on the currency, counted in its own units.
const stripeLimit = currency => { const code = String(currency ?? '').toUpperCase(); return code === 'IDR' ? 999_999_999_999 : code === 'COP' ? 9_999_999_999 : code === 'INR' ? 999_999_999 : 99_999_999; };
export const overStripeLimit = (amount, currency) => stripeAmount(amount, currency) > stripeLimit(currency);
// The largest amount of this currency (in its minor unit) one charge takes.
export const maxCharge = currency => Math.floor(stripeLimit(currency) / stripeAmount(1, currency));

const BY_CODE = new Map(CURRENCIES.map(currency => [currency.code, currency]));
const find = code => BY_CODE.get(String(code ?? '').trim().toUpperCase());

export function isSupportedCurrency(code) {
  return Boolean(find(code));
}

// Decimals of the minor unit. A currency outside the list (one a visitor elsewhere is charged
// in) has Stripe's own, which Intl does not always share: its amounts go to Stripe as they are.
export function currencyDigits(code) {
  return find(code)?.digits ?? stripeDecimals(code);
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

// An amount as the admin reads it, with its ISO code: the panel, alerts and emails to the team.
export const formatMoney = (amount, currency) => formatCurrency(amount, currency, { code: true });

// A total as a receipt writes it, with the code of its currency after the amount: «$» alone is
// the dollar, the Mexican peso and a dozen more. Left as it is where the amount already names it.
export function withCurrencyCode(text, currency) {
  const code = String(currency ?? '').trim().toUpperCase();
  return !code || text.toUpperCase().includes(code) ? text : `${text} ${code}`;
}

// An amount as a buyer reads it. A buyer elsewhere pays whole amounts of their own currency
// (shared/local-prices.js): those are written without decimals. The store's own keep their cents.
export function buyerAmount(amount, currency) {
  const digits = currencyDigits(currency);
  const whole = String(currency ?? '').trim().toUpperCase() !== BASE_CURRENCY && digits > 0 && amount % 10 ** digits === 0;
  return whole ? formatWholeAmount(amount / 10 ** digits, currency) : formatCurrency(amount, currency);
}

// What the buyer reads as the total they paid, on /post-purchase and in the receipt email.
export function paidTotal({ total, currency }) {
  return withCurrencyCode(buyerAmount(total, currency), currency);
}

const STRIPE_ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
const STRIPE_THREE_DECIMAL = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND']);
// How many decimals Stripe counts an amount of a currency with, listed here or not.
export function stripeDecimals(currency) {
  const code = String(currency ?? '').trim().toUpperCase();
  return STRIPE_ZERO_DECIMAL.has(code) ? 0 : STRIPE_THREE_DECIMAL.has(code) ? 3 : 2;
}

// A whole amount of any currency, without decimals: how a landing writes a price it estimates
// in the visitor's currency. A currency outside the list is written in `locale`.
export function formatWholeAmount(units, currency, { locale = 'en-US' } = {}) {
  const code = String(currency ?? '').trim().toUpperCase();
  try {
    return new Intl.NumberFormat(find(code)?.locale ?? locale, { style: 'currency', currency: code, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(units);
  } catch {
    return `${units} ${code}`;
  }
}

// An amount in whole units, as Meta Pixel expects its `value`.
export function majorAmount(amount, currency) {
  return amount / 10 ** currencyDigits(currency);
}
