import type { Doc } from './functions';

// No session or attempt identifiers leave the server in the panel history.
export function paymentActivity(tx: Doc<'transactions'> | null) {
  return {
    attempts: (tx?.paymentAttempts ?? []).map(({ at, kind }) => ({ at, kind })),
    failures: tx?.stripeFailures ?? [],
  };
}
