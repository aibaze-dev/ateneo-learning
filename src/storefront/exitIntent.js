import { storefrontCopy } from '../../shared/storefront-copy.js';
import { checkoutConfig, checkoutText } from '../../shared/checkout-copy.js';
// Exit-intent popup of the checkout: copy and trigger rule.
// Every sentence comes from the offer the visitor is looking at;
// nothing here states a price, discount, guarantee or deadline the store did not set.

export function exitIntentCopy(view, money) {
  const { offer, content } = view;
  const bonusValue = offer.bonuses.reduce((total, bonus) => total + (bonus.referenceValue || 0), 0);
  const reference = Math.max(offer.main.price, offer.main.compareAtPrice || 0) + bonusValue;
  const savings = reference - offer.main.price;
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
const sessionKey = store => `exit-intent:v2:${store}:checkout`;
function sessionCount(key) {
  const fallback = sessionCounts.get(key) ?? 0;
  try { return Math.max(fallback, Number(sessionStorage.getItem(key)) || 0); }
  catch { return fallback; }
}
export function canShowExit(store) {
  return sessionCount(sessionKey(store)) < MAX_PER_SESSION;
}
export function claimSessionExit(store) {
  if (!canShowExit(store)) return false;
  const key = sessionKey(store);
  const count = sessionCount(key) + 1;
  sessionCounts.set(key, count);
  try { sessionStorage.setItem(key, String(count)); } catch { /* Use memory in this tab. */ }
  return true;
}
