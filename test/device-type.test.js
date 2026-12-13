import { expect, it } from 'vitest';
import { detectDeviceType } from '../src/storefront/device-type.js';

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
