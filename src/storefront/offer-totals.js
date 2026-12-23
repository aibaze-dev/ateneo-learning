import { compareAtPrice } from '../../shared/local-prices.js';

// The figures the purchase pages state about an offer, all from the store's own prices.

// A product's discount badge compares its real reference and selling prices only.
export function productDiscount(price, reference) {
  if (!Number.isSafeInteger(price) || !Number.isSafeInteger(reference) || price <= 0 || reference <= price) return 0;
  return Math.min(99, Math.round((1 - price / reference) * 100));
}

// Reference values are comparisons, never charges. Round each line with the same
// conversion used for the payment, even when the combined reference exceeds Stripe's cap.
const unchanged = amount => amount;

export function priceComparison({ price, compareAtPrice: regular }, amount = unchanged) {
  const total = amount(price);
  const original = Number.isSafeInteger(compareAtPrice(price, regular)) ? amount(regular) : total;
  return { total, reference: original, savings: original - total };
}

export function productTotals(products, amount = unchanged) {
  const lines = products.map(item => priceComparison(item, amount));
  const total = lines.reduce((sum, line) => sum + line.total, 0);
  const savings = lines.reduce((sum, line) => sum + line.savings, 0);
  return { total, reference: total + savings, savings };
}

export function offerTotals(offer, amount = unchanged) {
  const bonusValue = offer.bonuses.reduce((sum, bonus) => sum + amount(bonus.referenceValue || 0), 0);
  const main = priceComparison(offer.main, amount);
  const reference = main.reference + bonusValue;
  const savings = main.savings + bonusValue;
  return { bonusValue, reference, savings, percent: productDiscount(main.total, reference) };
}

export function checkoutTotals(offer, upsells, amount = unchanged) {
  const main = offerTotals(offer, amount);
  const extras = productTotals(upsells, amount);
  const total = amount(offer.main.price) + extras.total;
  return { total, reference: main.reference + extras.reference, savings: main.savings + extras.savings };
}
