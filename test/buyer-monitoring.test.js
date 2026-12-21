// @vitest-environment happy-dom
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { appFrames, errorText, exceptionDetails } from '../src/lib/error-details.js';
import { buyerRoute } from '../src/lib/sentry.js';
import { storageKeys } from '../src/storefront/storage.js';
import { customDocument, customStorePage, customPriceValues, LANDING_ERROR_MESSAGE } from '../shared/custom-landing.js';
import { landingError } from '../src/storefront/CustomLanding.jsx';

const mock = vi.hoisted(() => ({ init: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@sentry/react', () => mock);
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('extracts only a Stripe request ID from the dashboard and rejects unrelated links', () => {
  const link = 'https://dashboard.stripe.com/acct_private/logs/req_abc123?private=1';
  expect(exceptionDetails({ request_log_url: link }).extra).toEqual({ stripe_request_id: 'req_abc123' });
  expect(exceptionDetails({ request_id: 'req_direct', request_log_url: link }).extra).toEqual({ stripe_request_id: 'req_direct' });
  for (const request_log_url of [
    'broken', 'https://dashboard.stripe.com.example.com/logs/req_fake',
    'https://dashboard.stripe.com/logs/cs_live_private?req_fake',
    'https://dashboard.stripe.com/payments/req_fake',
  ]) {
    expect(exceptionDetails({ request_log_url, message: 'Failed' })).toMatchObject({ message: 'Failed', extra: {} });
    expect(exceptionDetails({ request_log_url }).extra).not.toHaveProperty('stripe_request_id');
  }
});

it('limits capture to real buyer routes and strips all link parameters', () => {
  for (const path of ['/', '/panel', '/panel/tiendas/demo', '/l/store/soporte', '/l/store/post-purchase?session_id=preview', '/l/store/quiz/editor']) {
    expect(buyerRoute(new URL(path, 'https://example.com'))).toBeNull();
  }
  for (const page of ['quiz/resultado', 'checkout', 'oferta', 'post-purchase']) {
    const location = new URL('/l/store/' + page + '?session_id=cs_test_x#return=secret', 'https://example.com');
    expect(buyerRoute(location)).toEqual({ market: 'store', stage: page.split('/')[0] });
  }
  expect(buyerRoute(new URL('https://store.example.com/'), 'store')).toEqual({ market: 'store', stage: 'landing' });
});

it('keeps source functions and distinguishes third-party frames without URL parameters', () => {
  const stack = 'Error: email@example.com\n  at hidden (https://a.test/assets/main-hash.js?token=x:2:43)\n@https://other.com/assets/x.js:1:2\nprivacy@https://a.test/src/file.jsx:1:2';
  expect(appFrames(stack, 'https://a.test')).toEqual([
    { function: 'privacy', filename: 'https://a.test/src/file.jsx', lineno: 1, colno: 2, in_app: true },
    { filename: 'https://other.com/assets/x.js', lineno: 1, colno: 2, in_app: false },
    { function: 'hidden', filename: 'https://a.test/assets/main-hash.js', lineno: 2, colno: 43, in_app: true },
  ]);
});

it('instruments before the first seller script only on a monitored page', () => {
  const params = { html: '<script>throw Error(1)</script>', values: customPriceValues({ price: 100, currency: 'USD' }), language: 'es' };
  const live = customDocument({ ...params, monitor: true });
  expect(live).toContain(LANDING_ERROR_MESSAGE);
  expect(live.indexOf(LANDING_ERROR_MESSAGE)).toBeLessThan(live.indexOf(params.html));
  expect(live).toContain('ateneo:checkout');
  expect(customDocument(params)).not.toContain(LANDING_ERROR_MESSAGE);
  expect(customStorePage(params)).not.toContain(LANDING_ERROR_MESSAGE);
  const data = { type: LANDING_ERROR_MESSAGE, kind: 'script', line: 9, column: 1, token: 'secret', version: 'fake' };
  expect(landingError(data, 'live')).toEqual({ line: 9, column: 1, version: 'live' });
  for (const change of [{ type: 'ateneo:checkout' }, { line: -1 }, { column: Infinity }, { kind: 'arbitrary text' }]) {
    expect(landingError({ ...data, ...change }, 'live')).toBeNull();
  }
});

it('captures WebView failures inside the published frame with the original message and without flooding the bridge', () => {
  const html = customDocument({ html: '', language: 'es', values: customPriceValues({ price: 100, currency: 'USD' }), monitor: true });
  const handlers = {};
  const postMessage = vi.fn();
  const listener = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  runInNewContext(listener, { window: { addEventListener: (type, fn) => { handlers[type] = fn; } }, parent: { postMessage } });
  const message = 'Error invoking postMessage: Java object is gone';
  handlers.error({ message: 'Script error.', error: new Error(message), lineno: 8, colno: 7 });
  for (let i = 0; i < 7; i++) handlers.unhandledrejection({ reason: 'Uncaught (in promise) Error: ' + message });
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(postMessage).toHaveBeenCalledWith({ type: LANDING_ERROR_MESSAGE, kind: 'webview-postmessage', line: 8, column: 7, name: 'Error', message }, '*');
  handlers.error({ message: message + ' private@example.com' });
  expect(postMessage.mock.calls[1][0].kind).toBe('script');
  expect(errorText(postMessage.mock.calls[1][0].message)).toBe(message + ' [email]');
  postMessage.mockImplementation(() => { throw new Error(message); });
  expect(() => handlers.unhandledrejection({ reason: 'other' })).not.toThrow();
});

it('queues sanitized events once, drops private context and stops sending outside the store', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
  vi.stubEnv('VITE_SITE_URL', window.location.origin);
  window.history.replaceState({}, '', '/l/demo/checkout?fbclid=secret#return=secret');
  const { startBuyerMonitoring, reportBuyerError } = await import('../src/lib/sentry.js');
  startBuyerMonitoring();
  const error = Error('secret@example.com');
  reportBuyerError('stripe-load', error);
  reportBuyerError('stripe-load', error);
  await vi.waitFor(() => expect(mock.captureEvent).toHaveBeenCalledTimes(1));
  const event = mock.captureEvent.mock.calls[0][0];
  const config = mock.init.mock.calls[0][0];
  expect(event.tags).toMatchObject({ market: 'demo', stage: 'checkout', priority: 'blocking' });
  expect(config.defaultIntegrations).toBe(false);
  expect(config.dataCollection.userInfo).toBe(false);
  expect(config.transportOptions.fetchOptions.referrerPolicy).toBe('no-referrer');
  sessionStorage.setItem(storageKeys.presence('demo'), 'secret@example.com');
  const result = config.beforeSend({ ...event, request: { url: location.href }, user: { id: 'secret', email: 'secret' }, breadcrumbs: ['secret'] });
  expect(result.user).toEqual({ id: expect.stringMatching(/^[a-f0-9-]{36}$/) });
  expect(result.user.id).toBe(sessionStorage.getItem(storageKeys.presence('demo')));
  expect(config.beforeSend(event).user).toEqual(result.user);
  window.history.replaceState({}, '', '/l/other/checkout');
  expect(config.beforeSend(event)).toBeNull();
  expect(config.beforeSend({ ...event, tags: { ...event.tags, market: 'other' } }).user.id).not.toBe(result.user.id);
  window.history.replaceState({}, '', '/l/no-crypto/checkout');
  const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('UUID unavailable'); });
  const anonymous = config.beforeSend({ ...event, tags: { ...event.tags, market: 'no-crypto' } });
  expect(anonymous.tags.priority).toBe('blocking');
  expect(anonymous).not.toHaveProperty('user');
  uuid.mockRestore();
  window.history.replaceState({}, '', '/l/demo/checkout');
  expect(JSON.stringify(result)).not.toMatch(/secret|fbclid|return=|example.com/);
  const bridge = new Error('Error invoking postMessage: Java object is gone');
  bridge.stack = 'Error\n at injected (iabjs://private-test:2:7)';
  window.dispatchEvent(new ErrorEvent('error', { error: bridge }));
  const warning = mock.captureEvent.mock.calls[1][0];
  expect(warning.tags).toMatchObject({ source: 'in-app', priority: 'diagnostic' });
  expect(warning.exception.values[0].value).toBe(bridge.message);
  expect(JSON.stringify(warning)).not.toMatch(/private-test/);
  expect(warning.tags.signal).toBe('webview-postmessage');
  window.dispatchEvent(new ErrorEvent('error', {
    message: 'Uncaught Error: ' + bridge.message, error: {}, filename: 'iabjs://private-test',
  }));
  expect(mock.captureEvent).toHaveBeenCalledTimes(2);
  window.dispatchEvent(new ErrorEvent('error', {
    message: 'Uncaught (in promise) Error: "' + bridge.message + '"', error: {},
  }));
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: bridge.message }));
  expect(mock.captureEvent).toHaveBeenCalledTimes(3);
  expect(mock.captureEvent.mock.calls[2][0].tags).toMatchObject({ signal: 'webview-postmessage', priority: 'diagnostic' });
  reportBuyerError('stripe-confirm', bridge);
  expect(mock.captureEvent.mock.calls[3][0].tags).toMatchObject({ cause: 'stripe-confirm', signal: 'webview-postmessage', priority: 'blocking' });
  reportBuyerError('landing-webview-postmessage', null, { line: 8, column: 7, version: 'demo' });
  expect(mock.captureEvent.mock.calls[4][0].tags).toMatchObject({ signal: 'webview-postmessage', source: 'custom', priority: 'diagnostic' });
  const network = Object.assign(new TypeError('Failed to fetch'), { code: 'secret_token', type: 'private@example.com' });
  network.stack = 'TypeError: Failed to fetch\n at fn (https://other.com/assets/sdk.js:2:9)';
  reportBuyerError('stripe-confirm', network, { step: 'confirm', livemode: 'private', version: 'secret', orderId: 'cs_live_private' });
  const failure = config.beforeSend(mock.captureEvent.mock.calls[5][0]);
  expect(failure.tags).toMatchObject({
    cause: 'stripe-confirm', stripe_step: 'confirm', stripe_failure: 'thrown', signal: 'fetch-failed',
    stripe_mode: 'unknown', stripe_code: 'unknown', stripe_type: 'unknown', source: 'storefront', priority: 'blocking',
  });
  expect(failure.tags.stripe_stack).toBe('original');
  expect(failure.exception.values[0]).toMatchObject({
    value: 'Failed to fetch', stacktrace: { frames: [{ filename: 'https://other.com/assets/sdk.js', in_app: false }] },
  });
  expect(failure.tags).not.toHaveProperty('order_id');
  expect(failure.user).toEqual(result.user);
  expect(JSON.stringify(failure)).not.toMatch(/secret|private/);
  window.history.replaceState({}, '', '/panel');
  reportBuyerError('render', error);
  expect(config.beforeSend(event)).toBeNull();
  expect(mock.captureEvent).toHaveBeenCalledTimes(6);
});

