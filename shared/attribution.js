import { incomeSubtotal, mergeRevenue, purchaseConversion } from './profitability.js';

// Campaign parameters of the ad link that brought a visitor. The Meta link template is:
// ?utm_source={{site_source_name}}&utm_medium={{adset.name}}&utm_campaign={{campaign.name}}
// &utm_content={{ad.name}}&utm_term={{placement}}
// &campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}
// Stored field -> URL parameter. The same names are sent to Stripe as metadata.
export const ATTRIBUTION_PARAMS = {
  source: 'utm_source', medium: 'utm_medium', campaign: 'utm_campaign', content: 'utm_content', term: 'utm_term',
  campaignId: 'campaign_id', adsetId: 'adset_id', adId: 'ad_id',
};
export const ATTRIBUTION_FIELDS = Object.keys(ATTRIBUTION_PARAMS);
export const ATTRIBUTION_MAX_LENGTH = 150;
const ID_FIELDS = ['campaignId', 'adsetId', 'adId'];

function clean(field, value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  // A link opened before Meta replaced its placeholders says nothing about the campaign.
  if (!text || text.includes('{{')) return '';
  if (ID_FIELDS.includes(field)) return /^[A-Za-z0-9_.-]{1,64}$/.test(text) ? text : '';
  // Cut by code point: names often carry emoji and half of one is not valid text.
  return Array.from(text).slice(0, ATTRIBUTION_MAX_LENGTH).join('').trim();
}

// Keeps only the known fields, trimmed and bounded. Runs in the browser and again on the
// server: what a browser sends is never stored as it arrives.
/** @returns {Record<string, string> | undefined} */
export function cleanAttribution(value) {
  if (!value || typeof value !== 'object') return undefined;
  /** @type {Record<string, string>} */
  const result = {};
  for (const field of ATTRIBUTION_FIELDS) {
    const text = clean(field, value[field]);
    if (text) result[field] = text;
  }
  return Object.keys(result).length ? result : undefined;
}

export function parseAttribution(search) {
  let params;
  try { params = new URLSearchParams(search); } catch { return undefined; }
  return cleanAttribution(Object.fromEntries(ATTRIBUTION_FIELDS.map(field => [field, params.get(ATTRIBUTION_PARAMS[field]) ?? undefined])));
}

// { utm_source: 'ig', campaign_id: '123', … } for Stripe metadata.
export function attributionMetadata(attribution) {
  const clean = cleanAttribution(attribution);
  return clean ? Object.fromEntries(Object.entries(clean).map(([field, value]) => [ATTRIBUTION_PARAMS[field], value])) : {};
}

// With this link template utm_medium carries the ad set name and utm_term the placement.
export const SOURCE_DIMENSIONS = {
  campaign: { label: 'Campaña', levels: ['campaign'] },
  adset: { label: 'Conjunto', levels: ['campaign', 'adset'] },
  ad: { label: 'Anuncio', levels: ['campaign', 'adset', 'ad'] },
  placement: { label: 'Ubicación', levels: ['placement'] },
  source: { label: 'Fuente', levels: ['source'] },
};
const LEVELS = {
  campaign: { id: 'campaignId', name: 'campaign' },
  adset: { id: 'adsetId', name: 'medium' },
  ad: { id: 'adId', name: 'content' },
  placement: { name: 'term' },
  source: { name: 'source' },
};
// A link from before the template carried IDs names its campaign only, and Meta campaigns with
// the same name are one campaign to the seller. `aliases` (campaignAliases) says which ID a
// campaign is known by, from its name or from the ID of a namesake, so all its visits are one
// campaign and not several.
const campaignIdOf = (attribution, aliases) => attribution?.campaignId
  ? aliases?.ids.get(attribution.campaignId) ?? attribution.campaignId : aliases?.names.get(attribution?.campaign) ?? '';
const levelKey = (attribution, level, aliases) => (level === 'campaign' ? campaignIdOf(attribution, aliases) : attribution?.[LEVELS[level].id])
  || attribution?.[LEVELS[level].name] || '';
const levelName = (attribution, level) => attribution?.[LEVELS[level].name] || attribution?.[LEVELS[level].id] || '';

// One row per distinct link (campaign, ad set, ad, placement and source). IDs identify a
// row when present, because names can repeat; the report shows the names.
export function sourceKey(attribution) {
  return attribution ? JSON.stringify(Object.keys(LEVELS).map(level => levelKey(attribution, level))) : '';
}

