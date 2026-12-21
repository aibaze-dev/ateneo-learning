import { expect, it } from 'vitest';
import { detectDeviceType, detectPlatform } from '../src/storefront/device-type.js';

it.each([
  ['Windows laptop with a touchscreen', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 10 }, 'desktop'],
  ['Mac', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 0 }, 'desktop'],
  ['iPad in desktop mode', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', platform: 'MacIntel', maxTouchPoints: 5 }, 'tablet'],
  ['iPad', { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0) Mobile/15E148' }, 'tablet'],
  ['Android tablet', { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0 Safari/537.36', userAgentData: { mobile: false } }, 'tablet'],
  ['iPhone', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148' }, 'mobile'],
  ['Android phone', { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/131.0 Mobile Safari/537.36' }, 'mobile'],
  ['mobile client hint', { userAgentData: { mobile: true } }, 'mobile'],
  ['unidentified browser', {}, undefined],
])('classifies %s', (_, browser, expected) => {
  expect(detectDeviceType(browser)).toBe(expected);
});


it.each([
  ['Mozilla/5.0 (Linux; Android 14; K; wv) Chrome/112.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/400]', 'android', 'facebook'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148 Instagram 355', 'ios', 'instagram'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile Safari/605.1', 'ios', 'safari'],
  ['Mozilla/5.0 (iPad; CPU OS 16_1) CriOS/99 Mobile Safari/605.1', 'ipados', 'chrome'],
  ['Mozilla/5.0 (Linux; Android 13; wv) Chrome/123.0 Mobile Safari/537.36', 'android', undefined],
  ['Mozilla/5.0 (Windows NT 10.0) Chrome/129.0 Safari/537.36 Edg/129.0', 'windows', 'edge'],
  ['Mozilla/5.0 (X11; Linux x86_64) Firefox/119.0', 'linux', 'firefox'],
  ['', undefined, undefined],
])('reports only platform categories for %s', (userAgent, operatingSystem, browser) => {
  expect(detectPlatform({ userAgent })).toEqual({ operatingSystem, browser, deviceType: detectDeviceType({ userAgent }) });
});

it('recognizes desktop-mode iPads and tolerates inaccessible metadata', () => {
  expect(detectPlatform({ userAgent: 'Macintosh', maxTouchPoints: 5 })).toMatchObject({ operatingSystem: 'ipados', deviceType: 'tablet' });
  expect(detectPlatform({ get userAgent() { throw Error('blocked'); } })).toEqual({});
});
