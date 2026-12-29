// @vitest-environment happy-dom
import { act, createElement, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';

const start = vi.fn();
const previewCard = vi.fn();
const authorize = vi.fn();
const outcome = vi.fn();
const confirmCard = vi.fn();
const onPaid = vi.fn();
let sdkTotal;
const cardActions = {
  getSession: () => ({ currency: 'usd', total: { total: { minorUnitsAmount: sdkTotal } } }),
  confirm: confirmCard,
};
const checkPrice = vi.fn(async () => true);
const viewed = vi.fn(async () => {});
const confirm = vi.fn(async () => ({ type: 'success' }));
const buyer = { email: 'ana@example.com', name: 'Ana' };
const checkout = { currency: 'usd', email: buyer.email, total: { total: { minorUnitsAmount: 2820 } }, confirm };
let express;
vi.mock('convex/react', () => ({
  useAction: ref => ({
    'quick_checkout:preview': previewCard, 'quick_checkout:authorize': authorize,
    'quick_checkout:outcome': outcome,
  })[getFunctionName(ref)] ?? start,
  useMutation: ref => getFunctionName(ref) === 'post_purchase:viewed' ? viewed : checkPrice,
  useQuery: () => undefined,
}));
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: () => Promise.resolve({
  initCheckoutElementsSdk: () => ({ loadActions: async () => ({ type: 'success', actions: cardActions }) }),
}) }));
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
const { cardReturn, forgetCardVisit } = await import('../src/storefront/card-visit.js');
const { default: PostPurchaseOffer } = await import('../src/storefront/PostPurchasePage.jsx');
vi.unstubAllEnvs();
const { postLabels, recoveryCopy, wheelCopy } = await import('../shared/purchase-copy.js');
const { checkoutConfig } = await import('../shared/checkout-copy.js');
const offer = {
  content: { language: 'en' }, name: 'Course', description: 'A guide', currency: 'USD', price: 4700,
  downsellPercent: 30, downsellPrice: 3290, finalPercent: 40, finalPrice: 2820,
};
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  forgetCardVisit();
  start.mockResolvedValue({ sessionId: 'cs_test_2', clientSecret: 'secret', currency: 'USD', total: 2820 });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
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
  expect(checkPrice).toHaveBeenCalledWith({ sessionId: 'cs_test_2', parentSessionId: 'cs_test_1' });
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

async function withCard(stage, { decline = false, stale = false, email = false } = {}) {
  const sessionId = 'cs_test_1';
  cardReturn(vi.fn(), sessionId, 'original-visit');
  const total = stage === 'downsell' ? 3290 : 4700;
  const quote = { productId: 'post', currency: 'USD', stage, total };
  previewCard.mockResolvedValue({ quote, brand: 'visa', last4: '4242', expiresAt: Date.now() + 30_000 });
  authorize.mockResolvedValue('pm_fixture');
  start.mockResolvedValue({ sessionId: 'cs_test_2', clientSecret: 'secret', currency: 'USD', total, expiresAt: Date.now() + 1_800_000 });
  sdkTotal = stale ? total + 100 : total;
  confirmCard.mockResolvedValue(decline ? { type: 'error', error: { code: 'card_declined' } } : { type: 'success' });
  outcome.mockResolvedValue('retry');
  await act(async () => root.render(createElement(StrictMode, null, createElement(PostPurchaseOffer, {
    ready: true, pixelIds: [], sessionId, fromEmail: email, onPaid, via: 'path', offer: { ...offer, productId: 'post', stage },
  }))));
  return quote;
}

const payCard = () => act(async () => {
  const scope = document.querySelector('[role="dialog"]') ?? document.body;
  const button = [...scope.querySelectorAll('button')].find(item => item.textContent.includes('4242'));
  expect(button.textContent).toContain('USD');
  button.click();
});

