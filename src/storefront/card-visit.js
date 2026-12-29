import { POST_PURCHASE_PATH } from '../../shared/post-purchase.js';

// Deliberately absent from storage and history. A reload, a copied receipt,
// a duplicated tab or a full-page bank redirect gets the regular form.
let current;
export function cardReturn(navigate, sessionId, visit) {
  current = { sessionId, visit };
  navigate('../' + POST_PURCHASE_PATH, { replace: true, state: { purchaseSession: sessionId } });
}

export function cardVisitFor(sessionId) {
  return current?.sessionId === sessionId ? current?.visit : undefined;
}

export function forgetCardVisit() { current = undefined; }
if (typeof window !== 'undefined') window.addEventListener('pagehide', forgetCardVisit);
