import { incomeSubtotal } from '../../shared/profitability.js';
import { ConvexError } from 'convex/values';
import business from '@/config/businessData.json';
import { currencyDigits, formatMoney } from '../../shared/currencies.js';

// Amounts are stored as integers in the currency's minor unit. The panel shows them with their
// ISO code (shared/currencies.js formatMoney), so currencies that share a symbol ($) are not confused.
export { formatMoney };
export const formatUsd = amount => amount == null ? '—' : formatMoney(amount, 'USD');
export function formatUsdSubtotal(income, partial) {
  return income == null ? 'Falta valor en USD' : formatUsd(income) + (partial ? ' · Parcial' : '');
}
export const formatIncome = row => formatUsdSubtotal(incomeSubtotal(row), row.partialIncome);
export const formatRoas = value => value == null ? '—' : formatDecimal(value) + '×';
export const formatPeople = (value, partial) => partial ? (value ? formatNumber(value) + ' (parcial)' : '—') : formatNumber(value);

export function formatBalanceValue(row, key) {
  const amount = row[key];
  if (amount == null) return '—';
  if (key === 'purchases' || key === 'clicks') return formatNumber(amount);
  if (key === 'margin') return formatRate(amount);
  if (key === 'roas') return formatRoas(amount);
  // Allow the currency code to wrap on narrow balance cards.
  return formatUsd(amount).replace(/\s/, ' ');
}

const digits = currencyDigits;

// Strict on purpose: no thousands separators and no more decimals than the currency has.
// "19.990" in CLP or "16.990" in ARS is rejected (NaN) instead of becoming 20 or 16,99.
export function toMinor(text, currency) {
  const value = String(text ?? '').trim();
  const places = digits(currency);
  const pattern = places ? new RegExp(`^\\d+(?:[.,]\\d{1,${places}})?$`) : /^\d+$/;
  if (!pattern.test(value)) return NaN;
  return Math.round(Number(value.replace(',', '.')) * 10 ** places);
}

// Shown next to amount fields and in their error messages.
export function amountHint(currency) {
  const places = digits(currency);
  return places ? `Sin separador de miles, hasta ${places} decimales. Ejemplo: 1999.90` : `Sin decimales ni separador de miles. Ejemplo: 19990`;
}

// An amount as typed in a form, in minor units: undefined when left empty. Anything that is not
// an amount of at least `min` throws an error written for the seller, named after `label`.
export function typedAmount(text, currency, label, min = 1) {
  if (!String(text ?? '').trim()) return undefined;
  const value = toMinor(text, currency);
  if (!Number.isInteger(value) || value < min) throw new Error(`${label}: ingresá un importe válido. ${amountHint(currency)}.`);
  return value;
}

export function fromMinor(amount, currency) {
  return amount ? (amount / 10 ** digits(currency)).toFixed(digits(currency)) : '';
}

// The panel is in Spanish: every number and date it shows is written in this one locale, and
// nobody else in the panel calls Intl. Amounts keep their own formatter (formatMoney).
export const PANEL_LOCALE = 'es-AR';

// Each formatter is built the first time it is used: a page that only imports this module (the
// public quiz reads errorText from it) creates none.
const lazy = make => { let made; return () => (made ??= make()); };
const numberFormat = options => lazy(() => new Intl.NumberFormat(PANEL_LOCALE, options));
const dateFormat = options => lazy(() => new Intl.DateTimeFormat(PANEL_LOCALE, options));
const formats = {
  number: numberFormat(),
  decimal: numberFormat({ maximumFractionDigits: 2 }),
  compact: numberFormat({ notation: 'compact', maximumFractionDigits: 1 }),
  percent: numberFormat({ style: 'percent', maximumFractionDigits: 1 }),
  rate: numberFormat({ style: 'percent', maximumFractionDigits: 2 }),
  // 24-hour clock, as Spanish writes the time.
  date: dateFormat({ dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: business.timeZone }),
  clock: dateFormat({ timeZone: business.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  day: dateFormat({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
  country: lazy(() => new Intl.DisplayNames(PANEL_LOCALE, { type: 'region' })),
  weekday: dateFormat({ weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
};

// A count of people, purchases or anything else that is not money.
export const formatNumber = value => formats.number().format(value);
// A ratio that is not a percentage (ROAS, sales needed), with up to two decimals.
export const formatDecimal = value => formats.decimal().format(value);
// Chart axes: 1,2 K instead of 1.200.
export const formatCompact = value => formats.compact().format(value);
// `value` is a fraction (0.25 is 25 %). A share of a total, with one decimal.
export const formatPercent = value => formats.percent().format(value);
// A conversion or click rate, which is small enough to need two decimals.
export const formatRate = value => value == null ? '—' : formats.rate().format(value);

// A moment, in the time zone of the business: date and time, or the time alone.
export const formatDate = timestamp => formats.date().format(timestamp);
export const formatClock = timestamp => formats.clock().format(timestamp);
// Time spent waiting, as minutes and seconds: 1:05.
export function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
// A business day is a YYYY-MM-DD key already in the business time zone; noon UTC keeps the date.
const dayDate = day => new Date(`${day}T12:00:00Z`);
export const formatDay = day => formats.day().format(dayDate(day));
// The same day without the year and with its weekday, for the tooltip of a daily chart.
export const formatWeekday = day => formats.weekday().format(dayDate(day));

// The name of a country from its ISO code: MX is México.
export const formatCountry = code => formats.country().of(code);

// Server validation messages are written for people; anything else gets the fallback.
export function errorText(error, fallback = 'No se pudo completar la acción. Volvé a intentar.') {
  return error instanceof ConvexError && typeof error.data === 'string' ? error.data : fallback;
}

export const STATUS_LABELS = { pending: 'Pendiente', paid: 'Pagado', expired: 'Vencido', refunded: 'Reembolsado', failed: 'Rechazado', needs_review: 'Revisar cobro' };
export const EMAIL_LABELS = { pending: 'Email de entrega en cola', sent: 'Email de entrega enviado', failed: 'El email de entrega falló', skipped: 'Email de entrega no enviado' };
export const EMAIL_ERRORS = { not_configured: 'falta configurar Resend', no_recipient: 'sin email del comprador', status_changed: 'la compra cambió de estado' };

export const platformLabels = {
  devices: { mobile: 'Celular', desktop: 'Computadora', tablet: 'Tablet' },
  systems: { ios: 'iPhone', ipados: 'iPad', android: 'Android', windows: 'Windows', macos: 'macOS', chromeos: 'ChromeOS', linux: 'Linux', other: 'Otro' },
  browsers: { facebook: 'Facebook', instagram: 'Instagram', chrome: 'Chrome', safari: 'Safari', edge: 'Edge', firefox: 'Firefox', other: 'Otro' },
};

export function formatPlatform({ operatingSystem, browser }) {
  return [platformLabels.systems[operatingSystem], platformLabels.browsers[browser]].filter(Boolean).join(' · ') || 'Sin identificar';
}
