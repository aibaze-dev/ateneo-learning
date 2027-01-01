import { lazyScreen } from '@/lib/stale-build.js';
import { Suspense } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { PageSkeleton } from '@/components/Field.jsx';
import { APP_CHECKOUT_PATH } from '../../shared/app-checkout.js';
import { useStoreTranslation } from './useStoreDocument.js';

// The payment page of a purchase made from an offer's app, and the page Stripe returns to
// (AppCheckout.jsx). Both are on the main site, outside every store.
const AppCheckout = lazyScreen(() => import('./AppCheckout.jsx'));

// What a buyer arrives with: the pass of their purchase, in the fragment of the payment page, or
// the session Stripe came back from, in the query of the return page. It is kept in this history
// entry, so a reload still has it, and never stays in the address.
export function appArrival({ search, hash }, returning = false) {
  const value = returning ? new URLSearchParams(search).get('session_id') : hash.slice(1);
  return value ? { [returning ? 'appSession' : 'appPass']: value } : null;
}

// A page that takes a payment is never shown inside a frame of another site.
const framed = () => window.top !== window.self;

// Taking the pass out of the address is the first thing the route does: it comes before the
// page's code and its texts are downloaded, and nothing else is mounted until it is done.
export default function AppCheckoutRoute({ returning = false }) {
  useStoreTranslation(APP_CHECKOUT_PATH);
  const location = useLocation();
  if (framed()) return null;
  const arrival = appArrival(location, returning);
  if (arrival) return <Navigate replace to={{ pathname: location.pathname }} state={arrival} />;
  return <Suspense fallback={<main className="mx-auto max-w-2xl px-5 py-10 sm:px-6"><PageSkeleton label={null} /></main>}>
    <AppCheckout returning={returning} pass={location.state?.appPass} sessionId={location.state?.appSession} />
  </Suspense>;
}
