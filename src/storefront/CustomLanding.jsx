import { reportBuyerError } from '@/lib/sentry.js';
import { scriptActivity } from '../../shared/script-activity.js';
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { trackPageView, trackViewContent } from '@/lib/pixel.js';
import { CUSTOM_CHECKOUT_MESSAGE, CUSTOM_FRAME_STYLE, CUSTOM_PAGE_STYLE, CUSTOM_SANDBOX, LANDING_ERROR_LIMIT, LANDING_ERROR_MESSAGE, customFrameDocument } from '../../shared/custom-landing.js';
import { FRAME_MONITORED, claimBootFrame, frameInput, frameTitle } from './landing-boot.js';
import { decideMoney } from './visitor-money.js';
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

// What a landing's frame tells the page that holds it: a buy click opens the checkout, and an
// error of its scripts is reported (LANDING_ERROR_LIMIT at most). `frame` is a ref to the iframe; `said`, when
// the frame was on screen before this page, gives what it told in the meantime.
function useFrameMessages(frame, { monitor, version, onCheckout, said }) {
  const budget = useRef(LANDING_ERROR_LIMIT);
  const earlier = useRef([]);
  const hear = data => {
    if (data?.type === CUSTOM_CHECKOUT_MESSAGE) return onCheckout?.();
    if (!monitor || budget.current <= 0) return;
    const detail = landingError(data, version);
    if (!detail) return;
    budget.current--;
    const { name, message } = data;
    reportBuyerError('landing-' + data.kind, { name, message }, detail);
  };
  // postMessage is asynchronous. Register during the same commit that mounts
  // srcDoc, before the first queued message can reach the parent.
  useLayoutEffect(() => {
    const listen = event => { if (frame.current && event.source === frame.current.contentWindow) hear(event.data); };
    window.addEventListener('message', listen);
    // Taken in the same step that starts listening: nothing is heard twice, nothing is missed.
    if (said) earlier.current.push(...said());
    return () => window.removeEventListener('message', listen);
  }, [onCheckout, monitor, version]); // eslint-disable-line react-hooks/exhaustive-deps
  // Read once the whole page is in place: the router ignores a navigation asked for before.
  useEffect(() => { for (const data of earlier.current.splice(0)) hear(data); });
}

// The pasted HTML runs in a sandboxed frame: its scripts work, but without Ateneo's origin they
// reach no session, cookie or checkout, and no CSS crosses in either direction. Its links to
// /checkout only ask this page, by message, to open the checkout.
// `money` writes its prices for a visitor who reads another currency; the panel passes none.
export function CustomFrame({ monitor = false, version, html, language, price, compareAtPrice, currency, money, title, onCheckout, className = '', style }) {
  const frame = useRef(null);
  const page = useMemo(() => customFrameDocument({ html, language, price, compareAtPrice, currency, money, monitor }), [html, language, price, compareAtPrice, currency, money, monitor]);
  useFrameMessages(frame, { monitor, version, onCheckout });
  return <iframe ref={frame} title={title} srcDoc={page} sandbox={CUSTOM_SANDBOX} className={className} style={{ ...CUSTOM_FRAME_STYLE, ...style }} />;
}

// The frame landing-boot.js put on screen before the app loaded, now held by this page: nothing
// is rendered, so the landing is not loaded again. It leaves the screen with the page.
function BootFrame({ boot, monitor, version, onCheckout }) {
  const frame = useRef(boot.frame);
  useFrameMessages(frame, { monitor, version, onCheckout, said: boot.adopt });
  useEffect(() => boot.hold(), [boot]);
  return null;
}

// The prices the page is written with, decided once. Its HTML is filled before the frame loads,
// and new prices would load it again (the scroll, a video and its scripts start over): so it
// waits for the visitor's currency, up to three seconds, and without an answer keeps the store's.
// `already`: the prices of a frame that is on screen, which are not decided again.
function useFramePrices(view, already = null) {
  const { money, settled } = useVisitorPrices(view);
  const [late, setLate] = useState(false);
  const decided = useRef(already);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), COUNTRY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  decided.current ??= decideMoney({ settled, money, late });
  return decided.current;
}

// Rendered at the store's root: it receives the view getHome sent.
// `waiting` is what the store shows while a page loads: it stays until the prices are decided.
export default function CustomPage({ view, waiting = null }) {
  const navigate = useNavigate();
  // landing-boot.js may have the landing on screen already: this page takes that frame over.
  const [claimed] = useState(() => claimBootFrame(view));
  const boot = claimed?.shows(view) ? claimed : null;
  const prices = useFramePrices(view, claimed?.prices);
  useStorePresence(view.subdomain, 'landing');
  useViewTracking(view.subdomain, 'landing', view.store.id, 'custom');
  useStoreDocument({ title: frameTitle(view) });
  useEffect(() => {
    trackPageView(view.store.metaPixelIds, 'landing');
    if (prices) trackViewContent(view.store.metaPixelIds, 'landing');
  }, [view.store.metaPixelIds, prices]);
  if (!prices) return waiting;
  const page = { monitor: FRAME_MONITORED, version: view.landingBriefId,
    onCheckout: () => navigate(CHECKOUT_PATH, { state: { origin: 'custom', landingBriefId: view.landingBriefId } }) };
  if (boot) return <BootFrame boot={boot} {...page} />;
  return <div style={CUSTOM_PAGE_STYLE.holder}>
    <CustomFrame key={view.landingBriefId} {...page} {...frameInput(view)} money={prices.money} title={frameTitle(view)} style={CUSTOM_PAGE_STYLE.frame} />
  </div>;
}