it('retains the failure explanation while filtering credentials and payment values in text', () => {
  const text = errorText("Failed to load https://js.stripe.com/v3/?token=abc#private for a+b@example.com " +
    "cs_live_private pi_123_secret_private sk_test_private 4242 4242 4242 4242 cvv=123 Authorization: Bearer private");
  expect(text).toContain('Failed to load https://js.stripe.com/v3/');
  expect(text).not.toMatch(/private|@|4242|123|abc|Bearer/);
});

it.each([
  'Authorization: Basic ZGVtbzpkZW1v',
  'Basic ZGVtbzpkZW1v',
  'Authorization: Basic "opaque_private"',
  'proxy-authorization: bAsIc\tZGVtbzpkZW1v==',
  'Authorization: Bearer opaque_private~value',
  '{"Authorization":"Basic ZGVtbzpkZW1v"}',
  'clientSecret=cs_test_private_secret_dummy',
  'sessionId=opaque_private',
  'X-API-Key: opaque_private',
  'access_token="opaque_private"',
  'refreshToken=opaque_private',
  'https://user:opaque_private@example.org/pay?token=opaque_private#private',
  'eyJprivate.payload.signature',
])('removes the credential but keeps the explanation and request reference in %s', value => {
  const result = errorText('Cannot confirm ' + value + ' (req_demo42)');
  expect(result).not.toMatch(/ZGVtbzpkZW1v|private|signature|~value/i);
  expect(result).toMatch(/^Cannot confirm .* \(req_demo42\)$/);
});

