import { DAY_MS } from './analytics.js';

// UTM for the recovery link. Only a recorded click or send can credit a payment.
export const RECOVERY_CAMPAIGN = { source: 'email', medium: 'recovery' };

// A person starts the emails at most once in this time, however many checkouts they leave: the
// emails bring people back to a checkout they may leave again, so it outlasts the last one.
export const RECOVERY_PAUSE_MS = 14 * DAY_MS;

// An email that had to go out and did not. Leaving it out on purpose (the person bought, the
// store is not active) is not an error.
export const SKIPPED_WITH_ERROR = ['not_configured', 'no_recipient'];
const isRecoveryError = (status, error) => status === 'failed' || (status === 'skipped' && SKIPPED_WITH_ERROR.includes(error));

// Operational state is shared by the bell, the order list and the recovery panel.
// A missing job gets 15 minutes of slack. Retries normally finish within 20.
export function deliveryState(email, bought, now) {
  const { status, error, updatedAt, dueAt } = email;
  if (bought && (status === null || status === 'pending')) return { id: 'bought' };
  if (status === null) {
    if (dueAt == null) return { id: 'omitted', reason: 'not_planned' };
    return now - dueAt > 15 * 60_000 ? { id: 'error', reason: 'late' } : { id: 'scheduled' };
  }
  if (status === 'pending') {
    if (dueAt > now) return { id: 'scheduled' };
    return now - Math.max(dueAt ?? 0, updatedAt) > 60 * 60_000 ? { id: 'error', reason: 'stuck' } : { id: 'sending' };
  }
  if (status === 'sent') return { id: 'sent' };
  if (isRecoveryError(status, error)) return { id: 'error', reason: error };
  if (error === 'status_changed') return { id: 'bought' };
  return { id: 'omitted', reason: error };
}
