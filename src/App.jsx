import { lazyScreen } from '@/lib/stale-build.js';
import { Suspense, useLayoutEffect } from 'react';
import { BrowserRouter, Link, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { loadPanelLanguages } from './lib/lazy-locale.js';
import Storefront from './storefront/Storefront.jsx';
import AppCheckoutRoute from './storefront/AppCheckoutRoute.jsx';
import { APP_CHECKOUT_PATH, APP_RETURN_PATH } from '../shared/app-checkout.js';
import { resolveSubdomain } from './lib/site.js';
import { Button } from './components/ui/button';
import { InternalThemeProvider } from './components/InternalTheme.jsx';
import { PageSkeleton } from './components/Field.jsx';

// Public landings ship in the first download; the panel and the access page are fetched only
// when their route is opened.
const AccessPage = lazyScreen(() => import('./components/AccessPage.jsx'));
const Panel = lazyScreen(async () => {
  // Panel actions can read any language outside render (translation, previews).
  const [panel] = await Promise.all([import('./panel/Panel.jsx'), loadPanelLanguages()]);
  return panel;
});
const routeFallback = <main className="mx-auto max-w-2xl px-5 py-10 sm:px-6"><PageSkeleton /></main>;

function PathStorefront() {
  const { subdomain } = useParams();
  return <Storefront subdomain={subdomain.toLowerCase()} via="path" />;
}

function NotFound() {
  return <main className="mx-auto flex min-h-svh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
    <h1 className="text-3xl font-semibold tracking-tight">No encontramos esta página</h1>
    <p className="text-sm leading-6 text-muted-foreground">Revisá la dirección o volvé al inicio.</p>
    <Button asChild variant="outline"><Link to="/">Ir al inicio</Link></Button>
  </main>;
}

// The panel and the access page are written in Spanish. A page of a store names its own
// language once the store answers (storefront/useStoreDocument.js), and so does the page where
// a buyer pays what an offer's app sells them, once it knows the market of that purchase.
const buyerPage = new RegExp(`^/(?:l/[^/]+|${APP_CHECKOUT_PATH})(?=/|$)`);
function DocumentLanguage({ subdomain }) {
  const { pathname } = useLocation();
  const storefront = Boolean(subdomain) || buyerPage.test(pathname);
  useLayoutEffect(() => { if (!storefront) document.documentElement.lang = 'es'; }, [storefront]);
  return null;
}

export default function App() {
  // On a landing subdomain the whole site is that landing; the panel lives on the base domain.
  const subdomain = resolveSubdomain();
  return <InternalThemeProvider><BrowserRouter>
    <DocumentLanguage subdomain={subdomain} />
    {subdomain
      ? <Suspense fallback={<PageSkeleton label={null} />}><Routes><Route path="/*" element={<Storefront subdomain={subdomain} via="subdomain" />} /></Routes></Suspense>
      : <Suspense fallback={routeFallback}><Routes>
        <Route path="/" element={<AccessPage />} />
        <Route path="/panel/*" element={<Panel />} />
        <Route path="/l/:subdomain/*" element={<PathStorefront />} />
        {/* On the main site and outside every store: no visit, no recording and no pixel. */}
        <Route path={`/${APP_CHECKOUT_PATH}`} element={<AppCheckoutRoute />} />
        <Route path={`/${APP_RETURN_PATH}`} element={<AppCheckoutRoute returning />} />
        <Route path="*" element={<NotFound />} />
      </Routes></Suspense>}
  </BrowserRouter></InternalThemeProvider>;
}
