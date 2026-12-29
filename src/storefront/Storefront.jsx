import { buyerStep, reportBuyerError } from '@/lib/sentry.js';
import { lazyScreen } from '@/lib/stale-build.js';
import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { browserLanguage, storeLocale } from '../../shared/languages.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';
import ErrorBoundary from '@/components/ErrorBoundary.jsx';
import { PageSkeleton } from '@/components/Field.jsx';
import { emailRedirect, useEmailReturn } from './useEmailReturn.js';
import { useEarlyLanding } from './early-landing.js';
import { releaseBootFrame } from './landing-boot.js';
import { startCountryLookup } from './visitor-country.js';
import { VisitorRatesProvider } from './visitor-prices.js';
import { captureAttribution } from './attribution.js';
import { useClarity } from './useClarity.js';
import { oldCustomRedirect, oldThanksRedirect } from './store-paths.js';
import { POST_PURCHASE_PATH, UNSUBSCRIBE_PATH } from '../../shared/post-purchase.js';
import { useStoreDocument, useStoreTranslation } from './useStoreDocument.js';
// What an ad's link opens: it ships with the app, so it shows without another download.
import CustomLanding from './CustomLanding.jsx';

const quizModule = () => import('./Quiz.jsx');
const Quiz = lazyScreen(quizModule);
// A visit that opens on the quiz fetches its code together with the app, not after the data.
if (typeof window !== 'undefined' && /\/quiz(\/|$)/.test(window.location.pathname)) quizModule().catch(() => {});
// Checkout, downsell offer and thank-you page share one chunk, loaded when first needed.
const checkoutPages = () => import('./CheckoutPages.jsx');
const Checkout = lazyScreen(() => checkoutPages().then(module => ({ default: module.Checkout })));
const DownsellOffer = lazyScreen(() => checkoutPages().then(module => ({ default: module.DownsellOffer })));
const ThankYou = lazyScreen(() => checkoutPages().then(module => ({ default: module.ThankYou })));
const SupportPage = lazyScreen(() => import('./SupportPage.jsx'));
const UnsubscribePage = lazyScreen(() => import('./UnsubscribePage.jsx'));

function StorefrontStatus({ subdomain, store, unavailable = false }) {
  const publicLanguage = useQuery(api.storefront.getLanguage, store ? 'skip' : { subdomain });
  // Wait for the store language before announcing text. A missing store uses the browser language.
  const resolvingLanguage = !store && publicLanguage === undefined;
  const language = store ? store.language ?? 'en' : publicLanguage ?? browserLanguage();
  const copy = storefrontCopy(language);
  return <main lang={storeLocale(language)} className="mx-auto max-w-2xl space-y-6 px-5 py-10 sm:px-6">
    {unavailable && !resolvingLanguage ? <>
      <h1 className="text-3xl font-semibold tracking-tight">{copy.unavailableTitle}</h1>
      <p className="leading-7 text-muted-foreground">{copy.unavailableOffer}</p>
    </> : <PageSkeleton label={resolvingLanguage ? null : copy.loading} />}
  </main>;
}

