import { expect, it } from 'vitest';
import { offerSeries } from '../src/lib/offer-series.js';

const day = (day, usd, purchases = 1, partialIncome = false) => ({
  day, revenue: usd == null ? {} : { USD: usd }, purchases, partialIncome,
});

it('keeps days without payments distinct from incomplete USD income', () => {
  const { monthly, points } = offerSeries([day('2026-12-03', 900, 2, true), day('2026-12-01', null, 1, true)], '2026-12-03', false);
  expect(monthly).toBe(false);
  expect(points).toEqual([
    { date: '2026-12-01', income: null, purchases: 1, partial: true },
    { date: '2026-12-02', income: 0, purchases: 0, partial: false },
    { date: '2026-12-03', income: 900, purchases: 2, partial: true },
  ]);
});

it('shows calendar months, including the current one, and switches to the latest 30 days without mixing sales and post-purchases', () => {
  const daily = [day('2025-12-31', 1100), day('2026-02-28', 900), day('2026-02-04', 100, 0), day('2026-03-01', 200)];
  const { monthly, points } = offerSeries(daily, '2026-03-01', false);
  expect(monthly).toBe(true);
  expect(points.map(row => [row.date, row.income, row.purchases])).toEqual([
    ['2025-12', 1100, 1], ['2026-01', 0, 0], ['2026-02', 1000, 1], ['2026-03', 200, 1],
  ]);
  const recent = offerSeries(daily, '2026-03-01', true);
  expect(recent.points).toHaveLength(30);
  expect(recent.points[0].date).toBe('2026-01-31');
  expect(recent.points.reduce((sum, row) => sum + row.income, 0)).toBe(1200);
});
