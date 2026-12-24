import { CHECKOUT_DEFAULTS, checkoutConfig, checkoutText } from '../shared/checkout-copy.js';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { describe, expect, it, vi } from 'vitest';
import { confirmCheckout } from '../src/storefront/confirm-checkout.js';
import { emailSuggestions } from '../src/storefront/CheckoutEmail.jsx';
import { EMAIL_MAX } from '../shared/limits.js';
import { buyerAmount } from '../shared/currencies.js';

const buyer = { name: ' Ana   Pérez ', email: ' ana@example.com ' };
const checkout = () => ({ currency: 'ars', total: { total: { minorUnitsAmount: 1699000 } }, updateIndividualName: vi.fn(async function () { return { type: 'success', session: this }; }), confirm: vi.fn().mockResolvedValue({ type: 'success' }) });
describe('Checkout confirmation', () => {
  it.each([{ email: buyer.email }, buyer])('confirms a main session with just an email, even when a quiz supplied a name', async contact => {
    const stripe = checkout();
    expect(await confirmCheckout(stripe, contact, { total: 1699000, currency: 'ARS' })).toEqual({ type: 'success' });
    expect(stripe.updateIndividualName).not.toHaveBeenCalled();
    expect(stripe.confirm).toHaveBeenCalledWith({ email: 'ana@example.com' });
  });
  it('confirms a legacy session only after the name is accepted', async () => {
    const stripe = checkout();
    expect(await confirmCheckout(stripe, buyer, { total: 1699000, currency: 'ARS', requireName: true })).toEqual({ type: 'success' });
    expect(stripe.updateIndividualName).toHaveBeenCalledWith('Ana Pérez');
    expect(stripe.confirm).toHaveBeenCalledWith({ email: 'ana@example.com' });
  });
  it('confirms whole ISK in Stripe units and rejects a mismatch, including post-purchase', async () => {
    for (const contact of [buyer, null]) {
      const stripe = { ...checkout(), currency: 'isk', email: buyer.email };
      const expected = { total: 500, currency: 'ISK' };
      for (const amount of [500, 49999, 50001]) {
        stripe.total.total.minorUnitsAmount = amount;
        expect((await confirmCheckout(stripe, contact, expected)).type).toBe('error');
      }
      expect(stripe.confirm).not.toHaveBeenCalled();
      stripe.total.total.minorUnitsAmount = 50000;
      expect((await confirmCheckout(stripe, contact, expected)).type).toBe('success');
      expect(stripe.confirm).toHaveBeenCalledOnce();
    }
  });
  it('blocks payment if the server price or currency changed', async () => {
    for (const expected of [{ total: 1, currency: 'ARS' }, { total: 1699000, currency: 'USD' }]) {
      const stripe = checkout();
      expect((await confirmCheckout(stripe, buyer, expected)).type).toBe('error');
      expect(stripe.confirm).not.toHaveBeenCalled();
    }
  });
  it('checks the latest session again after Stripe accepts the name', async () => {
    const stripe = checkout();
    stripe.updateIndividualName.mockResolvedValueOnce({ type: 'success', session: { ...stripe, currency: 'usd' } });
    expect((await confirmCheckout(stripe, buyer, { total: 1699000, currency: 'ARS', requireName: true })).error.message).toBe(CHECKOUT_DEFAULTS.changedError);
    expect(stripe.confirm).not.toHaveBeenCalled();
  });
  it('preserves Stripe validation errors and never confirms invalid personal details', async () => {
    const stripe = checkout();
    stripe.updateIndividualName.mockResolvedValue({ type: 'error', error: { message: 'Nombre inválido' } });
    expect((await confirmCheckout(stripe, buyer, { total: 1699000, currency: 'ARS', requireName: true })).error.message).toBe('Nombre inválido');
    expect(stripe.confirm).not.toHaveBeenCalled();
    expect((await confirmCheckout(checkout(), { ...buyer, name: '  ' }, { total: 1699000, currency: 'ARS', requireName: true })).type).toBe('error');
  });
  it('confirms a post-purchase session with the email Stripe already has, or asks for it', async () => {
    const known = { ...checkout(), email: 'ana@example.com' };
    expect(await confirmCheckout(known, null, { total: 1699000, currency: 'ARS' })).toEqual({ type: 'success' });
    expect(known.confirm).toHaveBeenCalledWith(undefined);
    expect(known.updateIndividualName).not.toHaveBeenCalled();

    for (const email of [null, '']) {
      const unknown = { ...checkout(), email };
      expect((await confirmCheckout(unknown, null, { total: 1699000, currency: 'ARS' })).type).toBe('error');
      expect(unknown.confirm).not.toHaveBeenCalled();
      await confirmCheckout(unknown, null, { total: 1699000, currency: 'ARS' }, ' ana@example.com ');
      expect(unknown.confirm).toHaveBeenCalledWith({ email: 'ana@example.com' });
    }
  });
  it('never resends the email of a session that has one when a wallet pays, and falls back to the wallet otherwise', async () => {
    const event = { expressPaymentType: 'google_pay', billingDetails: { email: ' wallet@example.com ' } };
    const known = { ...checkout(), email: 'ana@example.com' };
    await confirmCheckout(known, null, { total: 1699000, currency: 'ARS' }, '', CHECKOUT_DEFAULTS, { expressEvent: event });
    expect(known.confirm).toHaveBeenCalledExactlyOnceWith({ expressCheckoutConfirmEvent: event });

    const unknown = { ...checkout(), email: null };
    await confirmCheckout(unknown, null, { total: 1699000, currency: 'ARS' }, '', CHECKOUT_DEFAULTS, { expressEvent: event });
    expect(unknown.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'wallet@example.com', expressCheckoutConfirmEvent: event });
    const typed = { ...checkout(), email: null };
    await confirmCheckout(typed, null, { total: 1699000, currency: 'ARS' }, 'ana@example.com', CHECKOUT_DEFAULTS, { expressEvent: event });
    expect(typed.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com', expressCheckoutConfirmEvent: event });
  });
  it.each([' ', 'invalid@email', 'a'.repeat(EMAIL_MAX) + '@email.com'])('rejects invalid email addresses', async email => {
    const stripe = checkout();
    expect((await confirmCheckout(stripe, { email }, { total: 1699000, currency: 'ARS' })).type).toBe('error');
    expect(stripe.updateIndividualName).not.toHaveBeenCalled();
    expect(stripe.confirm).not.toHaveBeenCalled();
  });
  it('formats public prices without discarding cents or zero-decimal currencies', () => {
    // A buyer elsewhere pays whole amounts of their currency: those read without decimals.
    expect(buyerAmount(1699000, 'ARS')).toBe('$\u00a016.990');
    expect(buyerAmount(1699050, 'ARS')).toBe('$\u00a016.990,50');
    expect(buyerAmount(2700, 'USD')).toBe('$27.00');
    expect(buyerAmount(19990, 'CLP')).toBe('$19.990');
  });
});

