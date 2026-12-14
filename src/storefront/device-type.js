// Classify locally so only the category is sent with the event.
export function detectDeviceType(browser = globalThis.navigator) {
  const ua = browser?.userAgent ?? '';
  // iPadOS can identify itself as a desktop Mac.
  if (browser?.maxTouchPoints > 1 && (browser.platform === 'MacIntel' || /Macintosh/i.test(ua))) return 'tablet';
  if (/iPad|Tablet|Kindle|Silk\//i.test(ua)) return 'tablet';
  if (browser?.userAgentData?.mobile || /iPhone|iPod|Windows Phone|Mobi/i.test(ua)) return 'mobile';
  if (/Android/i.test(ua)) return 'tablet';
  if (/Windows NT|Macintosh|CrOS|X11|Linux/i.test(ua)) return 'desktop';
  return undefined;
}
