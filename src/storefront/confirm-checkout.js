import { stripeAmount } from '../../shared/currencies.js';
import { CHECKOUT_DEFAULTS } from '../../shared/checkout-copy.js';

export function matchesCheckout(session, expected) {
  return session?.currency?.toUpperCase() === expected.currency.toUpperCase() &&
    session.total?.total?.minorUnitsAmount === stripeAmount(expected.total, expected.currency);
}

// Local checks are separate from unclassified errors returned by Stripe.
const invalid = (reason, message) => ({ type: 'error', localError: reason, error: { message } });

// Payment data stays inside Stripe Elements; only contact details reach this helper.
// Without `buyer` (post-purchase) the session already knows who pays; only a missing email is sent.
export async function confirmCheckout(checkout, buyer, expected, email = '', copy = CHECKOUT_DEFAULTS, onStep, beforeConfirm) {
  if (!matchesCheckout(checkout, expected)) {
    return invalid('changed', copy.changedError);
  }
  async function confirm(params) {
    if (beforeConfirm && !(await beforeConfirm())) return invalid('pending', copy.confirmError);
    onStep?.('confirm');
    return checkout.confirm(params);
  }
  if (!buyer) {
    if (!checkout.email && !email.trim()) return invalid('email', copy.emailError);
    return confirm(checkout.email ? undefined : { email: email.trim() });
  }
  const name = buyer.name.trim().replace(/\s+/g, ' ');
  if (!name) return invalid('name', copy.nameError);
  if (!buyer.email.trim()) return invalid('email', copy.emailError);
  onStep?.('update_name');
  const named = await checkout.updateIndividualName(name);
  if (named.type === 'error') return named;
  // The async name update returns Stripe's latest session, which can differ from the render.
  if (!matchesCheckout(named.session, expected)) return invalid('changed', copy.changedError);
  return confirm({ email: buyer.email.trim() });
}
