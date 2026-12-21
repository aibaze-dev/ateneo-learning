import { expect, it } from 'vitest';
import { adBalance } from '../shared/profitability.js';
import { chartCounts, funnelMetrics } from '../src/lib/funnel-metrics.js';

function measure({ revenue, spend, ...row }) {
  const data = { ...row, revenue: { USD: revenue }, partialIncome: revenue == null };
  const balance = adBalance(data, spend == null ? null : { amount: spend, currency: 'USD' });
  return funnelMetrics(data, { balance });
}

const period = { landingPeople: 290, checkoutPeople: 34, purchases: 4, revenue: 9600, spend: 25300 };

it('derives the funnel and break-even targets from the full-precision period totals', () => {
  const m = measure(period);
  expect(m.costPerPerson / 100).toBeCloseTo(0.87);
  expect(m.incomePerPerson / 100).toBeCloseTo(0.33);
  expect(m.checkoutCost / 100).toBeCloseTo(7.44);
  expect(m.checkoutRate * 100).toBeCloseTo(11.7241);
  expect(m.purchaseRate * 100).toBeCloseTo(11.7647);
  expect(m.conversion * 100).toBeCloseTo(1.38);
  expect(m.cpa).toBe(6325);
  expect(m.roas).toBeCloseTo(0.38);
  expect(m.ticket).toBe(2400);
  expect(m.targetConversion * 100).toBeCloseTo(3.64);
  expect(m.requiredSales).toBe(11);
  expect(m.maxPersonCost).toBe(m.incomePerPerson);
});

it('keeps measured zeros distinct from missing spend, visits and orders', () => {
  const m = measure({ ...period, purchases: 0, revenue: 0 });
  expect(m.conversion).toBe(0);
  expect(m.roas).toBe(0);
  expect(m.cpa).toBeNull();
  expect(m.requiredSales).toBeNull();
  const empty = measure({ ...period, spend: null, landingPeople: 0, checkoutPeople: 0 });
  for (const key of ['costPerPerson', 'conversion', 'roas', 'cpa', 'purchaseRate', 'requiredSales']) expect(empty[key]).toBeNull();
  expect(empty.ticket).toBe(2400);
});

it('keeps break-even targets unavailable when original revenue is incomplete', () => {
  const m = measure({ ...period, revenue: null });
  for (const key of ['ticket', 'maxPersonCost', 'targetConversion', 'requiredSales']) expect(m[key]).toBeNull();
});

it('withholds only the rates and costs affected by unidentified people', () => {
  const row = { landingUniques: 3000, checkoutUniques: 10, purchases: 2, checkoutPurchases: 1, revenue: { USD: 1000 } };
  const balance = adBalance(row, { amount: 500, currency: 'USD' });
  const ads = { clicks: 3000, impressions: 6000, balance };
  expect(funnelMetrics({ ...row, missingLanding: true }, ads)).toMatchObject({
    landingRate: null, conversion: null, checkoutRate: null, incomePerPerson: null, costPerPerson: null,
    purchaseRate: 0.1, checkoutCost: 50, cpa: 500, roas: 2, ctr: 0.5,
  });
  expect(funnelMetrics({ ...row, missingCheckout: true }, ads)).toMatchObject({
    checkoutRate: null, purchaseRate: null, checkoutCost: null, landingRate: 1, conversion: 1 / 3000,
  });
});

it('calculates CPC only for known spend and positive clicks', () => {
  const balance = { spend: 1234 };
  expect(funnelMetrics({}, { balance, clicks: 20 }).cpc).toBe(61.7);
  expect(funnelMetrics({}, { balance, clicks: 0 }).cpc).toBeNull();
  expect(funnelMetrics({}, { balance: { ...balance, partialSpend: true }, clicks: 20 }).cpc).toBeNull();
});

it('keeps chart gaps, measured zeros and principal sales distinct without changing the report', () => {
  const counts = { views: 3, uniques: 1, landingViews: 2, landingUniques: 1, checkoutViews: 1, checkoutUniques: 0, checkoutPurchases: 0 };
  expect(chartCounts(counts)).toEqual({ ...counts, checkoutUniques: null });
  expect(counts.checkoutUniques).toBe(0);
  expect(chartCounts({ ...counts, checkoutViews: 0 }).checkoutUniques).toBe(0);
  expect(chartCounts({ ...counts, uniques: 0 }).uniques).toBeNull();
});
