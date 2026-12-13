// The figures the purchase pages state about an offer, all from the store's own prices.

// A product's discount badge compares its real reference and selling prices only.
export function productDiscount(price, reference) {
  if (!Number.isSafeInteger(price) || !Number.isSafeInteger(reference) || price <= 0 || reference <= price) return 0;
  return Math.min(99, Math.round((1 - price / reference) * 100));
}

export function offerTotals(offer) {
  const bonusValue = offer.bonuses.reduce((total, bonus) => total + (bonus.referenceValue || 0), 0);
  const reference = Math.max(offer.main.price, offer.main.compareAtPrice || 0) + bonusValue;
  const savings = Math.max(0, reference - offer.main.price);
  return { bonusValue, reference, savings, percent: reference ? Math.round(savings / reference * 100) : 0 };
}

// Checkout totals: what is charged, the reference value behind it and the difference.
// `upsells` are the extras the buyer selected.
export function checkoutTotals(offer, upsells) {
  const total = offer.main.price + upsells.reduce((sum, upsell) => sum + upsell.price, 0);
  const reference = offerTotals(offer).reference + upsells.reduce((sum, upsell) => sum + Math.max(upsell.price, upsell.compareAtPrice || 0), 0);
  return { total, reference, savings: Math.max(0, reference - total) };
}
