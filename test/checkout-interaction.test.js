// @vitest-environment happy-dom
import { act, createElement, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { shownCheckout } from '../shared/checkout-content.js';
import { checkoutConfig } from '../shared/checkout-copy.js';

const reportBuyerError = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/sentry.js', () => ({ reportBuyerError }));
const start = vi.fn();
const update = vi.fn();
const save = vi.fn(async () => {});
const session = total => ({ currency: 'usd', total: { total: { minorUnitsAmount: total } } });
let checkout;
vi.mock('convex/react', () => ({
  useAction: ref => ({ 'checkout:start': start, 'checkout:updateExtras': update })[getFunctionName(ref)],
  useMutation: () => save, useQuery: () => undefined,
}));
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }) => children,
  useCheckoutElements: () => ({ type: 'success', checkout }),
  // An uncontrolled field loses its value on remount, just like the Stripe iframe.
  PaymentElement: ({ onReady }) => {
    useEffect(() => { onReady(); }, []);
    return createElement('input', { id: 'stripe-field' });
  },
}));

vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
const { CheckoutView } = await import('../src/storefront/CheckoutPages.jsx');
const { SessionPayment } = await import('../src/storefront/CheckoutPayment.jsx');
vi.unstubAllEnvs();
const view = {
  subdomain: 'fixture',
  store: { name: 'Tienda', language: 'es', currency: 'usd' },
  content: shownCheckout({ checkout: { showExit: false, notifications: false } }, 'es'),
  offer: {
    main: { productId: 'book', name: 'Guía', price: 2700 }, bonuses: [],
    upsells: [{ productId: 'extra', name: 'Audio', price: 900 }],
  },
};
const first = { sessionId: 'cs_test_1', clientSecret: 'secret_1', currency: 'USD', total: 2700 };
const find = selector => document.querySelector(selector);
const click = selector => act(async () => find(selector).click());
const retry = () => act(async () => {
  const button = [...document.querySelectorAll('button')].find(el => el.textContent === checkoutConfig(view).retry);
  button.click();
});
const submit = () => find('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const extra = '.checkout-extra-button';
const pay = '.checkout-pay';
let root;

beforeEach(() => {
  reportBuyerError.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  start.mockReset().mockResolvedValue(first);
  update.mockReset().mockResolvedValue({ total: 3600, currency: 'USD' });
  checkout = {
    ...session(2700),
    runServerUpdate: vi.fn(async callback => {
      const result = await callback();
      Object.assign(checkout, session(result.total));
      return { type: 'success', session: session(result.total) };
    }),
    updateIndividualName: vi.fn(async () => ({ type: 'success', session: checkout })),
    confirm: vi.fn(async () => ({ type: 'success' })),
  };
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderCheckout(currentView) {
  await act(async () => root.render(createElement(StrictMode, null, createElement(MemoryRouter, null,
    createElement(CheckoutView, { view: currentView, via: 'path', initialBuyer: { email: 'ana@example.com', name: 'Ana' } })))));
}

async function open(currentView = view) {
  await renderCheckout(currentView);
  await act(async () => vi.advanceTimersByTimeAsync(300));
}

it('can pay the main offer without extras or a cart refresh', async () => {
  await open({ ...view, offer: { ...view.offer, upsells: [] } });
  expect(find(extra)).toBeNull();
  expect(find(pay).disabled).toBe(false);
  await click(pay);
  expect(start).toHaveBeenCalledOnce();
  expect(checkout.runServerUpdate).not.toHaveBeenCalled();
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
});

it.each([
  ['downsell', true],
  ['post-purchase', false],
])('can pay an existing %s session without starting or editing an order', async (_, askContact) => {
  const buyer = { email: 'ana@example.com', name: 'Ana' };
  Object.assign(checkout, session(1890), { email: askContact ? null : buyer.email });
  await act(async () => root.render(createElement(SessionPayment, {
    ...first, total: 1890, totalLabel: '$18.90', askContact, initialBuyer: askContact ? buyer : undefined,
  })));
  expect(Boolean(find('input[name=email]'))).toBe(askContact);
  expect(find(pay).disabled).toBe(false);
  await click(pay);
  expect(start).not.toHaveBeenCalled();
  expect(checkout.runServerUpdate).not.toHaveBeenCalled();
  expect(checkout.updateIndividualName).toHaveBeenCalledTimes(askContact ? 1 : 0);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith(askContact ? { email: buyer.email } : undefined);
});

it('keeps the same card field, serializes rapid changes and blocks submit until the final total', async () => {
  await open();
  const field = find('#stripe-field');
  field.value = 'entered';
  const add = Promise.withResolvers();
  const remove = Promise.withResolvers();
  update.mockReturnValueOnce(add.promise).mockReturnValueOnce(remove.promise);
  await click(extra);
  expect(find(pay).textContent).toContain('36.00');
  await click(extra);
  expect(find(pay).textContent).toContain('27.00');
  expect(update).toHaveBeenCalledOnce();
  expect(find(pay).disabled).toBe(true);
  await act(async () => { submit(); add.resolve({ total: 3600, currency: 'USD' }); });
  expect(find(pay).disabled).toBe(true);
  expect(update.mock.calls.map(([args]) => args.upsellProductIds)).toEqual([['extra'], []]);
  await act(async () => { submit(); remove.resolve({ total: 2700, currency: 'USD' }); });
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find(pay).disabled).toBe(false);
  expect(start).toHaveBeenCalledOnce();
  expect(find('#stripe-field')).toBe(field);
  expect(field.value).toBe('entered');
});

it('requires a successful refresh after a failed update and ignores a double submit', async () => {
  await open();
  update.mockRejectedValueOnce(new Error('offline'));
  await click(extra);
  expect(find(pay).disabled).toBe(true);
  expect(find('form [role="alert"]')).toBeTruthy();
  await act(async () => { submit(); });
  expect(checkout.confirm).not.toHaveBeenCalled();
  await retry();
  expect(find(pay).disabled).toBe(false);
  expect(update).toHaveBeenCalledTimes(2);
  const confirm = Promise.withResolvers();
  checkout.confirm.mockReturnValueOnce(confirm.promise);
  await act(async () => { submit(); submit(); });
  expect(checkout.confirm).toHaveBeenCalledOnce();
  expect(checkout.confirm).toHaveBeenCalledWith({ email: 'ana@example.com' });
  expect(find(extra).disabled).toBe(true);
  expect(find(pay).disabled).toBe(true);
  await act(async () => { confirm.resolve({ type: 'error', error: { message: 'Rechazada' } }); });
  expect(find('form [role="alert"]').textContent).toContain('Rechazada');
  expect(find(extra).disabled).toBe(false);
});

it('waits for the cart selected while Stripe was loading', async () => {
  const loading = Promise.withResolvers();
  start.mockReturnValueOnce(loading.promise);
  await open();
  await click(extra);
  await act(async () => { loading.resolve(first); await vi.advanceTimersByTimeAsync(300); });
  expect(start).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    sessionId: first.sessionId, attemptId: start.mock.calls[0][0].attemptId, upsellProductIds: ['extra'],
  });
  expect(find(pay).disabled).toBe(false);
});

