import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { trackPageView } from '@/lib/pixel.js';
import { clarityTags, startClarity } from '@/lib/clarity.js';
import { templateFor } from '@/templates/index.js';
import { plainText } from '../../shared/classic-design.js';
import { browserLanguage, storeLocale } from '../../shared/languages.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';
import ErrorBoundary from '@/components/ErrorBoundary.jsx';
import { PageSkeleton } from '@/components/Field.jsx';
import ExitIntentModal from './ExitIntentModal.jsx';
import LandingNotices from './LandingNotices.jsx';
import { useStorePresence } from './useStorePresence.js';
import { useViewTracking } from './useViewTracking.js';
import { useEarlyLanding } from './early-landing.js';
import { startCountryLookup } from './visitorCountry.js';
import { VisitorRatesProvider } from './visitorPrices.js';
import { attributionArgs, captureAttribution } from './attribution.js';
import { CHECKOUT_PATH, oldCustomRedirect } from './store-paths.js';

const quizModule = () => import('./Quiz.jsx');
const Quiz = lazy(quizModule);
// A visit that opens on the quiz fetches its code together with the app, not after the data.
if (typeof window !== 'undefined' && /\/quiz(\/|$)/.test(window.location.pathname)) quizModule();
// Checkout, downsell offer and thank-you page share one chunk, loaded when first needed.
const checkoutPages = () => import('./CheckoutPages.jsx');
const Checkout = lazy(() => checkoutPages().then(module => ({ default: module.Checkout })));
const DownsellOffer = lazy(() => checkoutPages().then(module => ({ default: module.DownsellOffer })));
const ThankYou = lazy(() => checkoutPages().then(module => ({ default: module.ThankYou })));
const SupportPage = lazy(() => import('./SupportPage.jsx'));
const customModule = () => import('./CustomLanding.jsx');
const CustomLanding = lazy(customModule);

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

function Landing({ view, subdomain }) {
  useStorePresence(view.subdomain, 'landing');
  useViewTracking(view.subdomain, 'landing', view.store.id);
  const navigate = useNavigate();
  useEffect(() => { document.title = plainText(view.content.hero.title) || view.offer.main.name; }, [view]);
  useEffect(() => { trackPageView(view.store.metaPixelIds); }, [view.store.metaPixelIds]);
  // The payment screens are fetched in the background, so the button opens them without a wait.
  useEffect(() => {
    const timer = setTimeout(checkoutPages, 2000);
    return () => clearTimeout(timer);
  }, []);
  const Template = templateFor(view.template);
  // The popup's button does what the landing's own button does, and the checkout takes the focus.
  return <>
    <Template view={view} onCta={selected => navigate(CHECKOUT_PATH, { state: { origin: 'classic', selected } })} />
    <ExitIntentModal view={view} step="landing" onCta={() => navigate(CHECKOUT_PATH, { state: { focusHeading: true, origin:'classic' } })} />
    <LandingNotices view={view} subdomain={subdomain} />
  </>;
}

// The store's root shows its one published landing, classic or custom, at the same address
// whichever it is: on the subdomain and under /l/<subdomain>.
function HomeLanding({ home, subdomain, loading }) {
  if (home.kind === 'custom') return <CustomLanding view={home.view} waiting={loading} />;
  return <Landing view={home.view} subdomain={subdomain} />;
}

function LandingRoutes({ subdomain, via }) {
  const live = useQuery(api.storefront.getHome, { subdomain });
  const early = useEarlyLanding(subdomain);
  // The request index.html started usually answers first; the live query then takes over.
  const landing = live === undefined ? early : live;
  // A custom landing fetches its code as soon as it is known to be the one to show.
  useEffect(() => { if (landing?.kind === 'custom') customModule(); }, [landing?.kind]);
  // Asked for up front so the checkout opens at once; the landing does not wait for it.
  const view = useQuery(api.storefront.getCheckout, { subdomain });
  const store = view?.store ?? landing?.view.store;
  const loading = <StorefrontStatus subdomain={subdomain} store={store} />;
  const unavailable = <StorefrontStatus subdomain={subdomain} store={store} unavailable />;
  const ready = element => view === undefined ? loading : element;
  // Without a published landing the store's address opens what it does have: the quiz or the
  // checkout. The campaign parameters travel along.
  const location = useLocation();
  const { search, hash } = location;
  const quizRoute = /\/quiz(?:\/|$)/.test(location.pathname);
  // A visitor elsewhere pays in their own currency: their country is asked for at once, so the
  // answer is there when a page shows a price.
  useEffect(() => { startCountryLookup(); }, []);
  useEffect(() => {
    if (!quizRoute && store) document.documentElement.lang = storeLocale(store.language);
  }, [quizRoute, store?.language, Boolean(store)]);
  const fallback = view?.home === 'quiz' || view?.home === 'checkout' ? <Navigate to={{ pathname: view.home, search, hash }} replace /> : unavailable;
  // Recordings of the funnel of a store that exists: landing, quiz, checkout and offer.
  const exists = Boolean(landing || view);
  useEffect(() => { if (exists) startClarity(clarityTags(subdomain, attributionArgs(subdomain).attribution)); }, [exists, subdomain]);
  return <Suspense fallback={loading}><Routes>
    <Route index element={landing === undefined ? loading : landing ? <HomeLanding home={landing} subdomain={subdomain} loading={loading} /> : ready(fallback)} />
    {/* The quiz starts on its own data; offer blocks appear once the store's view arrives. */}
    <Route path="quiz/*" element={<Suspense fallback={loading}><Quiz subdomain={subdomain} view={view}/></Suspense>} />
    {/* The custom landing's old address: links already shared keep working and land on the root. */}
    <Route path="custom" element={<Navigate to={oldCustomRedirect(location)} replace />} />
    <Route path="checkout" element={ready(view ? <Checkout view={view} via={via} /> : unavailable)} />
    <Route path="oferta" element={ready(view?.downsell ? <DownsellOffer view={view} via={via} /> : unavailable)} />
    <Route path="*" element={ready(unavailable)} />
  </Routes></Suspense>;
}

// `via` records whether the visit came through the subdomain or the /l/<subdomain> path,
// so the server sends the buyer back to the same address after paying.
export default function Storefront({ subdomain, via }) {
  // Read while rendering: the quiz and the checkout navigate to addresses without the
  // campaign parameters, and child effects run before this component's own.
  captureAttribution(subdomain);
  // A store that fails to load has no language to read: the visitor's browser picks one.
  // The day's exchange rates are asked once here: every page prices with the same ones.
  return <ErrorBoundary copy={storefrontCopy(browserLanguage())}><Suspense fallback={<StorefrontStatus subdomain={subdomain} />}><VisitorRatesProvider><Routes>
    <Route path="gracias" element={<ThankYou via={via} subdomain={subdomain} />} />
    <Route path="soporte" element={<SupportPage subdomain={subdomain} />} />
    <Route path="*" element={<LandingRoutes subdomain={subdomain} via={via} />} />
  </Routes></VisitorRatesProvider></Suspense></ErrorBoundary>;
}
