import { stripeAmount } from '../../shared/currencies.js';
import { EMAIL_MAX, EMAIL_PATTERN } from '../../shared/limits.js';
import { CHECKOUT_DEFAULTS } from '../../shared/checkout-copy.js';

export function matchesCheckout(session, expected) {
  return session?.currency?.toUpperCase() === expected.currency.toUpperCase() &&
    session.total?.total?.minorUnitsAmount === stripeAmount(expected.total, expected.currency);
}

// Local checks are separate from unclassified errors returned by Stripe.
const invalid = (reason, message) => ({ type: 'error', localError: reason, error: { message } });

// Stripe handles payment details. Pass the wallet event through to Stripe without storing it.
// Without `buyer` (post-purchase) the session already knows who pays; only a missing email is sent.
export async function confirmCheckout(checkout, buyer, expected, email = '', copy = CHECKOUT_DEFAULTS, { onStep, beforeConfirm, expressEvent, savePaymentMethod } = {}) {
  if (!matchesCheckout(checkout, expected)) {
    return invalid('changed', copy.changedError);
  }
  // Only an empty field can fall back to the wallet. Never replace an explicit delivery address.
  const contact = buyer
    ? buyer.email.trim() || expressEvent?.billingDetails?.email?.trim() || ''
    : (checkout.email || email).trim() || expressEvent?.billingDetails?.email?.trim() || '';
  if (contact.length > EMAIL_MAX || !EMAIL_PATTERN.test(contact)) return invalid('email', copy.emailError);
  // Only a session opened by an older form still needs a name. Never send a hidden quiz name to Stripe.
  if (buyer && expected.requireName) {
    const name = buyer.name?.trim().replace(/\s+/g, ' ');
    if (!name) return invalid('name', copy.nameError);
    onStep?.('update_name');
    const named = await checkout.updateIndividualName(name);
    if (named.type === 'error') return named;
    if (!matchesCheckout(named.session, expected)) return invalid('changed', copy.changedError);
  }
  if (beforeConfirm) {
    const decision = await beforeConfirm(contact);
    if (!decision) return invalid('pending', copy.confirmError);
    if (decision === 'without_saving') savePaymentMethod = false;
  }
  if (!matchesCheckout(checkout, expected)) return invalid('changed', copy.changedError);
  onStep?.('confirm');
  // A session that already has its email is confirmed without sending another, wallet included.
  const known = !buyer && checkout.email;
  if (expressEvent) return checkout.confirm({ ...(!known && { email: contact }), expressCheckoutConfirmEvent: expressEvent });
  if (buyer && savePaymentMethod !== undefined) {
    const result = await checkout.confirm({ email: contact, savePaymentMethod, ...(savePaymentMethod && { redirect: 'if_required' }) });
    return { ...result, savePaymentMethod };
  }
  return checkout.confirm(known ? undefined : { email: contact });
}
