import { postPurchaseStage } from '../../shared/post-purchase.js';
import { checkoutText } from '../../shared/checkout-copy.js';
import { popupOptions, postOptions } from '../../shared/purchase-copy.js';
import { defaultTexts, formatText } from '../../shared/locales/index.js';
import { session, storageKeys } from './storage.js';
// Steps of the post-purchase offer on the buyer's page (/post-purchase). Pure, so the rules can
// be tested.
//
// The page shows the offer at the best price the buyer unlocked (`offer.stage`, from the server):
// `offer`, the full price; `downsell`, the wheel's discount; `final`, the last one, which comes
// at 48 hours. Over it, a modal opens at the full price; a «No» closes it and the page
// shows the wheel, which stays there resting on the prize. Until it is spun, the modal comes back
// with the same wheel when the buyer returns to the tab or the mouse leaves the page. Once there
// is a discount the modal only opens to pay.

export const REOPEN_LIMITS = { visibility: 1, mouse: 2 };

export function postOfferDeadline(sessionId) {
  const deadline = Date.now() + 5 * 60_000;
  if (!sessionId) return deadline;
  const key = storageKeys.postOfferDeadline(sessionId);
  const saved = Number(session.get(key));
  if (Number.isSafeInteger(saved) && saved > 0 && saved <= deadline) return saved;
  // Blocked storage: the modal holds the deadline in memory while this page is open.
  session.set(key, String(deadline));
  return deadline;
}

export const initialFunnel = () => ({ reopens: { visibility: 0, mouse: 0 } });

export const unlockedStage = offer => offer.stage ?? 'offer';

// Whether the buyer still has a wheel to spin: the store set a discount and they have none yet.
export const canSpin = offer => unlockedStage(offer) === 'offer' && popupOptions(offer.content).postDownsell && Boolean(offer.downsellPrice);

// The step the modal opens on by itself, or null to leave the buyer with the page. Who comes from
// an email already said no to the full price: they find the wheel on the page.
export const openingStage = (offer, fromEmail = false) => unlockedStage(offer) === 'offer' && !fromEmail ? 'offer' : null;

// Recompute from this visit's delivery. An email sent before a spin, payment
// attempt or final discount can be opened on another device after any of them.
export function openingModal(offer, fromEmail = false) {
  const pay = Boolean(fromEmail && offer.resumePayment);
  const stage = openingStage(offer, fromEmail);
  return { open: pay || Boolean(stage), stage: stage ?? unlockedStage(offer), pay };
}

// Whether a trigger may open the modal again, on the wheel, and the funnel with the use counted.
export function claimReopen(offer, funnel, trigger) {
  const options = popupOptions(offer.content);
  if ((trigger === 'visibility' && !options.postOnReturn) || (trigger === 'mouse' && !options.postOnExit)) return null;
  if (!canSpin(offer) || funnel.reopens[trigger] >= REOPEN_LIMITS[trigger]) return null;
  return { ...funnel, reopens: { ...funnel.reopens, [trigger]: funnel.reopens[trigger] + 1 } };
}

// The tab-return and mouse reopen counts carry across loads of this purchase's page.
const memory = new Map();
export const funnelStore = {
  read(sessionId) {
    const fresh = initialFunnel();
    let counts;
    try { counts = JSON.parse(session.get(storageKeys.postOffer(sessionId)) || 'null')?.reopens; } catch { /* damaged record */ }
    // Nothing usable in the tab's storage: what this page counted.
    return { ...fresh, reopens: { ...fresh.reopens, ...(counts || memory.get(sessionId)) } };
  },
  write(sessionId, { reopens }) {
    memory.set(sessionId, reopens);
    session.set(storageKeys.postOffer(sessionId), JSON.stringify({ reopens }));
  },
};

export { postPurchaseStage };

// The page, dialog and payment summary share the same prices after local rounding.
export function postPurchaseAmounts(offer, stage, money) {
  const { price, percent, reference } = postPurchaseStage(offer, stage);
  const total = money.named?.(price) ?? money(price);
  const previous = reference > price ? (money.previous ? money.previous(reference, price) : money(reference)) : null;
  // Only advertise a saving when the buyer can see both sides of the comparison.
  const savings = previous && money.minus && postOptions(offer.content).showDiscount
    ? formatText(defaultTexts('checkout', offer.content?.language).savings, { importe: money.minus(reference, price) })
    : null;
  return { percent, total, previous, savings };
}

// The form-opening action is shared by the dialog, page and mobile bar.
export function postPurchaseCta(copy, stage) {
  return stage === 'final' ? copy.finalCtaText : stage === 'downsell' ? copy.downsellCtaText : copy.ctaText;
}

// The dialog and wheel show the total separately. Only mention a visible discount.
export function quickPurchaseCta(quick, labels, hasDiscount) {
  if (quick.busy || quick.pending) return quick.label;
  return hasDiscount ? labels.quickBuyDiscount : labels.quickBuy;
}

export function quickCardLabel(copy, totalLabel, card) {
  const amount = checkoutText(copy, 'pay', { importe: totalLabel });
  return amount + ' · ' + card.brand.toUpperCase() + ' •••• ' + card.last4;
}

// How far the wheel turns, in degrees, for the pointer at the top to end on slice `index`.
// `random` (0 to 1) moves the stop inside the slice, never past its edges.
export const WHEEL_TURNS = 6;
export function wheelRotation(index, count, random = Math.random()) {
  const slice = 360 / count;
  return WHEEL_TURNS * 360 - (index * slice + slice / 2) + (random * 2 - 1) * slice * .2;
}
