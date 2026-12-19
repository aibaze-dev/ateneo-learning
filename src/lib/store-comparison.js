import { purchaseConversion } from '../../shared/profitability.js';

const SORTS = {
  purchases: row => row.purchases,
  people: row => row.people,
  // A store without landing visits has no conversion; it goes after the ones that do.
  conversion: row => row.conversion ?? -1,
};

// Rows of «Comparar mercados», ranked by `sort`. Every store is listed: one without
// activity in the period gets zeros. `metrics` are the per-store rows of the global report.
export function compareStores(stores, metrics, sort = 'purchases') {
  const byStore = new Map(metrics.map(row => [row.storeId, row]));
  const rows = stores.map(store => {
    // `views` only tells whether the store had any activity; what is shown is people.
    const row = byStore.get(store._id) ?? {};
    const { views = 0, uniques: people = 0, landingUniques: landingPeople = 0, checkoutUniques: checkoutPeople = 0, purchases = 0, checkoutPurchases = 0, revenue = {}, partialIncome, missingLanding, missingCheckout } = row;
    // Same formula as «Conversión a compra» in each store's own report.
    const conversion = purchaseConversion(row);
    return { store, views, people, landingPeople, checkoutPeople, purchases, checkoutPurchases, revenue, partialIncome, missingLanding, missingCheckout, conversion };
  });
  const value = SORTS[sort] ?? SORTS.purchases;
  return rows.sort((a, b) => value(b) - value(a) || b.purchases - a.purchases || b.people - a.people || a.store.name.localeCompare(b.store.name));
}

export const MAX_COMPARED_STORES = 5;

// The stores the daily charts start with: the ones that lead in purchases, then people.
export function defaultComparedStores(rows) {
  return rows.filter(row => row.views || row.purchases).slice(0, MAX_COMPARED_STORES).map(row => row.store._id);
}

// Color slot of each compared store. A store keeps its slot while it stays selected, so
// adding or removing another store never repaints it; a new store takes the first free slot.
export function toggleComparedStore(slots, storeId) {
  const next = new Map(slots);
  if (next.has(storeId)) next.delete(storeId);
  else if (next.size < MAX_COMPARED_STORES) {
    const used = new Set(next.values());
    let slot = 0;
    while (used.has(slot)) slot++;
    next.set(storeId, slot);
  }
  return next;
}

// One point per day of the report for `measure` ('people' or 'purchases'): a value per
// compared store, plus `others` with the sum of the remaining stores.
export function storeDailyPoints(days, metrics, compared, measure) {
  return days.map(({ day }, index) => {
    const point = { day, others: 0 };
    for (const id of compared) point[id] = 0;
    for (const row of metrics) {
      const value = row.daily?.[measure][index] ?? 0;
      if (compared.includes(row.storeId)) point[row.storeId] = value;
      else point.others += value;
    }
    return point;
  });
}