it('keeps technical names and codes and filters secret-bearing exception types before grouping', () => {
  expect(errorText('Basic authentication failed (HTTP 401)')).toBe('Basic authentication failed (HTTP 401)');
  expect(errorText('card_number=4242 4242 4242 4242 expired')).toBe('card_number=[filtered] expired');
  expect(errorText('https://js.example.org/cs_test_private/sdk.js')).toBe('https://js.example.org/[filtered]/sdk.js');
  for (const name of ['TypeError', 'NotFoundError', 'Stripe.InvalidRequestError', 'ConvexError']) {
    expect(exceptionDetails({ name, message: 'card_declined at confirm' })).toMatchObject({
      type: name, message: 'card_declined at confirm',
    });
  }
  for (const name of ['cs_live_private_secret_demo', 'sk_test_private', 'StripeError_sk_live_private', 'pi_private_secret_demo', 'eyJprivate.payload.signature']) {
    expect(exceptionDetails({ name }).type).toBe('Error');
  }
  expect(exceptionDetails(null, 'Failed to load: Authorization: Basic ZGVtbzpkZW1v').message)
    .toBe('Failed to load: Authorization: [filtered]');
});

it('prioritizes checkout failures over a burst of warnings before and after the SDK loads', async () => {
  vi.resetModules();
  mock.captureEvent.mockClear();
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
  window.history.replaceState({}, '', '/l/burst/checkout');
  const { startBuyerMonitoring, reportBuyerError } = await import('../src/lib/sentry.js');
  startBuyerMonitoring();
  // No await until all events have hit the ten-slot import queue.
  for (let i = 0; i < 30; i++) reportBuyerError('javascript', new Error('Noise ' + i));
  reportBuyerError('render', new Error('insertBefore'));
  reportBuyerError('render', new Error('insertBefore'));
  reportBuyerError('stripe-confirm', new Error('Failed to confirm'));
  await vi.waitFor(() => expect(mock.captureEvent).toHaveBeenCalledTimes(10));
  const causes = () => mock.captureEvent.mock.calls.map(([event]) => event.tags.cause);
  expect(causes()).toEqual(['render', 'stripe-confirm', ...Array(8).fill('javascript')]);
  for (let i = 0; i < 30; i++) reportBuyerError('rejection', 'More noise ' + i);
  reportBuyerError('stripe-element', new Error('Failed to load'));
  expect(causes().at(-1)).toBe('stripe-element');
  expect(mock.captureEvent).toHaveBeenCalledTimes(11);
});
