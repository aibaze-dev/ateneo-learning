import { DAY_MS } from './analytics.js';

const HOUR_MS = DAY_MS / 24;
const PAYMENT_HELP_MS = 40 * 60_000;
export const DECLINE_HELP_MS = 10 * 60_000;

// Prevent back-to-back cart sends when a webhook arrives just before another step.
export const CART_EMAIL_GAP_MS = 40 * 60_000;
export const POST_EMAIL_GAP_MS = HOUR_MS;
export const ATTRIBUTION_WINDOW_MS = 7 * DAY_MS;

// IDs travel in scheduled jobs, saved copies and reports. Their position here only
// determines the display order. Delays start at checkout for cart, at payment for post.
export const CART_STEPS = /** @type {const} */ ([
  { step: 1, delayMs: PAYMENT_HELP_MS, fallback: 'subject', label: '10 o 40 min', promotion: false },
  { step: 4, delayMs: 6 * HOUR_MS, fallback: 'motivation', label: '6 h', promotion: false },
  { step: 2, delayMs: DAY_MS, fallback: 'questions', label: '24 h', promotion: false },
  { step: 5, delayMs: 3 * DAY_MS, fallback: 'benefits', label: '72 h', promotion: true },
  { step: 3, delayMs: 7 * DAY_MS, fallback: 'last', label: '7 días', promotion: true },
]);
export const POST_STEPS = /** @type {const} */ ([
  { step: 3, delayMs: 12 * HOUR_MS, fallback: 'extra', label: '12 h', unlockFinal: false },
  { step: 1, delayMs: DAY_MS, fallback: null, label: '24 h', unlockFinal: false },
  { step: 2, delayMs: 2 * DAY_MS, fallback: null, label: '48 h', unlockFinal: true },
  { step: 4, delayMs: 5 * DAY_MS, fallback: 'last', label: '5 días', unlockFinal: false },
]);
// Relative to the abandoned child's checkout. Never scheduled on the first payment.
export const POST_HELP_STEP = /** @type {const} */ ({
  step: 5, delayMs: PAYMENT_HELP_MS, fallback: 'help', label: 'Ayuda de pago', conditional: true, unlockFinal: false,
});

export function emailSteps(flow) {
  if (flow === 'cart') return CART_STEPS;
  if (flow === 'post') return [...POST_STEPS, POST_HELP_STEP];
  return [];
}

export function emailStep(flow, step) {
  return emailSteps(flow).find(item => item.step === step);
}

/** @param {number} startAt */
export function emailSchedule(flow, startAt) {
  if (!Number.isFinite(startAt)) return [];
  const steps = flow === 'cart' ? CART_STEPS : flow === 'post' ? POST_STEPS : [];
  return steps.map(({ step, delayMs }) => ({ step, dueAt: startAt + delayMs }));
}

// Read only what was planned. Before absolute schedules, carts had IDs 1 and 2
// (then also 3), post had 1 and 2. Never fill holes from today's calendar.
/** @returns {ReturnType<typeof emailSchedule>} */
export function plannedEmails(flow, order) {
  if (flow === 'cart' && order.recoverySchedule) return order.recoverySchedule;
  if (flow === 'post' && order.postSchedule) return order.postSchedule;
  const startAt = flow === 'cart' ? order.recoveryStartedAt : order.postEmailsStartedAt;
  const lastId = flow === 'cart' ? order.recoverySteps ?? 2 : 2;
  if (![1, 2, 3].includes(lastId)) return [];
  return emailSchedule(flow, startAt).filter(({ step }) => step <= lastId);
}

// Only the original pair of cart jobs omitted the step. Preserve their historical
// 12 h disambiguation independently of the spacing of new sends.
export function legacyCartStep(order, now) {
  if (order.recoverySchedule || !Number.isFinite(now)) return null;
  const step = now - order.recoveryStartedAt < 12 * HOUR_MS ? 1 : 2;
  return plannedEmails('cart', order).some(job => job.step === step) ? step : null;
}
