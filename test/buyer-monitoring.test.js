// @vitest-environment happy-dom
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { appFrames, buyerRoute } from '../src/lib/sentry.js';
import { customDocument, customStorePage, customPriceValues, LANDING_ERROR_MESSAGE } from '../shared/custom-landing.js';
import { landingError } from '../src/storefront/CustomLanding.jsx';

const mock = vi.hoisted(() => ({ init: vi.fn(), captureEvent: vi.fn() }));
vi.mock('@sentry/react', () => mock);
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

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

it('keeps only source positions of local application frames', () => {
  const stack = 'Error: email@example.com\n  at hidden (https://a.test/assets/main-hash.js?token=x:2:43)\n@https://other.com/assets/x.js:1:2\nprivacy@https://a.test/src/file.jsx:1:2';
  expect(appFrames(stack, 'https://a.test')).toEqual([
    { filename: 'https://a.test/src/file.jsx', lineno: 1, colno: 2, in_app: true },
    { filename: 'https://a.test/assets/main-hash.js', lineno: 2, colno: 43, in_app: true },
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

it('captures WebView failures inside the published frame without flooding the bridge or leaking messages', () => {
  const html = customDocument({ html: '', language: 'es', values: customPriceValues({ price: 100, currency: 'USD' }), monitor: true });
  const handlers = {};
  const postMessage = vi.fn();
  const listener = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  runInNewContext(listener, { window: { addEventListener: (type, fn) => { handlers[type] = fn; } }, parent: { postMessage } });
  const message = 'Error invoking postMessage: Java object is gone';
  handlers.error({ message: 'Script error.', error: new Error(message), lineno: 8, colno: 7 });
  for (let i = 0; i < 7; i++) handlers.unhandledrejection({ reason: 'Uncaught (in promise) Error: ' + message });
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(postMessage).toHaveBeenCalledWith({ type: LANDING_ERROR_MESSAGE, kind: 'webview-postmessage', line: 8, column: 7 }, '*');
  handlers.error({ message: message + ' private@example.com' });
  expect(postMessage.mock.calls[1][0].kind).toBe('script');
  expect(JSON.stringify(postMessage.mock.calls)).not.toMatch(/private|Java object/);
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
  const result = config.beforeSend({ ...event, request: { url: location.href }, user: { email: 'secret' }, breadcrumbs: ['secret'] });
  expect(JSON.stringify(result)).not.toMatch(/secret|fbclid|return=|example.com/);
  const bridge = new Error('Error invoking postMessage: Java object is gone');
  bridge.stack = 'Error\n at injected (iabjs://private-test:2:7)';
  window.dispatchEvent(new ErrorEvent('error', { error: bridge }));
  const warning = mock.captureEvent.mock.calls[1][0];
  expect(warning.tags).toMatchObject({ source: 'in-app', priority: 'diagnostic' });
  expect(warning.exception.values[0].value).toBe('Ateneo · webview-postmessage');
  expect(JSON.stringify(warning)).not.toMatch(/private-test|Java object/);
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
  window.history.replaceState({}, '', '/panel');
  reportBuyerError('render', error);
  expect(config.beforeSend(event)).toBeNull();
  expect(mock.captureEvent).toHaveBeenCalledTimes(5);
});
