import { fromMinor, toMinor } from './format.js';

// `ids`: the Meta campaigns with that name, when they are shown as one.
export function campaignLabel({ name, id, ids }) {
  if (ids?.length > 1) return `${name} · ${ids.length} campañas`;
  return id && id !== name ? name + ' · ' + id : name;
}

// Form of the Meta Ads totals saved per store and campaign (convex/ad_totals.ts).
// Every field is the text the admin typed; '' means "not entered". Landing page views are not
// typed: they are the store's own landing and quiz page views.
export const AD_COUNT_FIELDS = ['impressions', 'clicks'];
export const emptyAdDraft = () => ({ spend: '', impressions: '', clicks: '' });

export function adCount(raw) {
  if (!/^\d+$/.test(String(raw ?? '').trim())) return null;
  const value = Number(String(raw).trim());
  return Number.isSafeInteger(value) ? value : null;
}

// null keeps the legacy expense untouched until the admin explicitly replaces it.
export function adDraftFrom(row) {
  if (!row) return emptyAdDraft();
  return {
    spend: !row.spend ? '' : row.spend.currency === 'USD' ? fromMinor(row.spend.amount, 'USD') || '0' : null,
    ...Object.fromEntries(AD_COUNT_FIELDS.map(field => [field, row[field] == null ? '' : String(row[field])])),
  };
}

// Values to send to ad_totals:save, or the fields that are not valid yet.
export function parseAdDraft(draft) {
  const invalid = [];
  const spendText = draft.spend?.trim();
  const amount = spendText ? toMinor(spendText, 'USD') : null;
  if (spendText && !(Number.isSafeInteger(amount) && amount >= 0)) invalid.push('spend');
  const counts = Object.fromEntries(AD_COUNT_FIELDS.map(field => {
    const text = draft[field].trim();
    const value = text ? adCount(text) : null;
    if (text && value == null) invalid.push(field);
    return [field, value];
  }));
  if (draft.spend !== null) counts.spend = amount == null || invalid.includes('spend') ? null : { amount, currency: 'USD' };
  return { invalid, values: counts };
}

// True when the typed values say the same as the saved row (or nothing, without a row).
export function sameAsSaved(values, row) {
  const spend = row?.spend ?? null;
  const sameSpend = values.spend === undefined || (values.spend === null ? spend === null
    : spend !== null && spend.amount === values.spend.amount && spend.currency === values.spend.currency);
  return sameSpend && AD_COUNT_FIELDS.every(field => (values[field] ?? null) === (row?.[field] ?? null));
}

// `pending` replaces what is said about a typed spend when the spend is the imported one: why
// it is pending (src/lib/ad-spend.js pendingSpend), or null when it is not.
export function balanceWarnings(row, pending) {
  const warnings = [];
  if (row.missingIncome.length) warnings.push('Falta el valor original en USD de cobros en ' + row.missingIncome.join(', ') + '.');
  if (pending !== undefined) { if (pending) warnings.push(pending); }
  else if (row.missingRate) warnings.push('Falta la cotización del gasto en ' + row.missingRate + '.');
  else if (row.spend == null) warnings.push('Gasto pendiente de carga.');
  return warnings;
}
