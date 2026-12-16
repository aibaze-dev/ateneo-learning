// Automatic recovery emails of "Checkouts fallidos", as the server (convex/recovery.ts) sends
// them and the panel (src/panel/sales/recovery-status.js) counts them.

const DAY_MS = 24 * 3_600_000;

// First, second and third email, counted from when Stripe reports the checkout as expired or
// rejected. Each one has its text in convex/lib/recovery_ai.ts and its title in the panel.
export const RECOVERY_DELAYS_MS = [40 * 60_000, DAY_MS, 7 * DAY_MS];

// The campaign of the link in those emails (shared/attribution.js fields): the purchase that comes
// from it is a recovered one.
export const RECOVERY_CAMPAIGN = { source: 'email', medium: 'recovery' };
export const isRecoveryCampaign = attribution => Object.entries(RECOVERY_CAMPAIGN).every(([field, value]) => attribution?.[field] === value);

// A person starts the emails at most once in this time, however many checkouts they leave: the
// emails bring people back to a checkout they may leave again, so it outlasts the last one.
export const RECOVERY_PAUSE_MS = RECOVERY_DELAYS_MS.at(-1) + 7 * DAY_MS;

// An email that had to go out and did not. Leaving it out on purpose (the person bought, the
// store is not active) is not an error.
export const isRecoveryError = (status, error) => status === 'failed' || (status === 'skipped' && ['not_configured', 'no_recipient'].includes(error));
