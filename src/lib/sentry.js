import { appFrames, exceptionDetails } from './error-details.js';
import { webviewPostMessage } from '../../shared/platform.js';
import { observeScripts, scriptActivity, scriptHosts } from '../../shared/script-activity.js';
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

function documentTags() {
  return {
    language: document.documentElement.lang,
    translation_marker: String(document.documentElement.matches('.translated-ltr, .translated-rtl')),
  };
}

// Stripe can return a buyer-facing error or reject with an arbitrary value.
// Only known technical categories can enter tags, titles and fingerprints.
const stripeTypes = new Set(['api_error', 'api_connection_error', 'authentication_error',
  'invalid_request_error', 'idempotency_error', 'rate_limit_error']);
const paymentMethods = new Set([
  'card', 'link', 'klarna', 'affirm', 'afterpay_clearpay', 'paypal', 'apple_pay', 'google_pay',
  'ideal', 'bancontact', 'sepa_debit', 'us_bank_account', 'cashapp', 'pix', 'boleto', 'oxxo',
]);
const stripeCodes = new Set([
  'amount_too_large', 'amount_too_small', 'api_key_expired', 'authentication_failure',
  'checkout_session_expired', 'idempotency_key_in_use', 'livemode_mismatch', 'lock_timeout',
  'parameter_invalid_empty', 'parameter_invalid_integer', 'parameter_missing', 'parameter_unknown',
  'parameters_exclusive', 'payment_intent_action_required', 'payment_intent_authentication_failure',
  'payment_intent_incompatible_payment_method', 'payment_intent_invalid_parameter',
  'payment_intent_payment_attempt_expired', 'payment_intent_rate_limit_exceeded', 'payment_intent_unexpected_state',
  'payment_method_configuration_failures', 'payment_method_currency_mismatch', 'payment_method_invalid_parameter',
  'payment_method_not_available', 'payment_method_provider_timeout', 'payment_method_unexpected_state',
  'payment_method_unsupported_type', 'processing_error', 'rate_limit', 'request_blocked', 'resource_missing',
  'testmode_charges_only', 'three_d_secure_authentication_upstream_error', 'paymentFailed',
]);

