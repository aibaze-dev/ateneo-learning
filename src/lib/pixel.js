import { metaCookie, pixelAmount } from '../../shared/pixels.js';

// The bootstrap queue is not proof the SDK loaded. Wait for the real dispatcher
// before sending anything, sharing one script across all pixels on the page.
let loading;
const loaded = new Set();
function loadSdk() {
  if (loading) return loading;
  const fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments); };
  fbq.push = fbq; fbq.loaded = true; fbq.version = '2.0'; fbq.queue = [];
  window.fbq = fbq; window._fbq = fbq;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => finish(false), 10_000);
    function finish(ok) {
      clearTimeout(timeout);
      script.onload = script.onerror = null;
      if (ok) return resolve();
      script.remove?.();
      reject(new Error('Meta Pixel unavailable'));
    }
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    script.onload = () => finish(Boolean(fbq.callMethod || (window.fbq && window.fbq !== fbq)));
    script.onerror = () => finish(false);
    try { document.head.appendChild(script); } catch { finish(false); }
  }).catch(error => {
    if (window.fbq === fbq) delete window.fbq;
    if (window._fbq === fbq) delete window._fbq;
    throw error;
  }).finally(() => { loading = undefined; });
  return loading;
}

// Retry a failed load/init/dispatch once with the same ID. A successful call means
// the SDK accepted the event locally, not that Meta acknowledged its network request.
async function dispatch(pixelId, event, params, eventID, accepted) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (loading || !window.fbq) await loadSdk();
      if (!loaded.has(pixelId)) {
        window.fbq('init', pixelId);
        loaded.add(pixelId);
      }
      window.fbq('trackSingle', pixelId, event, params || {}, { eventID });
      accepted();
      return true;
    } catch {
      if (!attempt) await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  return false;
}

// Keep each pixel independent. React can ask twice while the first call is still loading.
const pending = new Map();
function trackPixel(pixelId, event, params, eventID, accepted) {
  const key = eventID + ':' + pixelId;
  if (!pending.has(key)) {
    pending.set(key, dispatch(pixelId, event, params, eventID, accepted).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

// A page load can include both the landing and the quiz, and retries of the same checkout.
// Keep Stripe session IDs local and give each event one UUID, even for pixels added later.
const pageEvents = new Map();
function trackInPage(key, pixelIds, event, params) {
  if (!pixelIds?.length || !globalThis.crypto?.randomUUID) return;
  const eventKey = event + ':' + key;
  if (!pageEvents.has(eventKey)) pageEvents.set(eventKey, { id: crypto.randomUUID(), sent: new Set() });
  const { id, sent } = pageEvents.get(eventKey);
  for (const pixelId of pixelIds) {
    if (!sent.has(pixelId)) trackPixel(pixelId, event, params, id, () => sent.add(pixelId));
  }
}

// Logical screens in the SPA. Never include the query string in a tracking parameter.
export function trackPageView(pixelIds, screen = 'entry') {
  trackInPage(screen, pixelIds, 'PageView');
}

export function trackViewContent(pixelIds, screen) {
  trackInPage(screen, pixelIds, 'ViewContent');
}

// Changing extras, retrying Stripe or accepting a discount continues the same checkout.
// An accepted post-purchase offer has a separate checkout.
export function trackInitiateCheckout(pixelIds, flow, params) {
  if (flow) trackInPage(flow, pixelIds, 'InitiateCheckout', params);
}

export function trackPaymentInfo(pixelIds, flow, total, currency, isPostPurchase, change) {
  if (flow && change.complete && !change.empty) {
    trackInPage(flow, pixelIds, 'AddPaymentInfo', pixelAmount(total, currency, isPostPurchase));
  }
}

// Only existing Meta identifiers, and only for markets with server tracking enabled.
export function metaArgs(view) {
  return view.metaCapi ? { meta: readMetaCookies() } : {};
}

function readMetaCookies() {
  const meta = {};
  try {
    for (const pair of document.cookie.split(';')) {
      const match = pair.trim().match(/^_(fbp|fbc)=(.+)$/);
      if (match && metaCookie(match[2])) meta[match[1]] = match[2];
    }
  } catch { /* cookies disabled */ }
  return meta;
}

// The SDK may set its cookies after Stripe opens. Check briefly and again on submit,
// without ever making payment depend on a successful tracking request.
export function watchMetaCookies(sessionId, update) {
  let last;
  async function refresh() {
    const meta = readMetaCookies();
    if (!meta.fbp && !meta.fbc) return;
    if (last && last.fbp === meta.fbp && last.fbc === meta.fbc) return;
    last = meta;
    try { await update({ sessionId, meta }); }
    catch { if (last === meta) last = undefined; }
  }
  refresh();
  const timers = [500, 2000, 5000].map(delay => setTimeout(refresh, delay));
  return { refresh, stop: () => timers.forEach(timer => clearTimeout(timer)) };
}

// The browser's storages that work, for the marks of the events already sent.
function marks() {
  const stores = [];
  try { if (localStorage) stores.push(localStorage); } catch { /* blocked or missing */ }
  try { if (sessionStorage) stores.push(sessionStorage); } catch { /* blocked or missing */ }
  return stores;
}
export const pixelTracked = key => recorded.has(key) || marks().some(store => { try { return Boolean(store.getItem(key)); } catch { return false; } });

const recorded = new Set();
function mark(key) {
  recorded.add(key);
  for (const store of marks()) {
    try { store.setItem(key, '1'); } catch { /* the page still remembers */ }
  }
}

// Persist partial successes so a failed pixel can retry without repeating the others.
export async function trackPixelOnce(key, pixelIds, event, params) {
  if (!pixelIds?.length) return [];
  const sent = new Set();
  await Promise.all(pixelIds.map(async pixelId => {
    const marker = key + ':' + pixelId;
    if (pixelTracked(marker)) sent.add(pixelId);
    else {
      const ok = await trackPixel(pixelId, event, params, key, () => {
        mark(marker);
        sent.add(pixelId);
        if (sent.size === pixelIds.length) mark(key);
      });
      if (ok) sent.add(pixelId);
    }
  }));
  return pixelIds.filter(id => sent.has(id));
}

const reporting = new Set();
export async function reportPurchase(sessionId, delivery, claim, finish) {
  const key = delivery.purchaseEventId;
  if (!key || !delivery.purchasePixelIds?.length || reporting.has(key)) return;
  reporting.add(key);
  try {
    const reservationId = crypto.randomUUID();
    const ids = await claim({ sessionId, reservationId });
    if (!Array.isArray(ids) || !ids.length) return;
    // After a lost acknowledgement the local markers let a new reservation
    // confirm prior successes without asking the SDK to send them again.
    const sent = await trackPixelOnce(key, ids, 'Purchase', pixelAmount(delivery.total, delivery.currency, delivery.isPostPurchase));
    await finish({ sessionId, reservationId, sent });
  } catch { /* A disconnected browser can try again after the reservation expires. */ }
  finally { reporting.delete(key); }
}
