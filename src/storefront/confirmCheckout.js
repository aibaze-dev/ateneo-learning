import { stripeAmount } from '../../shared/currencies.js';
import { CHECKOUT_DEFAULTS } from '../../shared/checkout-copy.js';

// Payment data stays inside Stripe Elements; only contact details reach this helper.
// Without `buyer` (post-purchase) the session already knows who pays; only a missing email is sent.
const sameCurrency = (a, b) => String(a ?? '').toUpperCase() === String(b ?? '').toUpperCase();

// Whether the session shows the buyer their own currency instead of the store's (Stripe's
// Adaptive Pricing; the buyer can switch back in the currency selector).
export const paysInOwnCurrency = (checkout, currency) => !sameCurrency(checkout.currency, currency);

// What the session charges in the store's currency. With the price converted for the buyer,
// that is the store's entry among the currencies offered, and the conversion starts from it.
export function storeAmount(checkout, currency) {
  if (!paysInOwnCurrency(checkout, currency)) return checkout.total.total.minorUnitsAmount;
  const options = checkout.currencyOptions ?? [];
  const shown = options.find(option => sameCurrency(option.currency, checkout.currency));
  if (!sameCurrency(shown?.currencyConversion?.sourceCurrency, currency)) return undefined;
  return options.find(option => sameCurrency(option.currency, currency))?.minorUnitsAmount;
}

export async function confirmCheckout(checkout, buyer, expected, onInitiate, email = '', copy = CHECKOUT_DEFAULTS) {
  if (storeAmount(checkout, expected.currency) !== stripeAmount(expected.total, expected.currency)) {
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
