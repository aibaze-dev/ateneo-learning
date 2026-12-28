import { startOfDate, startOfHour } from '../../shared/analytics';
import { META_GRAPH } from './meta';
import type { Doc } from './functions';

// Read-only access to Meta's Marketing API for the ad spend import (convex/ad_spend.ts).
// The access token travels in the request and nowhere else: no address, page link or
// response header is ever logged, stored or returned, because Meta echoes the token in them.
// The only thing read from the headers is how much of its quota Meta says is used.

// META_ADS_TOKENS is a JSON map of a label for each business portfolio to the system-user
// token (ads_read only) that sees its ad accounts. Invalid config disables the import.
// `used` is the highest share of its quota, in percent, that Meta reported in this run, and
// `requests` how many times Meta was asked in it.
export type MetaAccess = { label: string; token: string; used: number; requests: number };
export function adsTokens(): MetaAccess[] {
  if (!process.env.META_ADS_TOKENS) return [];
  try {
    const tokens = JSON.parse(process.env.META_ADS_TOKENS);
    if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return [];
    return Object.entries(tokens).flatMap(([label, token]) =>
      label.trim() && typeof token === 'string' && token.trim() ? [{ label: label.trim(), token: token.trim(), used: 0, requests: 0 }] : []);
  } catch { return []; }
}

// `slow`: Meta said the requests are too many, or its quota is running out.
export class MetaAdsError extends Error {
  constructor(message: string, readonly code?: number, readonly subcode?: number, readonly slow = false) { super(message); }
}

// Meta's codes for too many requests: of the app, the user, the page, a custom limit and the
// limits by business use case.
const throttled = (status: number, code?: number) => status === 429 || code === 4 || code === 17 || code === 32 || code === 613
  || (code !== undefined && code >= 80000 && code <= 80014);

// Meta reports in these headers how much of each quota is used, in percent. The import stops
// asking at half of any of them, long before Meta would turn it down.
export const USAGE_LIMIT = 50;
const USAGE_HEADERS = ['x-app-usage', 'x-ad-account-usage', 'x-business-use-case-usage', 'x-fb-ads-insights-throttle'];
const USAGE_FIELDS = ['call_count', 'total_time', 'total_cputime', 'acc_id_util_pct', 'app_id_util_pct'];
function usageOf(headers: Headers) {
  let used = 0;
  const read = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if (typeof inner !== 'number') read(inner);
      else if (USAGE_FIELDS.includes(key) && Number.isFinite(inner)) used = Math.max(used, inner);
    }
  };
  for (const name of USAGE_HEADERS) {
    try { read(JSON.parse(headers.get(name) ?? 'null')); } catch { /* Not a meter: nothing to read. */ }
  }
  return used;
}

type Params = Record<string, string | number>;
type Page = { data?: unknown; paging?: { cursors?: { after?: string }; next?: string } };

// One page. The error keeps only what Meta says about the failure, with its code and subcode,
// which are what tells a blocked app from a missing permission or a rate limit. Never the request.
// Once the quota is past its limit nothing else is asked in this run.
async function graphPage(path: string, params: Params, access: MetaAccess): Promise<Page> {
  const { token } = access;
  if (access.used >= USAGE_LIMIT) {
    throw new MetaAdsError(`Meta informa el cupo de consultas al ${Math.round(access.used)} %: la importación espera para no pasarse`, undefined, undefined, true);
  }
  const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])), access_token: token });
  let response: Response;
  access.requests++;
  try { response = await fetch(`${META_GRAPH}/${path}?${query}`); }
  catch { throw new MetaAdsError('Meta did not answer'); }
  access.used = Math.max(access.used, usageOf(response.headers));
  const body = await response.json().catch(() => null) as (Page & { error?: { message?: string; code?: number; error_subcode?: number } }) | null;
  if (!response.ok || !body || body.error) {
    const error = body?.error;
    const codes = [error?.code, error?.error_subcode].filter(Boolean).join('/');
    const said = String(error?.message ?? `Meta answered ${response.status}`).replaceAll(token, '[token]');
    throw new MetaAdsError(codes ? `${said} (Meta ${codes})` : said, error?.code, error?.error_subcode, throttled(response.status, error?.code));
  }
  return body;
}

// Every row of a list. The next page is asked for with the `after` cursor: the `next` link
// Meta sends carries the token and is only read as "there is more".
export async function graphRows<Row>(path: string, params: Params, access: MetaAccess, maxPages = 200): Promise<Row[]> {
  const rows: Row[] = [];
  let after: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = await graphPage(path, after ? { ...params, after } : params, access);
    if (Array.isArray(result.data)) rows.push(...result.data as Row[]);
    after = result.paging?.next ? result.paging.cursors?.after : undefined;
    if (!after) return rows;
  }
  throw new MetaAdsError('Meta sent more pages than expected');
}

// What is counted of every ad: spend in cents of the base currency, impressions and link clicks.
export const FIGURES = ['spend', 'impressions', 'clicks'] as const;
export type Figures = Record<typeof FIGURES[number], number>;
export const noFigures = (): Figures => ({ spend: 0, impressions: 0, clicks: 0 });
export function addFigures(target: Figures, row: Figures, sign = 1) {
  for (const field of FIGURES) target[field] += sign * row[field];
}
export const sumFigures = (rows: Figures[]) => rows.reduce((total: Figures, row) => { addFigures(total, row); return total; }, noFigures());

// What a balance needs of an ad account to know how far its spend is imported
// (shared/analytics.js spendCoverage).
export const accountCover = (row: Doc<'adAccounts'>) => ({
  accountId: row.accountId, name: row.name, syncedAt: row.syncedAt ?? null, closedAt: row.closedAt ?? null,
  coveredFrom: row.backfill ? startOfDate(row.backfill, row.timeZone) : null,
});

// One row of an insights report as the import stores it: a campaign's spend in one clock hour
// of its ad account, or in one whole account day when the report has no hours. The account
// totals are read with it too, without a campaign.
export type SpendRow = Figures & { campaignId: string; name: string; day: string; start: number; span: 'hour' | 'day'; unidentified?: boolean };
export const HOURLY_BREAKDOWN = 'hourly_stats_aggregated_by_advertiser_time_zone';
const HOUR = /^(\d{2}):00:00 - \d{2}:59:59$/;

// Meta sends every figure as text. Anything it cannot be read from stops the import of that
// range, so a day is never saved by halves.
function figure(value: unknown) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) throw new MetaAdsError('Meta sent a figure that cannot be read');
  return number;
}

export function readInsight(row: Record<string, unknown>, timeZone: string): SpendRow {
  const day = row.date_start;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || row.date_stop !== day) throw new MetaAdsError('Meta sent a day that cannot be read');
  const slot = row[HOURLY_BREAKDOWN];
  const hour = slot === undefined ? null : HOUR.exec(String(slot))?.[1];
  if (slot !== undefined && !hour) throw new MetaAdsError('Meta sent an hour that cannot be read');
  return {
    campaignId: typeof row.campaign_id === 'string' ? row.campaign_id : '',
    name: typeof row.campaign_name === 'string' ? row.campaign_name : '',
    day, span: hour ? 'hour' : 'day',
    start: hour ? startOfHour(day, Number(hour), timeZone) : startOfDate(day, timeZone),
    spend: Math.round(figure(row.spend) * 100),
    impressions: Math.round(figure(row.impressions)),
    clicks: Math.round(figure(row.inline_link_clicks)),
  };
}
