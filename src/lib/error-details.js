// Keep the diagnostic text and source positions, including third-party code.
// Never serialize a thrown object, a request body or a Stripe response.
export function errorText(value) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 12000)
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi, url => url.split(/[?#]/, 1)[0].replace(/\/\/[^/]*@/, '//'))
    // Mask the entire spaced number before matching a field's first word.
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[filtered]')
    // Consume the auth scheme along with the value, including in serialized headers.
    .replace(/((?:password|authorization|api[_-]?key|secret(?:[_-]?key)?|token|session[_-]?id|return|cvc|cvv|card_?number)["']?\s*[:=]\s*)(?:(?:Basic|Bearer)\s+)?(?:"[^"]*"|'[^']*'|[^,\s&};)]+)/gi, '$1[filtered]')
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, '[filtered]')
    // Standalone Basic credentials consist of base64 groups. Keep phrases
    // like "Basic authentication failed" readable.
    .replace(/\bBasic\s+(?:[a-z0-9+/]{4})+(?:[a-z0-9+/]{2}==|[a-z0-9+/]{3}=)?(?![a-z0-9+/=])/gi, '[filtered]')
    .replace(/(?:(?:sk|rk|pk|cs)_(?:live|test)_|whsec_|\b(?:pi|pm|seti|src|tok|sess|cus|ch)_|\bcard_(?!(?:declined|error|number)\b))[\w-]+/gi, '[filtered]')
    .replace(/\b(?:[\w-]+_secret_[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)/gi, '[filtered]')
    .replace(/[\w.%+-]{1,128}@(?:[\w-]+\.)+[a-z]{2,}\b/gi, '[email]')
    .trim().slice(0, 4000);
}

export function appFrames(stack, origin) {
  const frames = [];
  for (const line of stack.slice(0, 24000).split('\n', 51)) {
    // Chrome "at fn (url:line:column)" and Safari/Firefox "fn@url:line:column".
    const match = line.trim().match(/^(?:at\s+)?(?:(.{0,200}?)[(@])?(https?:\/\/[^\s()]+):(\d+):(\d+)\)?$/);
    if (!match) continue;
    let url;
    try { url = new URL(match[2]); } catch { continue; }
    const local = url.origin === origin;
    if (local && !/^\/(?:assets\/|src\/|shared\/)/.test(url.pathname)) continue;
    const fn = errorText(match[1]).slice(0, 160);
    frames.push({
      filename: url.origin + errorText(url.pathname), lineno: Number(match[3]), colno: Number(match[4]),
      in_app: local, ...(fn && { function: fn }),
    });
  }
  return frames.reverse();
}

// Stripe.js can provide the dashboard link instead of a separate request ID.
// Discard the URL, account, query parameters and any unrecognized path.
function stripeRequestId(error) {
  const valid = value => typeof value === 'string' && /^req_[a-zA-Z0-9]{1,100}$/.test(value);
  if (valid(error?.request_id)) return error.request_id;
  if (typeof error?.request_log_url !== 'string') return;
  try {
    const url = new URL(error.request_log_url);
    if (url.origin !== 'https://dashboard.stripe.com' || url.username || url.password) return;
    const id = url.pathname.match(/\/logs\/([^/]+)\/?$/)?.[1];
    if (valid(id)) return id;
  } catch { /* A malformed link must not suppress the error. */ }
}

export function exceptionDetails(error, fallback, componentStack) {
  const message = errorText(typeof error === 'string' ? error : error?.message) || errorText(fallback);
  // The exception type also goes into Sentry's issue fingerprint.
  const name = errorText(error?.name);
  const type = /^[\w.$-]{1,80}$/.test(name) ? name : 'Error';
  const extra = {};
  if (typeof error?.data?.code === 'string') extra.backend_code = errorText(error.data.code).slice(0, 100);
  const requestId = stripeRequestId(error);
  if (requestId) extra.stripe_request_id = requestId;
  if (error?.cause) {
    const cause = error.cause;
    extra.cause = errorText(typeof cause === 'string' ? cause : cause.message);
  }
  if (typeof componentStack === 'string') {
    // React's component stack survives even if the exception only has react-dom frames.
    const lines = componentStack.slice(0, 16000).trim().split('\n', 40).map(line =>
      errorText(line.trim().replace(/(https?:\/\/[^?#\s]+)[?#][^\s)]*?(:\d+:\d+\)?$)/, '$1$2')));
    extra.componentStack = lines.join('\n').slice(0, 6000);
    // Derive both the tag and fingerprint from the sanitized stack. If the
    // first frame was redacted, the next component still identifies the UI.
    for (const line of lines) {
      const component = line.replace(/^at\s+/, '').match(/^[\w.$-]+(?=\s|\(|$)/)?.[0];
      if (component) { extra.component = component.slice(0, 100); break; }
    }
  }
  return { message, type, extra };
}
