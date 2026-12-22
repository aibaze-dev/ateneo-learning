// @vitest-environment happy-dom
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { close, flush } from '@sentry/react';
import { customDocument, customPriceValues, LANDING_ERROR_MESSAGE } from '../shared/custom-landing.js';
import { observeScripts, scriptHosts } from '../shared/script-activity.js';
import { landingError } from '../src/storefront/CustomLanding.jsx';

const send = vi.hoisted(() => vi.fn(async () => ({ statusCode: 200 })));
vi.mock('@sentry/react', async importOriginal => {
  const sdk = await importOriginal();
  return {
    ...sdk,
    init: options => sdk.init({ ...options, transport: () => ({ send, flush: async () => true }) }),
  };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('bounds the script history, skips local bundles and isolates markets and private routes', () => {
  let market = 'demo';
  const observer = observeScripts(document, scriptHosts, () => market);
  const loaded = src => observer.handleEvent({ type: 'load', target: { tagName: 'SCRIPT', src } });
  try {
    for (let i = 0; i < 12; i++) loaded('https://connect.facebook.net/private/' + i);
    loaded(location.origin + '/assets/main.js');
    expect(observer.snapshot().recent).toHaveLength(10);
    expect(observer.snapshot().recent.every(entry => entry.label === 'load.meta')).toBe(true);
    market = 'another';
    expect(observer.snapshot().recent).toEqual([]);
    market = null;
    loaded('https://js.stripe.com/v3/');
    market = 'demo';
    expect(observer.snapshot().recent).toEqual([]);
  } finally { observer.stop(); }
  document.dispatchEvent(new Event('visibilitychange'));
  expect(observer.snapshot().recent).toEqual([]);
});

it('accepts only known labels and safe timings from a custom document', () => {
  const activity = { source: 'private', visibility: 'private', recent: [
    { label: 'load.private', msBefore: 1 }, null, { label: 'hidden', msBefore: -10 },
    { label: 'visible', msBefore: 'private' }, { label: 'load.external', msBefore: 3, url: 'private' },
  ] };
  const data = { type: LANDING_ERROR_MESSAGE, kind: 'script', line: 0, column: 0, activity };
  expect(landingError(data, 'v1')).toEqual({
    version: 'v1', line: 0, column: 0,
    activity: { source: 'unknown', visibility: 'unknown', recent: ['-3ms load.external'] },
  });
  expect(landingError({ ...data, activity: 'private' }, 'v1')).not.toHaveProperty('activity');
});

it('keeps both Script error. histories through the actual SDK without leaking script URLs', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
  vi.stubEnv('VITE_SITE_URL', location.origin);
  window.history.replaceState({}, '', '/l/demo');
  vi.resetModules();
  const { startBuyerMonitoring, reportBuyerError } = await import('../src/lib/sentry.js');
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  startBuyerMonitoring();
  const script = document.createElement('script');
  try {
    // Use a synthetic load without making a request, then remove the tag as Pixel does.
    document.head.appendChild(script);
    Object.defineProperty(script, 'src', { value: 'https://connect.facebook.net/private.js?key=private' });
    script.dispatchEvent(new Event('load'));
    script.remove();
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));

    const html = customDocument({ html: '', language: 'es', monitor: true,
      values: customPriceValues({ price: 100, currency: 'USD' }) });
    const handlers = {}, resources = {}, postMessage = vi.fn();
    const frame = { location: { origin: 'null' }, visibilityState: 'hidden',
      addEventListener: (name, fn) => { resources[name] = fn; } };
    let now = 100;
    runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], {
      document: frame, URL, Date: { now: () => now }, parent: { postMessage },
      window: { addEventListener: (name, fn) => { handlers[name] = fn; } },
    });
    resources.load({ type: 'load', target: { tagName: 'SCRIPT', src: 'https://www.clarity.ms/tag/private' } });
    resources.error({ type: 'error', target: { tagName: 'SCRIPT', src: 'https://private.test/token' } });
    now += 20;
    resources.visibilitychange({ type: 'visibilitychange' });
    now += 5;
    handlers.error({ message: 'Script error.', lineno: 0, colno: 0 });
    expect(postMessage).toHaveBeenCalledOnce();
    expect(JSON.stringify(postMessage.mock.calls)).not.toContain('private');
    const data = postMessage.mock.calls[0][0];
    reportBuyerError('landing-script', { message: data.message }, landingError(data, 'v1'));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await flush(1000);
    const events = send.mock.calls.map(([envelope]) => envelope[1].find(([item]) => item.type === 'event')[1]);
    expect(JSON.stringify(events)).not.toMatch(/private|facebook\.net|clarity\.ms/);
    const main = events.find(event => event.tags.source === 'storefront');
    const custom = events.find(event => event.tags.source === 'custom');
    for (const event of events) {
      expect(event.tags).toMatchObject({ signal: 'script-error', priority: 'diagnostic', market: 'demo' });
      expect(event.level).toBe('warning');
    }
    expect(main.fingerprint).toEqual(['landing', 'storefront', 'javascript', 'Error', '{{ default }}']);
    expect(main.extra.storefrontActivity).toEqual({ source: 'unknown', visibility: 'hidden',
      recent: [expect.stringMatching(/ms load\.meta$/), expect.stringMatching(/ms hidden$/)] });
    expect(custom.fingerprint).toEqual(['landing', 'custom', 'landing-script', 'Error', 'demo', '0', '0']);
    expect(custom.extra.frameActivity).toEqual({ source: 'unknown', visibility: 'hidden',
      recent: ['-25ms load.clarity', '-25ms error.external', '-5ms hidden'] });
    expect(custom.extra.storefrontActivity.recent.at(-1)).toMatch(/ms visible$/);
  } finally {
    script.remove();
    await close(1000);
  }
});