// Checkout can return only a localized message and code: null. Match whole
// field validations, never a generic word like "card" or "incomplete".
const cardValidationCodes = new Set([
  'validation_error', 'incomplete_number', 'incomplete_expiry', 'incomplete_cvc', 'incomplete_zip',
  'invalid_number', 'invalid_expiry_month', 'invalid_expiry_year', 'invalid_cvc', 'invalid_zip',
  'incorrect_number', 'incorrect_cvc', 'expired_card',
]);
const cardValidationMessages = [
  /^(?:el (?:número|código de seguridad)|la fecha de (?:caducidad|vencimiento|expiración)) de (?:tu|su|la) tarjeta (?:está incomplet|es incorrect|es inválid|no es válid)[oa]\.?$/i,
  /^el código de seguridad está incompleto\.?$/i,
  /^votre (?:numéro de carte|code de sécurité|date d'expiration) est (?:incomplet|incomplète|incorrecte?|invalide)\.?$/i,
  /^(?:le code de sécurité|la date d'expiration) de votre carte est (?:incomplet|incomplète|incorrecte?|invalide)\.?$/i,
  /^your card(?: number|'s (?:expiration date|expiry date|security code)) is (?:incomplete|incorrect|invalid|not valid)\.?$/i,
  /^your card's expiration year is in the past\.?$/i,
  /^(?:o (?:número|código de segurança)|a data de validade) do (?:seu )?cartão (?:está|é) (?:incomplet|incorret|inválid)[oa]\.?$/i,
];
const connectionMessages = [
  /problemas de conexión con nuestro proveedor de servicios de pago/i,
  /trouble connecting to (?:our )?payments? (?:provider|processor)/i,
  /problèmes de connexion (?:avec|à) notre (?:prestataire|fournisseur) de services de paiement/i,
  /problemas de conexão com nosso provedor de (?:serviços de )?pagamento/i,
];

function confirmationTags(error, context = {}) {
  const { step, livemode, returned } = context;
  const { type, code } = error ?? {};
  // Checkout's paymentFailed can arrive without a bank decline. Keep those
  // failures, including a missing payload, so they can be investigated.
  if (code === 'paymentFailed') {
    const decline = error.paymentFailed?.declineCode;
    if (typeof decline === 'string' && decline.trim()) return null;
  } else if (type === 'card_error' || type === 'validation_error' || code === 'card_declined') return null;
  const message = typeof error?.message === 'string' ? error.message.trim().replaceAll('’', "'") : '';
  if (returned && step === 'confirm' && !type) {
    if (cardValidationCodes.has(code)) return null;
    if (code == null && cardValidationMessages.some(pattern => pattern.test(message))) return null;
  }
  const fetchFailed = error?.name === 'TypeError' &&
    ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'].includes(message);
  const connection = type === 'api_connection_error' || connectionMessages.some(pattern => pattern.test(message));
  const signal = fetchFailed ? 'fetch-failed' : connection ? 'stripe-connection' : undefined;
  return {
    stripe_step: ['refresh_meta', 'prepare', 'update_name', 'confirm'].includes(step) ? step : 'unknown',
    stripe_mode: livemode === true ? 'live' : livemode === false ? 'test' : 'unknown',
    stripe_failure: returned ? 'returned' : 'thrown',
    stripe_type: stripeTypes.has(type) ? type : 'unknown',
    stripe_code: stripeCodes.has(code) ? code : code == null ? 'none' : 'unknown',
    ...(signal && { signal }),
  };
}

const dsn = import.meta.env.VITE_SENTRY_DSN;
let report, record;

// Explicit milestones only. A queued event keeps its own snapshot even when the
// SDK loads after the next step. Never let instrumentation interrupt a payment.
export function buyerStep(action, context) {
  try { return record?.(action, context); } catch { /* optional diagnostics */ }
}

export function reportBuyerError(code, error, context, browserEvent) {
  try { report?.(code, error, context, browserEvent); } catch { /* Diagnostics must never affect a purchase. */ }
}

export function startBuyerMonitoring() {
  if (!dsn || report || !currentRoute()) return;
  let send, loading = false;
  const queue = [];
  const recent = { blocking: new Map(), diagnostic: new Map() };
  let current;
  function addBreadcrumb({ history }, message) {
    history.push({ category: 'ateneo', timestamp: Date.now() / 1000, message });
    if (history.length > 30) history.shift();
  }
  function finishPayment(trace) {
    if (trace !== current) return;
    current = { route: trace.route, history: trace.history.slice(), orderId: trace.orderId, document: trace.document };
  }
  function syncRoute() {
    const route = currentRoute();
    if (!route) {
      current = undefined;
      queue.length = 0;
      return;
    }
    if (!current || route.market !== current.route.market || route.stage !== current.route.stage) {
      const history = route.market === current?.route.market ? current.history.slice() : [];
      current = { route, history, document: documentTags() };
      addBreadcrumb(current, 'page.' + route.stage);
    }
    return current;
  }
  record = (action, context = {}) => {
    if (!syncRoute()) return;
    // Each async operation owns its history. A late callback can finish its
    // original trace, but never change the active order or its breadcrumbs.
    if (action === 'session.start' || action === 'session.closed' || action === 'cart.sync' || action === 'stripe.loading' ||
        action === 'element.mount' || action === 'payment.submit' || (action === 'session.ready' && !context.trace)) {
      current = { route: current.route, history: current.history.slice(), orderId: context.orderId, document: documentTags() };
    }
    const trace = context.trace ?? current;
    if (action === 'session.ready') trace.orderId = context.orderId;
    if (action === 'payment.submit') {
      trace.payment = {
        id: globalThis.crypto?.randomUUID?.(),
        mode: context.livemode === true ? 'live' : context.livemode === false ? 'test' : undefined,
        labelDom: context.labelDom,
        method: paymentMethods.has(context.method) ? context.method : undefined,
      };
    }
    if (trace.payment && action?.startsWith('payment.')) trace.payment.step = action.slice(8);
    if (action) addBreadcrumb(trace, action);
    if (action === 'payment.displayed' || action === 'payment.returned_success') finishPayment(trace);
    return trace;
  };
  syncRoute();
  const scripts = observeScripts(document, scriptHosts, () => currentRoute()?.market);
  report = (code, error, context, browserEvent) => {
    if (!syncRoute()) return;
    const trace = context?.trace ?? current;
    const { route, orderId, payment } = trace;
    const confirmation = code === 'stripe-confirm';
    const detail = code.startsWith('landing-') ? context : undefined;
    const stripe = confirmation ? confirmationTags(error, context) : {};
    if (!stripe) return;
    // The internal order reference is searchable, never part of the issue fingerprint.
    const reference = context?.orderId ?? orderId;
    const order = typeof reference === 'string' && /^[a-z0-9]{28,36}$/.test(reference) ? reference : undefined;
    // After a failure only the React update displaying it can still belong to the submit.
    const displayingError = payment?.step === 'returned_error' || payment?.step === 'thrown';
    const active = reference === orderId && (!displayingError || code === 'render') ? payment : undefined;
    const attempt = active?.id;
    const stack = typeof error?.stack === 'string' ? error.stack : '';
    const globalError = code === 'javascript' || code === 'rejection';
    const injected = globalError && (/iabjs:\/\//i.test(stack) || /^iabjs:\/\//i.test(browserEvent?.filename));
    // An ErrorEvent may carry only a formatted message. A caught checkout
    // failure keeps its own priority and cause, even with this same signal.
    const { message, type: kind, extra } = exceptionDetails(error, browserEvent?.message, context?.componentStack);
    const domOperation = code === 'render' && message.match(/\b(insertBefore|removeChild|appendChild|replaceChild)\b/)?.[1];
    const bridge = code === 'landing-webview-postmessage' ||
      (typeof message === 'string' && webviewPostMessage.test(message)) ||
      (typeof browserEvent?.message === 'string' && webviewPostMessage.test(browserEvent.message));
    if (globalError && bridge) code = 'webview-postmessage';
    const frames = detail ? [] : appFrames(stack, location.origin);
    if (!frames.length && browserEvent?.filename) {
      frames.push(...appFrames(browserEvent.filename + ':' + browserEvent.lineno + ':' + browserEvent.colno, location.origin));
    }
    // Mark the capture site explicitly when Stripe returned no stack.
    const captureStack = code.startsWith('stripe-') && !frames.length;
    if (captureStack) frames.push(...appFrames(new Error().stack || '', location.origin));
    const source = detail ? 'custom' : injected ? 'in-app' : 'storefront';
    const unclassified = confirmation && (error?.code === 'paymentFailed' ||
      (context?.returned && !error?.type && error?.code == null));
    const priority = globalError || detail || unclassified ? 'diagnostic' : 'blocking';
    const top = frames.at(-1);
    const position = detail ? [detail.line, detail.column] : [top?.filename, top?.lineno, top?.colno];
    // The same WebView exception can surface as both an error and a
    // rejection at different positions. Keep one warning per stage and source.
    const bridgeWarning = bridge && priority === 'diagnostic';
    const diagnosis = Object.values(stripe);
    const value = message || ['Ateneo', code, ...diagnosis.filter(item => item !== 'unknown' && item !== 'none')].join(' · ');
    if (detail) Object.assign(extra, { line: detail.line, column: detail.column, version: detail.version });
    const group = [route.market, route.stage, source, code, order, ...diagnosis, ...(bridgeWarning ? [] :
      [attempt, kind, extra.component, globalError && top ? undefined : value, ...position])].join('|');
    const now = Date.now();
    const bucket = recent[priority];
    for (const [key, time] of bucket) if (now - time > 5000) bucket.delete(key);
    if (bucket.has(group) || bucket.size >= (priority === 'blocking' ? 20 : 10)) return;
    // While the SDK loads, a blocking error may displace the oldest warning.
    if (!send && queue.length >= 10) {
      const index = queue.findIndex(item => item.tags.priority === 'diagnostic');
      if (priority !== 'blocking' || index < 0) return;
      queue.splice(index, 1);
    }
    bucket.set(group, now);
    const script = code === 'javascript' || code === 'landing-script';
    if (script) {
      if (detail?.activity) extra.frameActivity = detail.activity;
      extra.storefrontActivity = scriptActivity(scripts.snapshot(browserEvent?.filename));
    }
    addBreadcrumb(trace, 'error.' + code);
    if (displayingError && code === 'render') finishPayment(trace);
    const fingerprint = [route.stage, source, code];
    if (stripe.signal === 'stripe-connection') {
      // Group by the Stripe operation and failure, independent of locale or capture stack.
      fingerprint.push(...diagnosis);
    } else if (!bridgeWarning) {
      fingerprint.push(kind, ...diagnosis);
      if (domOperation) fingerprint.push(domOperation, extra.component || 'unknown');
      if (detail) fingerprint.push(route.market, ...position.map(String));
      else fingerprint.push('{{ default }}');
    }
    const event = {
      timestamp: now / 1000,
      breadcrumbs: trace.history.slice(),
      level: priority === 'blocking' ? 'error' : 'warning',
      tags: {
        ...route, ...detectPlatform(), source, priority, cause: code, visibility: document.visibilityState,
        ...(active?.mode && { stripe_mode: active.mode }),
        ...stripe, ...(confirmation && { stripe_stack: !frames.length ? 'none' : captureStack ? 'capture' : 'original' }),
        ...(order && { order_id: order }),
        ...(extra.stripe_request_id && { stripe_request_id: extra.stripe_request_id }),
        ...(attempt && { payment_attempt: attempt, payment_step: stripe.stripe_step ?? active?.step }),
        ...(active?.labelDom && { pay_label_dom: active.labelDom }),
        ...(active?.method && { payment_method: active.method }),
        ...(domOperation && { dom_operation: domOperation }),
        ...(extra.component && { component: extra.component }),
        online: String(navigator.onLine), browser_language: navigator.language,
        ...(trace === current ? documentTags() : trace.document),
        ...(script && message === 'Script error.' && { signal: 'script-error' }),
        ...(bridge && { signal: 'webview-postmessage' }),
      },
      exception: { values: [{ type: kind, value, ...(frames.length && { stacktrace: { frames } }) }] },
      fingerprint,
      extra,
    };
    if (send) send(event);
    else {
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
      const pending = queue.splice(0);
      for (const event of pending) if (event.tags.priority === 'blocking') send(event);
      for (const event of pending) if (event.tags.priority === 'diagnostic') send(event);
    }).catch(() => {
      queue.length = 0;
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      scripts.stop();
      record = report = undefined;
    });
  }
  runLast(load);
}