it.each(['offer', 'downsell'])('charges only on an explicit click for %s, with the exact price and masked card', async stage => {
  const quote = await withCard(stage);
  expect(start).not.toHaveBeenCalled();
  expect(confirmCard).not.toHaveBeenCalled();
  await payCard();
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][0].quick).toEqual({ displayed: quote, visit: 'original-visit' });
  expect(authorize).toHaveBeenCalledWith(expect.objectContaining({ displayed: quote, childSessionId: 'cs_test_2' }));
  expect(confirmCard).toHaveBeenCalledExactlyOnceWith({ paymentMethod: 'pm_fixture', redirect: 'if_required' });
  expect(onPaid).toHaveBeenCalledExactlyOnceWith('cs_test_2');
  expect(document.querySelector('#stripe-field')).toBeNull();
});

it('automatically opens the discounted ordinary form when a confirmed decline is retryable', async () => {
  await withCard('downsell', { decline: true });
  await payCard();
  expect(outcome).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledTimes(2);
  expect(start.mock.calls[1][0].quick).toBeUndefined();
  expect(start.mock.calls[1][0].downsell).toBe(true);
  expect(document.querySelector('#stripe-field')).not.toBeNull();
  expect(confirm).not.toHaveBeenCalled();
});

it('frees the offer when preparation hangs and ignores the late session', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await withCard('offer');
  let finish;
  start.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await payCard();
  await act(async () => vi.advanceTimersByTimeAsync(15_001));
  expect(document.body.textContent).not.toContain('4242');
  const buttons = document.querySelectorAll('[role="dialog"] .offer-actions button');
  expect(buttons.length).toBeGreaterThan(0);
  expect([...buttons].every(button => !button.disabled)).toBe(true);
  await act(async () => finish({ sessionId: 'cs_test_2', currency: 'USD', total: 4700 }));
  expect(start).toHaveBeenCalledOnce();
  expect(authorize).not.toHaveBeenCalled();
  expect(confirmCard).not.toHaveBeenCalled();
});

it.each(['authorize', 'confirm'])('recovers a stalled %s using the same session, even if the first status check hangs', async step => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await withCard('offer');
  let finish;
  const stalled = step === 'authorize' ? authorize : confirmCard;
  stalled.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  outcome.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce('paid');
  await payCard();
  await act(async () => vi.advanceTimersByTimeAsync(15_001));
  expect(outcome).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain(postLabels(offer.content).pendingTitle);
  await act(async () => vi.advanceTimersByTimeAsync(19_000));
  await act(async () => finish(step === 'authorize' ? 'pm_fixture' : { type: 'success' }));
  expect(onPaid).toHaveBeenCalledExactlyOnceWith('cs_test_2');
  expect(confirmCard).toHaveBeenCalledTimes(step === 'authorize' ? 0 : 1);
  expect(start).toHaveBeenCalledOnce();
});