describe('fixed checkout copy', () => {
  it('ignores all saved name labels and placeholders', () => {
    const resolve = checkout => checkoutConfig({ content: { checkout } });
    expect(resolve({ nameLabel: 'Surname *', namePlaceholder: 'Your surname' }))
      .toMatchObject({ nameLabel: 'Name *', namePlaceholder: 'Your name' });
    expect(resolve({ nameLabel: 'Surname', namePlaceholder: 'Ana' }))
      .toMatchObject({ nameLabel: 'Name *', namePlaceholder: 'Your name' });
    expect(resolve({ nameLabel: 'Nombre *' }).nameLabel).toBe('Name *');
  });
  it('keeps visibility options but ignores custom extras titles', () => {
    const view = { content: normalizeCheckout({ checkout: { upsellTitle: 'Extras', notifications: false } }) };
    expect(checkoutConfig(view)).toMatchObject({ upsellTitle: CHECKOUT_DEFAULTS.upsellTitle, notifications: false });
    // The checkout document keeps options only: a text sent with them is dropped.
    expect(normalizeCheckout({ checkout: { summaryTitle: 'Tu pedido', showExit: false } }).checkout).toEqual({ showExit: false });
    expect(checkoutText({ pay: 'Comprar por {importe}' }, 'pay', { importe: '$19 {importe}' })).toBe('Comprar por $19 {importe}');
  });
  it('uses configurable validation messages without allowing an altered price to be confirmed', async () => {
    const stripe = checkout();
    const copy = { ...CHECKOUT_DEFAULTS, changedError: 'Revisá el nuevo importe', emailError: 'Falta tu email', nameError: 'Falta tu nombre' };
    expect((await confirmCheckout(stripe, buyer, { total: 1, currency: 'ARS' }, '', copy)).error.message).toBe(copy.changedError);
    expect((await confirmCheckout(stripe, { ...buyer, name: '' }, { total: 1699000, currency: 'ARS', requireName: true }, '', copy)).error.message).toBe(copy.nameError);
    expect((await confirmCheckout(stripe, { ...buyer, email: '' }, { total: 1699000, currency: 'ARS' }, '', copy)).error.message).toBe(copy.emailError);
    expect(stripe.confirm).not.toHaveBeenCalled();
  });
});

describe('checkout email suggestions', () => {
  it('offers three shortcuts and completes only the domain being typed', () => {
    expect(emailSuggestions('Ana+compras').map(item => item.email)).toEqual([
      'Ana+compras@gmail.com', 'Ana+compras@hotmail.com', 'Ana+compras@outlook.com',
    ]);
    expect(emailSuggestions('Ana+compras@HOT')).toEqual([{ domain: 'hotmail.com', email: 'Ana+compras@hotmail.com' }]);
    expect(emailSuggestions('ana@i')[0].email).toBe('ana@icloud.com');
  });
  it('stays out of the way for empty, complete, malformed or unrelated addresses', () => {
    for (const value of ['', '@', 'ana@gmail.com', 'ana@miempresa', 'ana@@g', 'a b', 'x'.repeat(EMAIL_MAX - 2)]) {
      expect(emailSuggestions(value)).toEqual([]);
    }
  });
});
