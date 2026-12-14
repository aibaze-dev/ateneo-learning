import { storefrontCopy } from '../../shared/storefront-copy.js';
import { offerTotals } from './offer-totals.js';
import { checkoutConfig, checkoutText } from '../../shared/checkout-copy.js';
import { session, storageKeys } from './storage.js';
// Exit-intent popup of the checkout: copy and trigger rule.
// Every sentence comes from the offer the visitor is looking at;
// nothing here states a price, discount, guarantee or deadline the store did not set.

export function exitIntentCopy(view, money) {
  const { offer, content } = view;
  const { reference, savings } = offerTotals(offer);
  const guarantee = content.guarantee?.enabled !== false && Boolean(content.guarantee?.text);
  const copy = checkoutConfig(view);
  const t = (key, values) => checkoutText(copy, key, values);
  return {
    emoji: copy.exitEmoji, title: copy.exitTitle, intro: t('exitIntro', { producto: offer.main.name }),
    bullets: [copy.exitAccess,
      offer.bonuses.length === 1 && t('exitOneBonus', { bono: offer.bonuses[0].name }),
      offer.bonuses.length > 1 && t('exitBonuses', { cantidad: offer.bonuses.length }),
      // The same figure the checkout shows: the difference of the two prices as they are written.
      savings > 0 && t('exitSavings', { importe: money.minus?.(reference, offer.main.price) ?? money(savings), porcentaje: Math.round(savings / reference * 100) }),
      copy.exitSinglePayment, copy.exitSecure,
    ].filter(Boolean).slice(0, 4),
    button: copy.exitButton,
    discountButton: storefrontCopy(view.store?.language).discountButton,
    closing: !guarantee ? copy.exitClosing : content.guarantee.days ? t('exitGuaranteeDays', { dias: content.guarantee.days }) : copy.exitGuarantee,
  };
}

// True only when a mouse pointer really left the document through one of its edges.
// Moving between elements or into an embedded frame has a related target or stays inside
// the viewport; touch and pen never count.
export function leftDocument(event, viewport) {
  if (event.pointerType !== 'mouse' || event.relatedTarget) return false;
  return event.clientX <= 0 || event.clientY <= 0 || event.clientX >= viewport.innerWidth || event.clientY >= viewport.innerHeight;
}

// One cooldown per scope, kept while the visitor moves between pages.
// Ignored events neither postpone the next opportunity nor schedule an opening.
const lastShownAt = new Map();
export function claimExitIntent(scope, now = performance.now()) {
  const previous = lastShownAt.get(scope);
  if (previous !== undefined && now - previous < 10_000) return false;
  lastShownAt.set(scope, now);
  return true;
}

// The popup shows up to twice per tab in each store.
const MAX_PER_SESSION = 2;
const sessionCounts = new Map();
const sessionKey = storageKeys.exitIntent;
// The larger of what this page counted and what the tab saved: a blocked storage counts in memory.
const sessionCount = key => Math.max(sessionCounts.get(key) ?? 0, Number(session.get(key)) || 0);
export function canShowExit(store) {
  return sessionCount(sessionKey(store)) < MAX_PER_SESSION;
}
export function claimSessionExit(store) {
  if (!canShowExit(store)) return false;
  const key = sessionKey(store);
  const count = sessionCount(key) + 1;
  sessionCounts.set(key, count);
  session.set(key, String(count));
  return true;
}

// Calls `onBack` the first time the visitor goes back, keeping them on the page. It adds a
// second history entry for the same address, so the first "back" lands on it. Browsers skip
// entries added before any interaction, so the entry waits for the first tap, click or key.
// Returns the cleanup.
const ACTIVATION_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown'];
export function watchBackIntent(win, onBack) {
  let guarded = false;
  const stopWaiting = () => ACTIVATION_EVENTS.forEach(name => win.removeEventListener(name, guard, true));
  function guard() {
    if (guarded || win.navigator.userActivation?.hasBeenActive === false) return;
    guarded = true;
    stopWaiting();
    // Reloads and React effect remounts reuse the guard already at this location.
    if (!win.history.state?.offerExitGuard) {
      win.history.pushState({ ...win.history.state, offerExitGuard: true }, '');
    }
  }
  const onPop = () => {
    if (!guarded) return;
    win.removeEventListener('popstate', onPop);
    onBack();
  };
  ACTIVATION_EVENTS.forEach(name => win.addEventListener(name, guard, true));
  win.addEventListener('popstate', onPop);
  guard();
  return () => { stopWaiting(); win.removeEventListener('popstate', onPop); };
}
