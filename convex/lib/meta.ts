import type { Doc, Id } from './functions';
import { metaCookie, pixelIds } from '../../shared/pixels.js';
import { normalizeIp } from './analytics_ip';

// Meta's Graph API, with the version every call of the project uses.
export const META_GRAPH = 'https://graph.facebook.com/v25.0';

// Server secrets are scoped to individual pixels. Invalid config disables the connection.
export function metaToken(pixelId: string): string | undefined {
  if (!process.env.META_CAPI_TOKENS || !/^\d+$/.test(pixelId)) return;
  try {
    const tokens = JSON.parse(process.env.META_CAPI_TOKENS);
    const token = !Array.isArray(tokens) && tokens?.[pixelId];
    if (typeof token === 'string' && token.trim()) return token.trim();
  } catch { /* optional integration */ }
}

export function capiPixels(ids: string[]) {
  return ids.filter(id => metaToken(id));
}

export function metaSettings(tracking: Doc<'offers'>['tracking']) {
  return capiPixels(pixelIds(tracking)).length ? { metaCapi: true } : {};
}

// No server tracking for legacy transactions without a record of the original destinations.
export function activeCapiPixels(ids: string[], tx: Doc<'transactions'>) {
  return capiPixels(ids.filter(id => tx.checkoutCapiPixels?.includes(id)));
}

// Neither the delivery key nor any buyer or quiz identifier goes in the event ID.
export async function purchaseEventId(id: Id<'transactions'>) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('purchase:' + id));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

// A first opening from an email days later is outside Meta's 48-hour deduplication window.
export function purchasePixels(ids: string[], transaction: Doc<'transactions'>) {
  if (transaction.pixelClaimedAt !== undefined) return [];
  const original = transaction.checkoutPixels ?? ids;
  const late = transaction.paidAt && Date.now() - transaction.paidAt >= 47 * 3600_000;
  return ids.filter(id => original.includes(id) && !transaction.pixelSentTo?.includes(id)
    && !(late && transaction.metaSentTo?.includes(id)));
}

type MetaContext = NonNullable<Doc<'transactions'>['metaContext']>;
export function checkoutContext(browser: MetaContext['browser'], url: string, request: { userAgent: string | null; ip: string | null }): MetaContext | undefined {
  const userAgent = request.userAgent?.trim().slice(0, 1024);
  if (!userAgent) return;
  const ip = normalizeIp(request.ip);
  const fbp = metaCookie(browser.fbp);
  const fbc = metaCookie(browser.fbc);
  return { userAgent, ...(ip ? { ip } : {}), url, browser: { ...(fbp ? { fbp } : {}), ...(fbc ? { fbc } : {}) } };
}
