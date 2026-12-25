import { BASE_CURRENCY, currencyDigits } from './currencies.js';

// Stripe reports cumulative refunds. Reverse the equivalent booked at checkout
// once, even if the refund arrived in pieces. Never apply today's exchange rate.
export function paymentAmounts(order, payment) {
  const { amount, currency } = payment;
  const refunded = payment.status === 'refunded' ? amount : Math.min(amount, Math.max(0, payment.refundedAmount ?? 0));
  const loss = Math.min(amount - refunded, Math.max(0, payment.disputeLoss ?? 0));
  const base = currency === BASE_CURRENCY ? amount : order.base?.currency === BASE_CURRENCY ? order.base.amount : null;
  const usd = base === null || amount <= 0 ? null : base - Math.round(base * (refunded + loss) / amount);
  return { amount, currency, refunded, usd, ...(loss ? { loss } : {}) };
}

// Snap only floating point noise near a whole cent or sale. Real fractions
// (including positive sub-cent ad costs) must survive until presentation.
function normalize(value) {
  const whole = Math.round(value);
  return whole !== 0 && Math.abs(value - whole) <= 4 * Number.EPSILON * Math.abs(value) ? whole : value;
}

export const ratio = (amount, base) => amount != null && base > 0 ? amount / base : null;

export const purchaseConversion = row => row.missingLanding ? null
  : ratio(row.checkoutPurchases ?? row.purchases, row.landingUniques ?? row.landingPeople);

export function addRevenue(target, payment) {
  if (payment.usd != null) {
    target.revenue.USD = (target.revenue.USD ?? 0) + payment.usd;
    return;
  }
  target.partialIncome = true;
  if (payment.currency) {
    target.missingIncome ??= [];
    if (!target.missingIncome.includes(payment.currency)) target.missingIncome.push(payment.currency);
  }
}

// Merge reports without counting an empty period as a payment of zero.
export function mergeRevenue(target, row) {
  if (row.revenue.USD != null) addRevenue(target, { usd: row.revenue.USD });
  if (row.partialIncome) target.partialIncome = true;
  if (row.missingIncome) target.missingIncome = [...new Set([...(target.missingIncome ?? []), ...row.missingIncome])];
}

export function incomeSubtotal(row) {
  return row.revenue?.USD ?? (row.partialIncome ? null : 0);
}

function spendUsd(spend, fx) {
  if (!spend) return null;
  const { amount, currency } = spend;
  if (amount === 0 || currency === BASE_CURRENCY) return amount;
  const rate = fx?.rates[currency];
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return normalize(amount * 10 ** (currencyDigits(BASE_CURRENCY) - currencyDigits(currency)) / rate);
}

export function purchaseMetrics(income, spend, purchases) {
  const ticket = ratio(income, purchases);
  return {
    ticket, cpa: ratio(spend, purchases), roas: ratio(income, spend),
    requiredSales: spend != null && ticket > 0 ? Math.ceil(normalize(spend / ticket)) : null,
  };
}

function balance(income, spend, partialIncome, partialSpend, purchases) {
  const profit = partialIncome || partialSpend ? null : income - spend;
  return {
    income, spend, partialIncome, partialSpend, purchases, profit,
    margin: ratio(profit, income),
    ...purchaseMetrics(partialIncome ? null : income, partialSpend ? null : spend, purchases),
  };
}

export function adBalance(row, spend, fx) {
  const usd = spendUsd(spend, fx);
  return {
    ...balance(incomeSubtotal(row), usd, !!row.partialIncome, usd == null, row.checkoutPurchases ?? row.purchases ?? 0),
    hasKnownIncome: row.revenue?.USD != null,
    missingIncome: row.missingIncome ?? [],
    missingRate: spend && usd == null ? spend.currency : null,
  };
}

export function offerBalance(markets) {
  const count = key => markets.every(row => row[key] != null) ? markets.reduce((sum, row) => sum + row[key], 0) : null;
  const partial = markets.some(row => row.partialIncome);
  const total = balance(
    partial && !markets.some(row => row.hasKnownIncome) ? null : markets.reduce((sum, row) => sum + (row.income ?? 0), 0),
    markets.some(row => row.spend != null) ? normalize(markets.reduce((sum, row) => sum + (row.spend ?? 0), 0)) : null,
    partial,
    markets.some(row => row.partialSpend),
    markets.reduce((sum, row) => sum + row.purchases, 0),
  );
  return { ...total, clicks: count('clicks'), impressions: count('impressions') };
}
