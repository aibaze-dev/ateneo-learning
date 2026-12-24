// @vitest-environment happy-dom
import { act, createElement, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';

const start = vi.fn();
const viewed = vi.fn(async () => {});
const confirm = vi.fn(async () => ({ type: 'success' }));
const buyer = { email: 'ana@example.com', name: 'Ana' };
const checkout = { currency: 'usd', email: buyer.email, total: { total: { minorUnitsAmount: 2820 } }, confirm };
let express;
vi.mock('convex/react', () => ({
  useAction: () => start,
  useMutation: ref => getFunctionName(ref) === 'post_purchase:viewed' ? viewed : undefined,
  useQuery: () => undefined,
}));
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }) => children,
  useCheckoutElements: () => ({ type: 'success', checkout }),
  ExpressCheckoutElement: props => {
    express = props;
    useEffect(() => { props.onReady({ availablePaymentMethods: { link: true } }); }, []);
    return createElement('div', { id: 'wallet' });
  },
  PaymentElement: ({ onReady }) => {
    useEffect(() => { onReady(); }, []);
    return createElement('input', { id: 'stripe-field' });
  },
}));

vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
const { default: PostPurchaseOffer } = await import('../src/storefront/PostPurchasePage.jsx');
vi.unstubAllEnvs();
const offer = {
  content: { language: 'en' }, name: 'Course', description: 'A guide', currency: 'USD', price: 4700,
  downsellPercent: 30, downsellPrice: 3290, finalPercent: 40, finalPrice: 2820,
};
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  start.mockResolvedValue({ sessionId: 'cs_test_2', clientSecret: 'secret', currency: 'USD', total: 2820 });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (changes = {}, test = false) => act(async () => {
  root.render(createElement(StrictMode, null, createElement(PostPurchaseOffer, {
    ready: true, fromEmail: true, test, pixelIds: [], sessionId: 'cs_test_1', via: 'path', offer: { ...offer, ...changes },
  })));
});

it('waits for visibility before opening the latest unlocked checkout and only confirms on submit', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await render({ resumePayment: true, buyer, stage: 'downsell' });
  await render({ resumePayment: true, buyer, stage: 'final' });
  expect(viewed).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(viewed).toHaveBeenCalledExactlyOnceWith({ sessionId: 'cs_test_1' });
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][0]).toMatchObject({ parentSessionId: 'cs_test_1', fromEmail: true, downsell: true, finalDownsell: true });
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain('Ana · ana@example.com');
  expect(dialog.textContent).toContain('28.20');
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => dialog.querySelector('.checkout-pay').click());
  expect(confirm).toHaveBeenCalledOnce();
  // The wallets sit above the form, as in the main checkout, and pay with the session's own email.
  const wallet = dialog.querySelector('#wallet');
  expect(wallet.compareDocumentPosition(dialog.querySelector('#stripe-field')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(wallet.parentElement.hasAttribute('inert')).toBe(false);
  const event = { expressPaymentType: 'link', billingDetails: { email: 'other@example.com' }, paymentFailed: vi.fn() };
  await act(async () => express.onConfirm(event));
  expect(confirm).toHaveBeenLastCalledWith({ expressCheckoutConfirmEvent: event });
  expect(event.paymentFailed).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
});

it('does not start a checkout for a first visit to the wheel', async () => {
  await render();
  expect(viewed).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('never records preview views or creates a payment from a preview', async () => {
  await render({ resumePayment: true, buyer, stage: 'final' }, true);
  expect(viewed).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});
