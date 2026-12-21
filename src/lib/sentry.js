import { webviewPostMessage } from '../../shared/platform.js';
import { detectPlatform } from '../storefront/device-type.js';
import { runLast } from './clarity.js';
import { resolveSubdomain } from './site.js';
import { POST_PURCHASE_PATH } from '../../shared/post-purchase.js';

// No global SDK integrations. The buyer routes are the only sources of events,
// even after SPA navigation. A URL, including an email return, never leaves here.
export function buyerRoute(location, subdomain) {
  if (new URLSearchParams(location.search).get('session_id') === 'preview') return null;
  const parts = location.pathname.split('/').filter(Boolean);
  if (!subdomain && parts.shift() !== 'l') return null;
  const market = subdomain || parts.shift();
  if (!market || !/^[a-z0-9-]{1,63}$/i.test(market)) return null;
  const path = parts.shift() || 'landing';
  if (parts.length && !(path === 'quiz' && parts.length === 1 && parts[0] === 'resultado')) return null;
  if (!['landing', 'custom', 'quiz', 'checkout', 'oferta', POST_PURCHASE_PATH, 'gracias'].includes(path)) return null;
  return { market: market.toLowerCase(), stage: path === 'gracias' ? POST_PURCHASE_PATH : path };
}

function currentRoute() {
  return buyerRoute(window.location, resolveSubdomain());
}

// Retain positions in our JavaScript only. Error messages, function names,
// filenames from other origins, full stacks and arbitrary rejection values can
// all contain customer data. Sanitize before queueing, including on slow loads.
export function appFrames(stack, origin) {
  const frames = [];
  // Safari can start its stack with the first frame, without a message line.
  for (const line of stack.slice(0, 16000).split('\n', 31)) {
    const match = line.match(/(https?:\/\/[^\s()]+):(\d+):(\d+)\)?$/);
    if (!match) continue;
    let url;
    try { url = new URL(match[1]); } catch { continue; }
    if (url.origin !== origin || !/^\/(?:assets\/[\w.-]+|(?:src|shared)\/[\w./-]+)\.jsx?$/.test(url.pathname)) continue;
    frames.push({ filename: origin + url.pathname, lineno: Number(match[2]), colno: Number(match[3]), in_app: true });
  }
  return frames.reverse();
}

const dsn = import.meta.env.VITE_SENTRY_DSN;
let report;
export function reportBuyerError(code, error, detail, browserEvent) {
  try { report?.(code, error, detail, browserEvent); } catch { /* Diagnostics must never affect a purchase. */ }
}

export function startBuyerMonitoring() {
  if (!dsn || report || !currentRoute()) return;
  let send, loading = false;
  const queue = [];
  const recent = new Map();
  report = (code, error, detail, browserEvent) => {
    const route = currentRoute();
    if (!route) { queue.length = 0; return; }
    const stack = typeof error?.stack === 'string' ? error.stack : '';
    const globalError = code === 'javascript' || code === 'rejection';
    const injected = globalError && (/iabjs:\/\//i.test(stack) || /^iabjs:\/\//i.test(browserEvent?.filename));
    // An ErrorEvent may carry only a formatted message. A caught checkout
    // failure keeps its own priority and cause, even with this same signal.
    const message = typeof error === 'string' ? error : error?.message;
    const bridge = code === 'landing-webview-postmessage' ||
      (typeof message === 'string' && webviewPostMessage.test(message)) ||
      (typeof browserEvent?.message === 'string' && webviewPostMessage.test(browserEvent.message));
    if (globalError && bridge) code = 'webview-postmessage';
    const frames = detail ? [] : appFrames(stack, location.origin);
    const source = detail ? 'custom' : injected ? 'in-app' : 'storefront';
    const priority = globalError || detail ? 'diagnostic' : 'blocking';
    const kind = ['TypeError', 'SyntaxError', 'RangeError', 'ReferenceError'].includes(error?.name) ? error.name : 'Error';
    const top = frames.at(-1);
    const position = detail ? [detail.line, detail.column] : [top?.filename, top?.lineno, top?.colno];
    // The same WebView exception can surface as both an error and a
    // rejection at different positions. Keep one warning per stage and source.
    const bridgeWarning = bridge && priority === 'diagnostic';
    const group = [route.market, route.stage, source, code, ...(bridgeWarning ? [] : [kind, ...position])].join('|');
    const now = Date.now();
    for (const [key, time] of recent) if (now - time > 5000) recent.delete(key);
    if (recent.has(group) || recent.size >= 20) return;
    recent.set(group, now);
    const event = {
      level: priority === 'blocking' ? 'error' : 'warning',
      tags: { ...route, ...detectPlatform(), source, priority, cause: code, ...(bridge && { signal: 'webview-postmessage' }), visibility: document.visibilityState },
      exception: { values: [{ type: kind, value: 'Ateneo · ' + code, ...(frames.length && { stacktrace: { frames } }) }] },
      fingerprint: bridgeWarning ? [route.stage, source, code] : [route.stage, source, code, kind, ...(detail ? [route.market, ...position.map(String)] : ['{{ default }}'])],
      ...(detail && { extra: { line: detail.line, column: detail.column, version: detail.version } }),
    };
    if (send) send(event);
    else if (queue.length < 10) {
      queue.push(event);
      load();
    }
  };
  const onError = event => reportBuyerError('javascript', event.error, undefined, event);
  const onRejection = event => reportBuyerError('rejection', event.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  // Catch failures immediately. On a healthy visit, give the landing and the
  // checkout chunks priority over downloading the optional SDK.
  function load() {
    if (loading || !currentRoute()) return;
    loading = true;
    import('./sentry-client.js').then(({ createSender }) => {
      send = createSender(dsn, currentRoute);
      for (const event of queue.splice(0)) send(event);
    }).catch(() => {
      queue.length = 0;
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      report = undefined;
    });
  }
  runLast(load);
}
