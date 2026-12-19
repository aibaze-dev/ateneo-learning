import { incomeSubtotal, mergeRevenue } from '../../shared/profitability.js';
import { DAY_MS, shiftDate } from '../../shared/analytics.js';

// Keep missing USD distinct from a quiet day, including when grouping by month.
export function offerSeries(daily, today, lastMonth) {
  const start = lastMonth ? shiftDate(today, -29) : daily.reduce((first, row) => row.day < first ? row.day : first, today);
  const monthly = Date.parse(today) - Date.parse(start) >= 60 * DAY_MS;
  const key = day => monthly ? day.slice(0, 7) : day;
  const points = new Map();
  const cursor = new Date(monthly ? key(start) + '-01' : start);
  while (cursor.getTime() <= Date.parse(today)) {
    const date = key(cursor.toISOString().slice(0, 10));
    points.set(date, { date, purchases: 0, revenue: {}, partialIncome: false });
    if (monthly) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  for (const row of daily) {
    const point = points.get(key(row.day));
    if (!point) continue;
    point.purchases += row.purchases;
    mergeRevenue(point, row);
  }
  return {
    monthly,
    points: Array.from(points.values(), point => ({
      date: point.date, purchases: point.purchases, income: incomeSubtotal(point), partial: point.partialIncome,
    })),
  };
}
