// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

const failure = vi.hoisted(() => ({ dispatched: vi.fn() }));
vi.mock('../src/lib/sentry-client.js', () => {
  // The built Vite loader dispatches this event *before* rejecting import().
  const payload = new TypeError('Importing a module script failed.');
  const event = Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload });
  window.dispatchEvent(event);
  failure.dispatched(event.defaultPrevented);
  throw payload;
});

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('keeps the checkout open when Sentry fails without a filename', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
  vi.stubEnv('VITE_SITE_URL', window.location.origin);
  window.history.replaceState({}, '', '/l/demo/checkout');
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  await import('../src/App.jsx');
  const { startBuyerMonitoring, reportBuyerError } = await import('../src/lib/sentry.js');
  startBuyerMonitoring();
  reportBuyerError('stripe-load', new Error());
  await vi.waitFor(() => expect(failure.dispatched).toHaveBeenCalledWith(false));
  expect(reload).not.toHaveBeenCalled();
  expect(window.sessionStorage.getItem('stale-build-reload')).toBeNull();
});
