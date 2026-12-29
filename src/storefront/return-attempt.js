import { local, storageKeys } from './storage.js';
import { sessionDeadline, sessionExpiresAt } from '../../shared/checkout-session.js';

// A second tab can retry the same open cart on this device. A forwarded link
// alone must never reveal another browser's Stripe session or delivery key.
export async function returnAttempt(token, subdomain, stage, currency, fresh = false, endedId) {
  if (!token || !crypto.subtle) return crypto.randomUUID();
  const key = storageKeys.returnAttempt(subdomain, stage);
  const bytes = new TextEncoder().encode(JSON.stringify([token, currency]));
  const digest = await crypto.subtle.digest('SHA-256', bytes).catch(() => null);
  if (!digest) return crypto.randomUUID();
  const fingerprint = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  function reserve() {
    let saved;
    try { saved = JSON.parse(local.get(key)); } catch { /* damaged browser data */ }
    if (saved?.fingerprint === fingerprint && saved.until > Date.now() && saved.id && !fresh && saved.id !== endedId) return saved.id;
    const id = crypto.randomUUID();
    local.set(key, JSON.stringify({ fingerprint, id, until: sessionDeadline(sessionExpiresAt() * 1000) }));
    return id;
  }
  // Some embedded/private browsers cannot acquire locks or retain a marker.
  try { if (navigator.locks?.request) return await navigator.locks.request(key, reserve); } catch { /* unavailable */ }
  return reserve();
}

// An early Stripe rejection can arrive before the local marker times out.
// Only a server-confirmed end or stale quote permits replacement, never a network error.
export async function startCart(start, attempt, args) {
  // Checkout and /oferta share this in-memory key. A recovery link or a copy
  // of the attempt ID alone must never restore a saved-card visit.
  if (!args.returnToken && args.elements && args.emailOnly) {
    attempt.cardRetryKey ??= crypto.randomUUID();
    args = { ...args, oneClick: true, cardRetryKey: attempt.cardRetryKey };
  }
  try { return await start(args); }
  catch (error) {
    if (!args.returnToken || error?.data?.code !== 'return_attempt_ended') throw error;
    const stage = args.finalDownsell ? 'final' : args.downsell ? 'downsell' : 'checkout';
    attempt.id = await returnAttempt(args.returnToken, args.subdomain, stage, args.currency, false, args.attemptId);
    return start({ ...args, attemptId: attempt.id });
  }
}
