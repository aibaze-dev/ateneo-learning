import { createPlatformReport } from './platform.js';
import { addRevenue } from './profitability.js';
import { MAX_SOURCE_ROWS, OTHER_SOURCES, createSourceRow, sourceKey } from './attribution.js';

export const PRESENCE_WINDOW_MS = 45_000;
export const PRESENCE_REFRESH_MS = 15_000;
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

// Ad spend imported from Meta (convex/ad_spend.ts). The import runs every SPEND_SYNC_MINUTES:
// seldom on purpose, so Meta sees few requests. Meta refreshes its figures every 15 minutes, so
// an hour is trusted once a good sync ran SPEND_SETTLE_MS after it closed. The import may miss
// three runs in a row before the balances that need it go pending.
export const SPEND_SYNC_MINUTES = 30;
export const SPEND_SETTLE_MS = 30 * 60_000;
export const SPEND_STALE_MS = 4 * SPEND_SYNC_MINUTES * 60_000;

export function dateKey(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(timestamp);
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function shiftDate(day, offset) {
  return new Date(Date.parse(`${day}T12:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

// Locate the first instant of the business date, including DST transitions.
export function startOfDate(day, timeZone) {
  const utc = Date.parse(day + 'T00:00:00Z');
  let low = utc - DAY_MS;
  let high = utc + DAY_MS;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (dateKey(mid, timeZone) < day) low = mid + 1;
    else high = mid;
  }
  return high;
}

function localHour(timestamp, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).formatToParts(timestamp);
  return Number(parts.find(part => part.type === 'hour').value);
}

// The instant a wall-clock hour of a date starts in a time zone, across DST transitions. An
// hour that repeats when clocks go back is its first occurrence.
export function startOfHour(day, hour, timeZone) {
  const base = startOfDate(day, timeZone) + hour * HOUR_MS;
  for (const shift of [0, -HOUR_MS, HOUR_MS]) {
    const at = base + shift;
    if (dateKey(at, timeZone) === day && localHour(at, timeZone) === hour) return at;
  }
  return base;
}

// Clock hours counted from an anchor that is itself on the hour (the start of a business day).
export function floorHour(timestamp, anchor) {
  return anchor + Math.floor((timestamp - anchor) / HOUR_MS) * HOUR_MS;
}

// End of the last clock hour whose spend can be trusted after a good sync at `syncedAt`.
export function coveredUntil(syncedAt, anchor) {
  return floorHour(syncedAt - SPEND_SETTLE_MS, anchor);
}

// How far a period may trust the imported spend of the ad accounts a market has campaigns in:
// `until`, the end of the last clock hour all of them cover; `from`, where the first import of
// the slowest one got to; `stale`, the first one too long without a good sync. An account
// given up by hand counts as covered, with no spend.
export function spendCoverage(accounts, now, anchor) {
  let until = floorHour(now, anchor);
  let from = -Infinity;
  let stale = null;
  for (const account of accounts) {
    if (account.closedAt != null) continue;
    if (account.syncedAt == null || now - account.syncedAt > SPEND_STALE_MS) stale ??= account;
    until = Math.min(until, account.syncedAt == null ? -Infinity : coveredUntil(account.syncedAt, anchor));
    if (account.coveredFrom != null) from = Math.max(from, account.coveredFrom);
  }
  return { until, from, stale };
}

export function validRange(from, to) {
  const validDate = day => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T12:00:00Z`)) && shiftDate(day, 0) === day;
  return validDate(from) && validDate(to) && from <= to && (Date.parse(to) - Date.parse(from)) / DAY_MS < 366;
}

// Sets span the whole range. Daily uniques must never be added to get range uniques.
export function createReport(from, to) {
  const days = [];
  for (let day = from; day <= to; day = shiftDate(day, 1)) days.push(day);
  const report = createIntervalReport(days, row => row.day, row => row.day);
  return { ...report, finish() {
    const { buckets, ...rest } = report.finish();
    return { ...rest, days: buckets.map(({ key, ...counts }) => ({ day: key, ...counts })) };
  } };
}

export function markMissingPerson(target, page) {
  if (page === 'landing') target.missingLanding = true;
  else target.missingCheckout = true;
}

export function createIntervalReport(keys, viewKey, paymentKey) {
  // adSpend, in cents of the base currency, adClicks and adImpressions come from the Meta import.
  const bucket = () => ({ views: 0, landingViews: 0, checkoutViews: 0, unknownIpViews: 0, purchases: 0, checkoutPurchases: 0, revenue: {}, adSpend: 0, adClicks: 0, adImpressions: 0, ips: new Set(), landingIps: new Set(), checkoutIps: new Set() });
  const total = bucket();
  const platforms = createPlatformReport();
  const buckets = new Map(keys.map(key => [key, bucket()]));
  const recent = [];
  // Visits and purchases of the whole range by ad link; '' gathers those without campaign.
  const sources = new Map();
  const sourceOf = row => {
    const fits = !row.attribution || sources.has(sourceKey(row.attribution)) || sources.size < MAX_SOURCE_ROWS;
    const attribution = fits ? row.attribution : OTHER_SOURCES;
    const key = sourceKey(attribution);
    if (!sources.has(key)) sources.set(key, createSourceRow(attribution));
    return sources.get(key);
  };
  // A person counts once in the range: in the device and the ad link of their first visit.
  // The people of the devices, or of the links, then add up to the people of the range.
  const addPerson = (row, source) => {
    if (!row.ipHash) return markMissingPerson(source, row.page);
    if (!total[`${row.page}Ips`].has(row.ipHash)) source[`${row.page}People`]++;
  };
  const addTo = (target, row) => {
    target.views++;
    target[`${row.page}Views`]++;
    if (row.ipHash) { target.ips.add(row.ipHash); target[`${row.page}Ips`].add(row.ipHash); }
    else { target.unknownIpViews++; markMissingPerson(target, row.page); }
  };
  /** @param {ReturnType<typeof bucket>} value */
  const serialize = ({ ips, landingIps, checkoutIps, ...counts }) => ({ ...counts, uniques: ips.size, landingUniques: landingIps.size, checkoutUniques: checkoutIps.size });
  return {
    add(rows) {
      for (const row of rows) {
        const interval = buckets.get(viewKey(row));
        if (!interval) continue;
        platforms.visit(row, row.ipHash && !total.ips.has(row.ipHash));
        const source = sourceOf(row);
        addPerson(row, source);
        addTo(total, row); addTo(interval, row);
        source[`${row.page}Views`]++;
        recent.push({ id: row._id, at: row._creationTime, page: row.page, ipCode: row.ipHash?.slice(0, 12) ?? null });
      }
      recent.sort((a, b) => b.at - a.at);
      recent.splice(20);
    },
    addPurchases(rows) {
      for (const row of rows) {
        const interval = buckets.get(paymentKey(row));
        if (!interval) continue;
        platforms.payment(row);
        for (const target of [interval, total]) {
          target.purchases++;
          if (!row.postPurchase) target.checkoutPurchases++;
          addRevenue(target, row);
        }
        // Like the funnel: a purchase is a paid main order; revenue includes post-purchase.
        const source = sourceOf(row);
        if (!row.postPurchase) source.purchases++;
        addRevenue(source, row);
      }
    },
    // Imported ad spend rows of the store's campaigns. `spendKey` gives the interval of a row.
    addSpend(rows, spendKey) {
      for (const row of rows) {
        const interval = buckets.get(spendKey(row));
        if (!interval) continue;
        for (const target of [interval, total]) {
          target.adSpend += row.spend;
          target.adClicks += row.clicks;
          target.adImpressions += row.impressions;
        }
      }
    },
    finish() {
      return { ...platforms.data, total: serialize(total), buckets: [...buckets].map(([key, value]) => ({ key, ...serialize(value) })), recent, sources: [...sources.values()] };
    },
  };
}