function LandingRoutes({ subdomain, via }) {
  // The custom landing the store's address shows, when one is published (null: none is).
  const live = useQuery(api.storefront.getHome, { subdomain });
  const early = useEarlyLanding(subdomain);
  // The request index.html started usually answers first; the live query then takes over.
  const landing = live === undefined ? early : live;
  // landing-boot.js may have put the landing on screen before the app loaded. Its frame stays
  // only for the page that takes it over (CustomLanding.jsx): once the address is known to show
  // anything else, a frame nobody claimed is removed.
  const { '*': rest = '' } = useParams();
  const atRoot = !rest.replace(/\/+$/, '');
  useEffect(() => { if (!atRoot || live === null) releaseBootFrame(); }, [atRoot, live]);
  // Asked for up front so the checkout opens at once; the landing does not wait for it.
  const view = useQuery(api.storefront.getCheckout, { subdomain });
  const store = view?.store ?? landing?.store;
  const loading = <StorefrontStatus subdomain={subdomain} store={store} />;
  const unavailable = <StorefrontStatus subdomain={subdomain} store={store} unavailable />;
  const ready = element => view === undefined ? loading : element;
  // Without a published custom landing the store's address opens what it does have: the quiz
  // or the checkout. The campaign parameters travel along.
  const location = useLocation();
  const { search, hash } = location;
  const quizRoute = /\/quiz(?:\/|$)/.test(location.pathname);
  // A visitor elsewhere pays in their own currency: their country is asked for at once, so the
  // answer is there when a page shows a price.
  useEffect(() => { startCountryLookup(); }, []);
  // The quiz names its own language (it may differ from the store's while it is edited).
  useStoreDocument({ language: quizRoute ? undefined : store?.language });
  const fallback = view?.home === 'quiz' || view?.home === 'checkout' ? <Navigate to={{ pathname: view.home, search, hash }} replace /> : unavailable;
  // Recordings of the funnel of a store that exists: landing, quiz, checkout and offer.
  useClarity(subdomain, Boolean(landing || view));
  const cartReturn = useEmailReturn(subdomain, 'cart');
  if (cartReturn) {
    if (cartReturn.view === undefined || view === undefined) return loading;
    if (!cartReturn.view || !view) return unavailable;
    // A promotion may have ended since the email was sent. A restored checkout
    // may also explicitly accept today's exit offer.
    const offer = cartReturn.view.destination === 'offer' || (location.state.acceptOffer && view.downsell);
    const path = offer ? 'oferta' : 'checkout';
    const pathname = location.pathname.replace(/(checkout|oferta)\/?$/, path);
    if (pathname !== location.pathname) return <Navigate to={{ pathname }} state={location.state} replace />;
  }
  return <Suspense fallback={loading}><Routes>
    <Route index element={landing === undefined ? loading : landing ? <CustomLanding view={landing} waiting={loading} /> : ready(fallback)} />
    {/* The quiz starts on its own data; offer blocks appear once the store's view arrives. */}
    <Route path="quiz/*" element={<Suspense fallback={loading}><Quiz subdomain={subdomain} view={view}/></Suspense>} />
    {/* The custom landing's old address: links already shared keep working and land on the root. */}
    <Route path="custom" element={<Navigate to={oldCustomRedirect(location)} replace />} />
    <Route path="checkout" element={ready(view ? <Checkout key={cartReturn?.token} view={view} via={via} cartReturn={cartReturn} /> : unavailable)} />
    <Route path="oferta" element={ready(view?.downsell ? <DownsellOffer key={cartReturn?.token} view={view} via={via} cartReturn={cartReturn} /> : unavailable)} />
    <Route path="*" element={ready(unavailable)} />
  </Routes></Suspense>;
}

// `via` records whether the visit came through the subdomain or the /l/<subdomain> path,
// so the server sends the buyer back to the same address after paying.
export default function Storefront({ subdomain, via }) {
  useStoreTranslation();
  const location = useLocation();
  useEffect(() => { buyerStep(); }, [location.pathname]);
  const redirect = emailRedirect(location);
  if (redirect) return <Navigate {...redirect} replace />;
  // Read while rendering: the quiz and the checkout navigate to addresses without the
  // campaign parameters, and child effects run before this component's own.
  captureAttribution(subdomain);
  // A store that fails to load has no language to read: the visitor's browser picks one.
  // The day's exchange rates are asked once here: every page prices with the same ones.
  return <ErrorBoundary onError={(error, info) => { releaseBootFrame(); reportBuyerError('render', error, info); }} copy={storefrontCopy(browserLanguage())}><Suspense fallback={<StorefrontStatus subdomain={subdomain} />}><VisitorRatesProvider><Routes>
    <Route path={POST_PURCHASE_PATH} element={<ThankYou via={via} subdomain={subdomain} />} />
    <Route path="gracias" element={<Navigate to={oldThanksRedirect(location)} replace />} />
    <Route path={UNSUBSCRIBE_PATH} element={<UnsubscribePage />} />
    <Route path="soporte" element={<SupportPage subdomain={subdomain} />} />
    <Route path="*" element={<LandingRoutes subdomain={subdomain} via={via} />} />
  </Routes></VisitorRatesProvider></Suspense></ErrorBoundary>;
}
