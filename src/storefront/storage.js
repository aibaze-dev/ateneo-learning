// The browser storage of the storefront: every key it keeps in a visitor's browser, and an
// access that never throws. Storage is blocked in private modes and embedded browsers, fills
// up, and does not exist outside the browser; none of that may cost the visitor the page.
// (The quiz's token and the pixel's marks keep their own: quiz-session.js, src/lib/pixel.js.)

// The text of a key is the visitors' saved state: changing one forgets it for all of them.
export const storageKeys = {
  // localStorage: lasts between visits.
  attribution: subdomain => `ebook_attribution_${subdomain}`,
  browserId: 'ebook_analytics_browser_id',
  returnAttempt: (subdomain, stage) => `checkout-return:${subdomain}:${stage}`,
  visit: (storeId, page) => `ebook_analytics_visit_${storeId}_${page}`,
  // The Stripe session of the last paid purchase, for /post-purchase without one.
  lastPurchase: subdomain => `last-purchase:${String(subdomain).toLowerCase()}`,
  supportChat: subdomain => `support-chat:${String(subdomain).toLowerCase()}`,
  supportEmail: subdomain => `support-email:${String(subdomain).toLowerCase()}`,
  // When this browser last showed the store's answers of that chat.
  supportSeen: subdomain => `support-seen:${String(subdomain).toLowerCase()}`,
  // sessionStorage: lasts while the tab is open.
  presence: subdomain => `ebook_presence_${subdomain}`,
  redirectProof: sessionId => `checkout-redirect:${sessionId}`,
  visitorCountry: 'visitor_country',
  exitIntent: store => `exit-intent:v2:${store}:checkout`,
  postOffer: sessionId => `post-offer:${sessionId}`,
  postOfferDeadline: sessionId => `post-offer-deadline:${sessionId}`,
  // How the payment page of a purchase from an app looked, for the page Stripe returns to.
  appCheckoutLook: sessionId => `app-checkout-look:${sessionId}`,
  // Written to both.
  purchaseCelebrated: sessionId => `purchase-celebrated:${sessionId}`,
};

// The browser's own storages, for what takes a `getStorage`. They may throw or give nothing.
const area = name => () => (typeof window === 'undefined' ? null : window[name]);
export const browserStorage = { session: area('sessionStorage'), local: area('localStorage') };

// `get` gives null when there is no value or the storage fails; `set` and `remove` do nothing
// then. With `memory`, every value is also kept in this page and read from there when the
// storage has none: what was saved lasts at least until the page is closed.
export function safeStorage(getStorage, { memory = false } = {}) {
  const kept = memory ? new Map() : null;
  return {
    get(key) {
      try { return getStorage()?.getItem(key) ?? kept?.get(key) ?? null; }
      catch { return kept?.get(key) ?? null; }
    },
    set(key, value) {
      const text = String(value);
      kept?.set(key, text);
      try { getStorage()?.setItem(key, text); } catch { /* blocked or full */ }
    },
    remove(key) {
      kept?.delete(key);
      try { getStorage()?.removeItem(key); } catch { /* blocked */ }
    },
  };
}

export const session = safeStorage(browserStorage.session);
export const local = safeStorage(browserStorage.local);
// The tab's storage, or this page's memory where it cannot be used.
export const sessionOrMemory = safeStorage(browserStorage.session, { memory: true });

// Presence and error reports share a random ID for this tab and market only.
export function presenceSessionId(subdomain) {
  const key = storageKeys.presence(subdomain);
  const stored = sessionOrMemory.get(key);
  if (/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(stored)) return stored;
  let id;
  try { id = globalThis.crypto?.randomUUID?.(); }
  catch { return; } // Keep reporting even if this browser cannot identify the tab.
  if (id) sessionOrMemory.set(key, id);
  return id;
}
