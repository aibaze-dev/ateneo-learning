import { stripeAmount } from '../../shared/currencies.js';
import { EMAIL_MAX, EMAIL_PATTERN } from '../../shared/limits.js';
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
  const contact = (buyer ? buyer.email : checkout.email || email).trim();
  if (contact.length > EMAIL_MAX || !EMAIL_PATTERN.test(contact)) return invalid('email', copy.emailError);
  // Downsell and legacy sessions still need a name. Never send a hidden quiz name to Stripe.
  if (buyer && expected.requireName) {
    const name = buyer.name?.trim().replace(/\s+/g, ' ');
    if (!name) return invalid('name', copy.nameError);
    onStep?.('update_name');
    const named = await checkout.updateIndividualName(name);
    if (named.type === 'error') return named;
    if (!matchesCheckout(named.session, expected)) return invalid('changed', copy.changedError);
  }
  if (beforeConfirm && !(await beforeConfirm())) return invalid('pending', copy.confirmError);
  if (!matchesCheckout(checkout, expected)) return invalid('changed', copy.changedError);
  onStep?.('confirm');
  return checkout.confirm(!buyer && checkout.email ? undefined : { email: contact });
}