it('retries a failed session with the same attempt when the cart has not changed', async () => {
  start.mockRejectedValueOnce(new Error('offline'));
  await open();
  expect(reportBuyerError).toHaveBeenCalledExactlyOnceWith('checkout-session', expect.any(Error));
  expect(find(pay).disabled).toBe(true);
  await retry();
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(start.mock.calls[1][0]).toMatchObject({ attemptId: start.mock.calls[0][0].attemptId, retry: true });
  expect(find(pay).disabled).toBe(false);
});

it('can remove an unavailable extra after the initial session failed to open', async () => {
  start.mockImplementation(async ({ upsellProductIds }) => {
    if (upsellProductIds.length) throw new Error('Extra no disponible');
    return first;
  });
  await renderCheckout(view);
  await click(extra);
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(start.mock.calls[0][0].upsellProductIds).toEqual(['extra']);
  expect(find(pay).disabled).toBe(true);
  await click(extra);
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(start.mock.calls[1][0].upsellProductIds).toEqual([]);
  expect(start.mock.calls[1][0].attemptId).not.toBe(start.mock.calls[0][0].attemptId);
  expect(find(pay).disabled).toBe(false);
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledOnce();
});

it('keeps payment unavailable when Stripe returns an outdated total', async () => {
  await open();
  checkout.runServerUpdate.mockImplementationOnce(async callback => {
    await callback();
    return { type: 'success', session: session(2700) };
  });
  await click(extra);
  expect(find(pay).disabled).toBe(true);
  expect(find('form [role="alert"]')).toBeTruthy();
  await act(async () => { submit(); });
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('hides email suggestions on Escape and uses the selected address without submitting', async () => {
  await open();
  const email = find('input[name=email]');
  const typeEmail = value => act(async () => {
    email.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(email, value);
    email.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await typeEmail('ana');
  const gmail = 'button[aria-label="ana@gmail.com"]';
  expect(find(gmail)).toBeTruthy();
  await act(async () => { email.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(find(gmail)).toBeNull();
  expect(email.value).toBe('ana');
  await typeEmail('ana@Ho');
  expect(find(gmail)).toBeNull();
  await click('button[aria-label="ana@hotmail.com"]');
  expect(email.value).toBe('ana@hotmail.com');
  expect(checkout.confirm).not.toHaveBeenCalled();
  await act(async () => { submit(); });
  expect(checkout.confirm).toHaveBeenCalledWith({ email: 'ana@hotmail.com' });
});

it('opens a returned cart with the selected extras and shares the pending attempt across tabs', async () => {
  const storage = new Map();
  vi.stubGlobal('localStorage', { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
  const cartReturn = { token: crypto.randomUUID(), view: { ended: true, upsellProductIds: ['extra'] } };
  const buyer = { email: 'buyer@example.com', name: 'Ana' };
  const tab = async (key, requests) => {
    await act(async () => root.render(createElement(MemoryRouter, { key },
      createElement(CheckoutView, { view, via: 'path', initialBuyer: buyer, cartReturn }))));
    await act(async () => vi.advanceTimersByTimeAsync(300));
    await act(async () => { await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(requests)); });
  };
  await tab('one', 1);
  expect(find(extra).getAttribute('aria-pressed')).toBe('true');
  expect(find('input[name="name"]').value).toBe('Ana');
  expect(document.body.textContent).toContain('Esta promoción terminó.');
  const firstCall = start.mock.calls[0][0];
  expect(firstCall).toMatchObject({ returnToken: cartReturn.token, upsellProductIds: ['extra'] });
  expect(firstCall).not.toHaveProperty('quizToken');
  await tab('two', 2);
  expect(start.mock.calls[1][0].attemptId).toBe(firstCall.attemptId);
  await click(extra);
  expect(find(extra).getAttribute('aria-pressed')).toBe('false');

  // Even when it was rejected earlier than the normal deadline.
  start.mockRejectedValueOnce({ data: { code: 'return_attempt_ended' } });
  await tab('three', 4);
  expect(start.mock.calls[2][0].attemptId).toBe(firstCall.attemptId);
  expect(start.mock.calls[3][0].attemptId).not.toBe(firstCall.attemptId);
});

it('reports technical confirmation failures without passing Stripe details or normal declines', async () => {
  await open();
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { type: 'card_error', message: 'Declined' } });
  await click(pay);
  expect(reportBuyerError).not.toHaveBeenCalled();
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { type: 'api_error', message: 'Sensitive details' } });
  await click(pay);
  expect(reportBuyerError).toHaveBeenCalledExactlyOnceWith('stripe-confirm', expect.any(Error));
  expect(reportBuyerError.mock.calls[0][1].message).toBe('');
});
