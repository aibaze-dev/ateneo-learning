import { stripeAmount } from '../../shared/currencies.js';
import { CHECKOUT_DEFAULTS } from '../../shared/checkout-copy.js';

// Payment data stays inside Stripe Elements; only contact details reach this helper.
// Without `buyer` (post-purchase) the session already knows who pays; only a missing email is sent.
export async function confirmCheckout(checkout, buyer, expected, onInitiate, email = '', copy = CHECKOUT_DEFAULTS) {
  if (checkout.total.total.minorUnitsAmount !== stripeAmount(expected.total, expected.currency) || checkout.currency.toUpperCase() !== expected.currency.toUpperCase()) {
    return { type: 'error', error: { message: copy.changedError } };
  }
  if (!buyer) {
    if (!checkout.email && !email.trim()) return { type: 'error', error: { message: copy.emailError } };
    onInitiate();
    return checkout.confirm(checkout.email ? undefined : { email: email.trim() });
  }
  const name = buyer.name.trim().replace(/\s+/g, ' ');
  if (!name) return { type: 'error', error: { message: copy.nameError } };
  if (!buyer.email.trim()) return { type: 'error', error: { message: copy.emailError } };
  const named = await checkout.updateIndividualName(name);
  if (named.type === 'error') return named;
  onInitiate();
  return checkout.confirm({ email: buyer.email.trim() });
}
