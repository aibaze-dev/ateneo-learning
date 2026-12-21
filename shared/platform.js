// Shared with the isolated landing document, which never forwards raw errors.
export const webviewPostMessage = /^\s*(?:Uncaught(?: \(in promise\))?\s+)?(?:Error:\s*)?["']?Error invoking postMessage: Java object is gone["']?\s*$/;

// The only client metadata persisted for these reports. Missing fields are valid
// for older clients and for browsers that do not identify themselves.
export const deviceTypes = /** @type {const} */ (['mobile', 'desktop', 'tablet']);
export const operatingSystems = /** @type {const} */ (['ios', 'ipados', 'android', 'windows', 'macos', 'chromeos', 'linux', 'other']);
export const browsers = /** @type {const} */ (['facebook', 'instagram', 'chrome', 'safari', 'edge', 'firefox', 'other']);

/**
 * @param {{ deviceType?: typeof deviceTypes[number], operatingSystem?: typeof operatingSystems[number], browser?: typeof browsers[number] }} source
 */
export function platformFields({ deviceType, operatingSystem, browser }) {
  return { deviceType, operatingSystem, browser };
}

// Callers already know whether this is the first visit in a market, even across
// pages of results. Keep identities out of the aggregate sent to the panel.
export function createPlatformReport() {
  const groups = keys => Object.fromEntries([...keys, 'unknown'].map(key => [key, {
    views: 0, people: 0, purchases: 0, checkoutPurchases: 0,
  }]));
  const data = { devices: groups(deviceTypes), systems: groups(operatingSystems), browsers: groups(browsers) };
  function increment(row, field) {
    data.devices[row.deviceType ?? 'unknown'][field]++;
    data.systems[row.operatingSystem ?? 'unknown'][field]++;
    data.browsers[row.browser ?? 'unknown'][field]++;
  }
  return {
    data,
    visit(row, first) {
      increment(row, 'views');
      if (first) increment(row, 'people');
    },
    payment(row) {
      increment(row, 'purchases');
      if (!row.postPurchase) increment(row, 'checkoutPurchases');
    },
  };
}
