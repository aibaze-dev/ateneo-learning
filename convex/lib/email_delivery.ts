import type { SendResult } from './resend';

// How every email is sent (purchase, support answer, recovery): up to MAX_ATTEMPTS tries, and a
// temporary failure (429/5xx/network) waits twice as long before each new one, starting at
// RETRY_BASE_MS. Each module saves the state on its own row (schema.ts `emailDelivery`).
export const MAX_ATTEMPTS = 5;
export const RETRY_BASE_MS = 60_000;

// What to record after try number `attempts` (counting from 1): sent, pending with the wait
// before the next try (`retryInMs`), or failed for good, with the provider's error.
export function nextDelivery(result: SendResult, attempts: number): { status: 'sent' | 'pending' | 'failed'; error?: string; retryInMs?: number } {
  if (result.ok === true) return { status: 'sent' };
  if (result.retryable && attempts < MAX_ATTEMPTS) return { status: 'pending', error: result.error, retryInMs: RETRY_BASE_MS * 2 ** (attempts - 1) };
  return { status: 'failed', error: result.error };
}
