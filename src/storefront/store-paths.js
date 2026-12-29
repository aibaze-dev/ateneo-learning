import { FROM_EMAIL, openedFromEmail, POST_PURCHASE_PATH } from '../../shared/post-purchase.js';
// Paths inside a store, relative to the route that uses them. A store answers at `/` on its
// subdomain and at `/l/<subdomain>` on the main site: relative paths work the same under both.
// The store's root shows its published custom landing.

// From the store's root (the index route, where the custom landing renders).
export const CHECKOUT_PATH = 'checkout';
// From a page one level below the root: /checkout, /oferta and the old /custom.
export const STORE_ROOT = '..';

// The old address of the custom landing. Links in ads still lead there: they land on the
// root with their campaign parameters and fragment, and the history keeps no /custom entry.
export const oldCustomRedirect = ({ search = '', hash = '' } = {}) => ({ pathname: STORE_ROOT, search, hash });

// The old address of the buyer's page: payments under way and saved links still return to it.
export const oldThanksRedirect = ({ search = '', hash = '' } = {}) => ({ pathname: `${STORE_ROOT}/${POST_PURCHASE_PATH}`, search, hash });

// The buyer's page of one purchase, from the store's address: what the panel copies for an order
// and opens with `preview` as a test purchase. Read back by purchaseReturn.
export const purchasePagePath = sessionId => `${POST_PURCHASE_PATH}?${new URLSearchParams({ session_id: sessionId })}`;

// Stripe and email links arrive with a delivery key. Keep it in this history entry on
// reload, outside the address that the pixel sees. The email flag still opens its offer.
export function purchaseReturn(params) {
  const sessionId = params.get('session_id');
  if (!sessionId || sessionId === 'preview') return null;
  const search = openedFromEmail(params) ? new URLSearchParams(FROM_EMAIL).toString() : '';
  return { search, state: { purchaseSession: sessionId } };
}

// Where «back» leads from the checkout or /oferta: the quiz result for a quiz buyer, otherwise
// what the store's address shows. A store that only has its checkout has nowhere to go back to.
export const backPath = (view, origin) => origin === 'quiz' ? '../quiz/resultado'
  : view.home === 'checkout' ? null
  : view.home === 'quiz' ? '../quiz'
  : STORE_ROOT;
