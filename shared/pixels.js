import { majorAmount } from './currencies.js';

// Pass through only the two existing identifiers set by Meta, never arbitrary cookies.
export function metaCookie(value) {
  return typeof value === 'string' && /^fb\.\d+\.\d{13}\.[\w.-]{1,500}$/.test(value) ? value : undefined;
}

export function pixelAmount(total, currency, isPostPurchase = false) {
  return { value: majorAmount(total, currency), currency, purchase_type: isPostPurchase ? 'upsell' : 'main' };
}

// Meta Pixel ids of an offer: every event of its stores is sent to all of them.
export const MAX_PIXELS = 5;

export function pixelIds(tracking) {
  return tracking?.metaPixelIds ?? [];
}
