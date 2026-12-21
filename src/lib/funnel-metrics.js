import { incomeSubtotal, purchaseConversion, purchaseMetrics, ratio } from '../../shared/profitability.js';

// A campaign counts principal orders in purchases. Period totals also include
// post-purchases and expose their principal count separately.
export function funnelMetrics(row = {}, ads = {}) {
  const landingPeople = row.landingPeople ?? row.landingUniques ?? 0;
  const checkoutPeople = row.checkoutPeople ?? row.checkoutUniques ?? 0;
  const landing = row.missingLanding ? null : landingPeople;
  const checkout = row.missingCheckout ? null : checkoutPeople;
  const purchases = row.checkoutPurchases ?? row.purchases ?? 0;
  const { clicks, impressions, balance } = ads;
  const revenue = balance?.partialIncome || row.partialIncome ? null : balance?.income ?? incomeSubtotal(row);
  const spend = balance?.partialSpend ? null : balance?.spend;
  const metrics = balance ?? purchaseMetrics(revenue, spend, purchases);
  const incomePerPerson = ratio(revenue, landing);
  const costPerPerson = ratio(spend, landing);
  return {
    ...metrics, landingPeople, checkoutPeople, purchases, incomePerPerson, costPerPerson,
    ctr: ratio(clicks, impressions),
    cpc: ratio(spend, clicks),
    cpm: ratio(spend == null ? null : spend * 1000, impressions),
    landingRate: ratio(landing, clicks),
    checkoutRate: ratio(checkout, landing),
    purchaseRate: ratio(purchases, checkout),
    conversion: purchaseConversion(row),
    checkoutCost: ratio(spend, checkout),
    targetConversion: ratio(costPerPerson, metrics.ticket),
    maxPersonCost: purchases > 0 ? incomePerPerson : null,
  };
}

// A gap in the chart means there were visits but no usable person identifier.
export function chartCounts(row) {
  const count = (people, views) => views > 0 && people === 0 ? null : people;
  return {
    ...row,
    uniques: count(row.uniques, row.views),
    landingUniques: count(row.landingUniques, row.landingViews),
    checkoutUniques: count(row.checkoutUniques, row.checkoutViews),
  };
}