it('keeps the quick payment pending on connection loss, without submitting a new charge', async () => {
  await withCard('offer');
  confirmCard.mockRejectedValueOnce(new Error('offline'));
  outcome.mockResolvedValueOnce('pending');
  await payCard();
  expect(outcome).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(document.querySelector('#stripe-field')).toBeNull();
  expect(onPaid).not.toHaveBeenCalled();
  const decline = [...document.querySelectorAll('[role="dialog"] .offer-actions button')].find(button => button.textContent === 'Close');
  expect(decline.disabled).toBe(false);
  await act(async () => decline.click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(confirmCard).toHaveBeenCalledOnce();
  // No discount can be won while the payment at the full price may still go through.
  const spin = [...document.querySelectorAll('button')].find(item => item.textContent.includes(wheelCopy('en').spin));
  expect(spin.disabled).toBe(true);
});

it('stops asking once the quick session is past its deadline and opens no other payment', async () => {
  await withCard('offer');
  start.mockResolvedValue({ sessionId: 'cs_test_2', clientSecret: 'secret', currency: 'USD', total: 4700, expiresAt: Date.now() - 61_000 });
  confirmCard.mockRejectedValueOnce(new Error('offline'));
  outcome.mockResolvedValue('pending');
  await payCard();
  expect(outcome).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledOnce();
  expect(document.querySelector('#stripe-field')).toBeNull();
  expect(onPaid).not.toHaveBeenCalled();
  // The page is free again, on the ordinary button: the saved card is no longer offered.
  expect(document.body.textContent).not.toContain(postLabels(offer.content).pendingTitle);
  expect(document.body.textContent).not.toContain('4242');
  const ordinary = [...document.querySelectorAll('.offer-pitch button')].find(item => !item.disabled && item.textContent.trim());
  await act(async () => ordinary.click());
  expect(start).toHaveBeenCalledTimes(2);
  expect(start.mock.calls[1][0].quick).toBeUndefined();
  expect(confirmCard).toHaveBeenCalledOnce();
});

it('replaces a form whose price moved with a new session, says why and never confirms the old one', async () => {
  await render({ resumePayment: true, buyer, stage: 'final' });
  const dialog = () => document.querySelector('[role="dialog"]');
  expect(start).toHaveBeenCalledOnce();
  expect(dialog().textContent).not.toContain(recoveryCopy('en').changed);
  checkPrice.mockResolvedValueOnce(false);
  start.mockResolvedValue({ sessionId: 'cs_test_3', clientSecret: 'secret-3', currency: 'USD', total: 2820 });
  await act(async () => dialog().querySelector('.checkout-pay').click());
  expect(confirm).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledTimes(2);
  expect(start.mock.calls[1][0].attemptId).not.toBe(start.mock.calls[0][0].attemptId);
  expect(start.mock.calls[1][0].retry).toBeUndefined();
  expect(dialog().textContent).toContain(recoveryCopy('en').changed);
  await act(async () => dialog().querySelector('.checkout-pay').click());
  expect(checkPrice).toHaveBeenCalledWith({ sessionId: 'cs_test_3', parentSessionId: 'cs_test_1' });
  expect(confirm).toHaveBeenCalledOnce();
});

it('offers a way out without reloading when the price on screen no longer matches the open form', async () => {
  const dialog = () => document.querySelector('[role="dialog"]');
  const retry = () => [...dialog().querySelectorAll('button')].find(item => item.textContent === checkoutConfig({ content: offer.content }).retry);
  try {
    await render({ resumePayment: true, buyer, stage: 'final' });
    expect(retry()).toBeUndefined();
    // The seller edits the price: the page shows 25.20 while the open Stripe session still charges 28.20.
    await render({ resumePayment: true, buyer, stage: 'final', finalPrice: 2520 });
    expect(dialog().textContent).toContain('25.20');
    expect(dialog().querySelector('.checkout-pay').disabled).toBe(true);
    expect(start).toHaveBeenCalledOnce();
    start.mockResolvedValue({ sessionId: 'cs_test_3', clientSecret: 'secret-3', currency: 'USD', total: 2520 });
    checkout.total.total.minorUnitsAmount = 2520;
    await act(async () => retry().click());
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[1][0].attemptId).not.toBe(start.mock.calls[0][0].attemptId);
    expect(dialog().textContent).toContain(recoveryCopy('en').changed);
    expect(dialog().querySelector('.checkout-pay').disabled).toBe(false);
    await act(async () => dialog().querySelector('.checkout-pay').click());
    expect(confirm).toHaveBeenCalledOnce();
  } finally {
    checkout.total.total.minorUnitsAmount = 2820;
  }
});

it('never confirms a stale SDK total or reuses the visit on an email return', async () => {
  await withCard('offer', { stale: true });
  await payCard();
  expect(authorize).not.toHaveBeenCalled();
  expect(confirmCard).not.toHaveBeenCalled();
  previewCard.mockClear();
  await withCard('downsell', { email: true });
  expect(previewCard).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('4242');
});
