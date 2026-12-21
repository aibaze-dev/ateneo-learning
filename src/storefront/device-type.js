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

function systemOf(ua, deviceType) {
  if (/Windows Phone/i.test(ua)) return 'windows';
  if (/iPad/i.test(ua) || (deviceType === 'tablet' && /Macintosh|MacIntel/i.test(ua))) return 'ipados';
  if (/iPhone/i.test(ua) && !/iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Macintosh|MacIntel/i.test(ua)) return 'macos';
  if (/CrOS/i.test(ua)) return 'chromeos';
  if (/Linux/i.test(ua)) return 'linux';
  if (/FreeBSD|OpenBSD|iPod|KaiOS/i.test(ua)) return 'other';
}

function browserOf(ua) {
  // Embedded apps usually include Chrome or Safari in the same string.
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/FBAN\/|FBAV\/|FB_IAB\/|FB4A|FBIOS/i.test(ua)) return 'facebook';
  if (/;\s*wv\b|WebView|Version\/4\.0.*Chrome\//i.test(ua)) return;
  if (/Edg(?:e|A|iOS)?\//i.test(ua)) return 'edge';
  if (/Firefox\/|FxiOS\//i.test(ua)) return 'firefox';
  if (/OPR\/|Opera|SamsungBrowser\/|DuckDuckGo|YaBrowser\//i.test(ua)) return 'other';
  if (/Chrome\/|CriOS\//i.test(ua)) return 'chrome';
  if (/Version\/.*Safari\//i.test(ua)) return 'safari';
}

export function detectPlatform(client = globalThis.navigator) {
  try {
    const ua = client?.userAgent ?? '';
    const deviceType = detectDeviceType(client);
    const platform = client?.userAgentData?.platform || client?.platform || '';
    return { deviceType, operatingSystem: systemOf(ua + ' ' + platform, deviceType), browser: browserOf(ua) };
  } catch {
    return {};
  }
}
