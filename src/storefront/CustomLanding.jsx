import { reportBuyerError } from '@/lib/sentry.js';
import { scriptActivity } from '../../shared/script-activity.js';
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { trackPageView, trackViewContent } from '@/lib/pixel.js';
import { CUSTOM_CHECKOUT_MESSAGE, LANDING_ERROR_MESSAGE, CUSTOM_SANDBOX, customDocument, customPriceValues } from '../../shared/custom-landing.js';
import { useStorePresence } from './useStorePresence.js';
import { useViewTracking } from './useViewTracking.js';
import { CHECKOUT_PATH } from './store-paths.js';
import { useVisitorPrices } from './visitor-prices.js';
import { COUNTRY_WAIT_MS } from './visitor-country.js';
import { useStoreDocument } from './useStoreDocument.js';

export function landingError(data, version) {
  if (data?.type !== LANDING_ERROR_MESSAGE || !['script', 'promise', 'webview-postmessage'].includes(data.kind)) return null;
  const { line, column } = data;
  if (![line, column].every(n => Number.isInteger(n) && n >= 0 && n <= 10000000)) return null;
  const activity = data.kind === 'script' && scriptActivity(data.activity);
  return { line, column, version, ...(activity && { activity }) };
}

// The pasted HTML runs in a sandboxed frame: its scripts work, but without Ateneo's origin they
// reach no session, cookie or checkout, and no CSS crosses in either direction. Its links to
// /checkout only ask this page, by message, to open the checkout.
// `money` writes its prices for a visitor who reads another currency; the panel passes none.
export function CustomFrame({ monitor = false, version, html, language, price, compareAtPrice, currency, money, title, onCheckout, className = '', style }) {
  const frame = useRef(null);
  const page = useMemo(() => customDocument({ html, language, monitor, values: customPriceValues({ price, compareAtPrice: compareAtPrice ?? undefined, currency, money }) }), [html, language, price, compareAtPrice, currency, money, monitor]);
  const budget = useRef(5);
  // postMessage is asynchronous. Register during the same commit that mounts
  // srcDoc, before the first queued message can reach the parent.
  useLayoutEffect(() => {
    const listen = event => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      if (event.data?.type === CUSTOM_CHECKOUT_MESSAGE) return onCheckout?.();
      if (!monitor || budget.current <= 0) return;
      const detail = landingError(event.data, version);
      if (!detail) return;
      budget.current--;
      const { name, message } = event.data;
      reportBuyerError('landing-' + event.data.kind, { name, message }, detail);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [onCheckout, monitor, version]);
  return <iframe ref={frame} title={title} srcDoc={page} sandbox={CUSTOM_SANDBOX} className={className} style={{ display: 'block', width: '100%', border: 0, ...style }} />;
}

// The prices the page is written with, decided once. Its HTML is filled before the frame loads,
// and new prices would load it again (the scroll, a video and its scripts start over): so it
// waits for the visitor's currency, up to three seconds, and without an answer keeps the store's.
function useFramePrices(view) {
  const { money, settled } = useVisitorPrices(view);
  const [late, setLate] = useState(false);
  const decided = useRef(null);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), COUNTRY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!decided.current && (settled || late)) decided.current = { money: settled ? money : undefined };
  return decided.current;
}

// Rendered at the store's root: it receives the view getHome sent.
// `waiting` is what the store shows while a page loads: it stays until the prices are decided.
export default function CustomPage({ view, waiting = null }) {
  const navigate = useNavigate();
  const prices = useFramePrices(view);
  useStorePresence(view.subdomain, 'landing');
  useViewTracking(view.subdomain, 'landing', view.store.id, 'custom');
  useStoreDocument({ title: view.productName || view.store.name });
  useEffect(() => {
    trackPageView(view.store.metaPixelIds, 'landing');
    if (prices) trackViewContent(view.store.metaPixelIds, 'landing');
  }, [view.store.metaPixelIds, prices]);
  if (!prices) return waiting;
  return <div style={{ position: 'fixed', inset: 0 }}>
    <CustomFrame monitor={Boolean(import.meta.env.VITE_SENTRY_DSN)} version={view.landingBriefId} key={view.landingBriefId} html={view.html} language={view.store.language} price={view.price} compareAtPrice={view.compareAtPrice} currency={view.store.currency} money={prices.money}
      title={view.productName || view.store.name} style={{ height: '100dvh' }}
      onCheckout={() => navigate(CHECKOUT_PATH, { state: { origin: 'custom', landingBriefId: view.landingBriefId } })} />
  </div>;
}