// recordView is public: made-up links must not grow a report without bound. Past this
// many distinct links, new ones are added up in a single row.
export const MAX_SOURCE_ROWS = 5000;
export const OTHER_SOURCES = Object.fromEntries(['source', 'medium', 'campaign', 'content', 'term'].map(field => [field, 'Otros enlaces']));

export function createSourceRow(attribution) {
  return { attribution: attribution ?? null, landingViews: 0, checkoutViews: 0, landingPeople: 0, checkoutPeople: 0, purchases: 0, revenue: {} };
}

const groupKey = (attribution, levels, aliases) => attribution && levels.some(level => levelKey(attribution, level, aliases))
  ? JSON.stringify(levels.map(level => levelKey(attribution, level, aliases))) : '';

export const campaignKey = (attribution, aliases) => groupKey(attribution, ['campaign'], aliases);
// The key of a campaign known only by its ID or only by its name.
export const campaignIdKey = id => JSON.stringify([id]);

// How the imported campaigns of a market are known in its reports (analytics.ts adsResult).
// `names`: in the market the seller chose for a campaign, the visits that only carry its name
// are its own. `ids`: the IDs of the campaigns with the same name, which are shown as one. Any
// other name or ID stays a row of its own.
export function campaignAliases(campaigns = []) {
  const names = new Map(campaigns.filter(campaign => campaign.cleanName).map(campaign => [campaign.cleanName, campaign.campaignId]));
  const ids = new Map(campaigns.flatMap(campaign => (campaign.ids ?? []).map(id => [id, campaign.campaignId])));
  return { names, ids };
}

// Rows of one campaign. `key` is the key groupSources(rows, 'campaign') gives that campaign.
export function filterByCampaign(rows, key, aliases) {
  return rows.filter(row => campaignKey(row.attribution, aliases) === key);
}

const money = group => incomeSubtotal(group) ?? -1;

// Adds up the rows of a report by one dimension. Rows without campaign data stay together
// in a single row with an empty name. `id` is the campaign, ad set or ad ID of the group,
// when the link carried one, or the one `aliases` gives the name of a campaign.
export function groupSources(rows, dimension, aliases) {
  const { levels } = SOURCE_DIMENSIONS[dimension];
  const lastLevel = levels.at(-1);
  const last = LEVELS[lastLevel];
  const groups = new Map();
  for (const row of rows) {
    const key = groupKey(row.attribution, levels, aliases);
    let group = groups.get(key);
    if (!group) {
      const names = key ? levels.map(level => levelName(row.attribution, level) || '—') : [];
      const id = !key || !last.id ? '' : lastLevel === 'campaign' ? campaignIdOf(row.attribution, aliases) : row.attribution[last.id] || '';
      group = { key, id, name: names.at(-1) ?? '', parents: names.slice(0, -1), landingViews: 0, checkoutViews: 0, landingPeople: 0, checkoutPeople: 0, purchases: 0, revenue: {} };
      groups.set(key, group);
    }
    group.landingViews += row.landingViews;
    group.checkoutViews += row.checkoutViews;
    // Each person is in one row only (the link of their first visit), so these add up.
    group.landingPeople += row.landingPeople ?? 0;
    group.checkoutPeople += row.checkoutPeople ?? 0;
    group.purchases += row.purchases;
    mergeRevenue(group, row);
    if (row.missingLanding) group.missingLanding = true;
    if (row.missingCheckout) group.missingCheckout = true;
  }
  return [...groups.values()].sort((a, b) => money(b) - money(a) || b.purchases - a.purchases || b.landingPeople - a.landingPeople
    // On a tie, visits without campaign go last.
    || (a.key === '') - (b.key === '') || a.name.localeCompare(b.name));
}

// Columns the report can be ordered by. Conversion compares purchases with the people who
// saw the landing; a group without any has none and goes last.
export const SOURCE_METRICS = {
  landingPeople: group => group.landingPeople,
  checkoutPeople: group => group.checkoutPeople,
  purchases: group => group.purchases,
  conversion: group => purchaseConversion(group) ?? -1,
  revenue: money,
};

// Orders the groups of groupSources by one column. Ties keep the order they came in.
export function sortSources(groups, metric, descending = true) {
  const value = SOURCE_METRICS[metric];
  return [...groups].sort((a, b) => descending ? value(b) - value(a) : value(a) - value(b));
}

// The group with the highest value of a column among those that came from an ad link, or
// null when none has any.
export function topSource(groups, metric) {
  const value = SOURCE_METRICS[metric];
  let top = null;
  for (const group of groups) if (group.key && value(group) > 0 && (!top || value(group) > value(top))) top = group;
  return top;
}
