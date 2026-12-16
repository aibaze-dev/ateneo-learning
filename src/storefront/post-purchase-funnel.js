import { popupOptions } from '../../shared/purchase-copy.js';
import { session, storageKeys } from './storage.js';
// Steps of the post-purchase offer on the buyer's page (/post-purchase). Pure, so the rules can
// be tested.
//
// The page shows the offer at the best price the buyer unlocked (`offer.stage`, from the server):
// `offer`, the full price; `downsell`, the wheel's discount; `final`, the last one, which comes
// with the second email. Over it, a modal opens once at the full price and a «No» turns it into
// the wheel. Whoever closes it without spinning finds the wheel on the page, and the modal comes
// back on it when they return to the tab or the mouse leaves the page. Once there is a discount
// the modal only opens to pay.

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
// an email already said no to the full price: they go to the wheel.
export function openingStage(offer, fromEmail = false) {
  if (unlockedStage(offer) !== 'offer') return null;
  if (!fromEmail) return 'offer';
  return canSpin(offer) ? 'wheel' : null;
}

// What a «No» on `stage` leads to, or null to close the modal.
export const afterDecline = (offer, stage) => stage === 'offer' && canSpin(offer) ? 'wheel' : null;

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

// Price, discount and title of each step of the post-purchase offer.
export function postPurchaseStage(offer, stage) {
  if (stage === 'final') return { price: offer.finalPrice, percent: offer.finalPercent };
  if (stage === 'downsell') return { price: offer.downsellPrice, percent: offer.downsellPercent };
  return { price: offer.price, percent: 0 };
}

// How far the wheel turns, in degrees, for the pointer at the top to end on slice `index`.
// `random` (0 to 1) moves the stop inside the slice, never past its edges.
export const WHEEL_TURNS = 6;
export function wheelRotation(index, count, random = Math.random()) {
  const slice = 360 / count;
  return WHEEL_TURNS * 360 - (index * slice + slice / 2) + (random * 2 - 1) * slice * .2;
}
