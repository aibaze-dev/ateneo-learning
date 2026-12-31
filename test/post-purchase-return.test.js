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
const { default: PostPurchaseOfferCard } = await import('../src/storefront/PostPurchaseOfferCard.jsx');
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

it('moves the label out of the fixed actions on short phones without replacing the one-click button', async () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  vi.spyOn(window, 'matchMedia').mockReturnValue(media);
  await act(async () => root.render(createElement(PostPurchaseOfferCard, {
    stage: 'offer', offer: { ...offer, compareAtPrice: 7900 }, currency: 'USD', canPurchase: true,
    quick: { label: 'Visa •••• 4242', other: 'Other' },
  })));
  const button = document.querySelector('.offer-actions button');
  button.focus();
  expect(document.querySelector('.offer-intro-body .post-price-label')).not.toBeNull();
  expect(document.querySelector('.offer-intro-price .post-price-label')).toBeNull();
  media.matches = false;
  await act(async () => media.dispatchEvent(new Event('change')));
  expect(document.querySelector('.offer-intro-price .post-price-label')).not.toBeNull();
  expect(document.querySelectorAll('.post-price-label')).toHaveLength(1);
  expect(document.activeElement).toBe(button);
});

it.each([['offer', offer.price], ['downsell', offer.downsellPrice], ['final', offer.finalPrice]])('keeps email recovery compact while the %s session loads', async (stage, total) => {
  let finish;
  start.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render({ resumePayment: true, buyer, stage });
  const dialog = document.querySelector('[role="dialog"]');
  const summary = dialog.querySelector('.post-payment-summary');
  expect(summary?.textContent).toContain((total / 100).toFixed(2));
  expect(dialog.querySelector('[role="status"]').textContent).toBe(postLabels().preparing);
  expect(dialog.querySelector('.offer-intro, .post-price-label, .post-savings, .offer-actions, [role="timer"]')).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => finish({ sessionId: 'cs_test_2', clientSecret: 'secret', currency: 'USD', total }));
  expect(dialog.querySelector('.post-payment-summary')).toBe(summary);
  expect(dialog.querySelector('#stripe-field')).not.toBeNull();
  expect(start).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});

it('offers a retry without reopening the pitch when the recovery session fails', async () => {
  start.mockRejectedValueOnce(new Error('offline'));
  await render({ resumePayment: true, buyer, stage: 'final' });
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain(postLabels().startError);
  expect(dialog.querySelector('.offer-actions')).toBeNull();
  const retry = [...dialog.querySelectorAll('button')].find(button => button.textContent === checkoutConfig().retry);
  await act(async () => retry.click());
  expect(start.mock.calls[1][0]).toMatchObject({ attemptId: start.mock.calls[0][0].attemptId, retry: true, fromEmail: true });
  expect(dialog.querySelector('#stripe-field')).not.toBeNull();
  expect(confirm).not.toHaveBeenCalled();
});

it('does not start a checkout for a first visit to the wheel', async () => {
  await render();
  expect(viewed).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('waits for a successful spin to finish before showing and highlighting the new total', async () => {
  vi.useFakeTimers();
  await render();
  const spin = document.querySelector('.wheel-play button');
  checkPrice.mockRejectedValueOnce(new Error('offline'));
  await act(async () => spin.click());
  expect(document.body.textContent).toContain(wheelCopy('en').error);
  expect(document.body.textContent).not.toContain(wheelCopy('en').applied);
  expect(spin.disabled).toBe(false);
  await act(async () => spin.click());
  await render({ stage: 'downsell' });
  expect(spin.disabled).toBe(true);
  expect(document.body.textContent).not.toContain(wheelCopy('en').won);
  expect(document.querySelector('.wheel-checkout')).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(document.querySelector('[data-just-won] .offer-pitch-price strong').textContent).toContain('32.90');
  expect(document.querySelector('.wheel-lead').textContent).toBe(wheelCopy('en').applied);
  expect(document.querySelector('.post-savings').textContent).toContain('14.10');
  expect(document.body.textContent).not.toContain(postLabels().quickAccess);
  expect(document.activeElement).toBe(document.querySelector('.wheel-title'));
  expect(start).not.toHaveBeenCalled();
});

it('keeps the exit wheel prize, total and focus on the page after dismissing the dialog', async () => {
  vi.useFakeTimers();
  await render({ stage: 'offer' });
  await act(async () => document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse', clientY: 0 })));
  const dialog = document.querySelector('[role="dialog"]');
  const spin = dialog.querySelector('.wheel-play button');
  await act(async () => spin.click());
  await render({ stage: 'downsell' });
  expect(spin.disabled).toBe(true);
  expect(dialog.textContent).not.toContain(wheelCopy('en').won);
  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(dialog.querySelector('.wheel-kicker').textContent).toBe(wheelCopy('en').won);
  expect(dialog.querySelector('.post-prize-total').textContent).toContain('32.90');
  expect(dialog.querySelector('.wheel-lead').textContent).toBe(wheelCopy('en').applied);
  expect(document.activeElement).toBe(dialog.querySelector('.wheel-title'));
  await act(async () => dialog.querySelector('.offer-actions [data-variant="ghost"]').click());
  await act(async () => vi.advanceTimersByTimeAsync(100));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector('.page-wheel .wheel-kicker').textContent).toBe(wheelCopy('en').won);
  expect(document.querySelector('.page-wheel .wheel-lead').textContent).toBe(wheelCopy('en').saved);
  expect(document.querySelector('.wheel-checkout .offer-pitch-price strong').textContent).toContain('32.90');
  expect(document.querySelector('.wheel-play button, [data-just-won]')).toBeNull();
  expect(document.activeElement).toBe(document.querySelector('.page-wheel .wheel-title'));
  expect(start).not.toHaveBeenCalled();
});

it('shows the saved prize without replaying it and switches to the final offer on an email return', async () => {
  await render({ stage: 'downsell' });
  expect(document.querySelector('.wheel-kicker').textContent).toBe(wheelCopy('en').won);
  expect(document.querySelector('[data-just-won]')).toBeNull();
  expect(document.querySelector('.wheel-lead').textContent).toBe(wheelCopy('en').saved);
  expect(document.querySelector('.wheel-checkout .offer-pitch-price strong').textContent).toContain('32.90');
  await render({ stage: 'final', downsellPrice: undefined });
  expect(document.querySelector('.page-wheel')).toBeNull();
  expect(document.querySelector('.post-price-label').textContent).toBe(postLabels().lastChance);
  expect(document.querySelector('.offer-pitch-price strong').textContent).toContain('28.20');
  expect(document.querySelector('.post-savings').textContent).toContain('18.80');
  expect(start).not.toHaveBeenCalled();
  expect(previewCard).not.toHaveBeenCalled();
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
  const scope = document.querySelector('[role="dialog"] .offer-actions') ?? document.querySelector('.wheel-checkout');
  scope.querySelector('button:has([data-clarity-mask])').click();
});

it.each(['offer', 'downsell'])('charges the displayed price only on an explicit click for %s', async stage => {
  const quote = await withCard(stage);
  expect(start).not.toHaveBeenCalled();
  expect(confirmCard).not.toHaveBeenCalled();
  if (stage === 'offer') {
    const dialog = document.querySelector('[role="dialog"]');
    const button = dialog.querySelector('.offer-actions button');
    const total = dialog.querySelector('.offer-intro-price strong');
    expect(button.textContent).toBe(postLabels().quickBuy);
    expect(button.getAttribute('aria-describedby')).toBe(total.id);
    expect(total.textContent).toBe('$47.00 USD');
    expect(dialog.textContent).not.toMatch(/visa|4242|••••/i);
  } else {
    const wheel = document.querySelector('.wheel-checkout');
    const button = wheel.querySelector('.wheel-action');
    const total = wheel.querySelector('.offer-pitch-price strong');
    expect(button.textContent).toBe(postLabels().quickBuyDiscount);
    expect(button.getAttribute('aria-describedby')).toBe(total.id);
    expect(total.textContent).toBe('$32.90 USD');
    expect(wheel.textContent).not.toMatch(/visa|4242|••••/i);
  }
  expect(document.body.textContent).toContain(postLabels().quickAccess);
  await payCard();
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][0].quick).toEqual({ displayed: quote, visit: 'original-visit' });
  expect(authorize).toHaveBeenCalledWith(expect.objectContaining({ displayed: quote, childSessionId: 'cs_test_2' }));
  expect(confirmCard).toHaveBeenCalledExactlyOnceWith({ paymentMethod: 'pm_fixture', redirect: 'if_required' });
  expect(onPaid).toHaveBeenCalledExactlyOnceWith('cs_test_2');
  expect(document.querySelector('#stripe-field')).toBeNull();
});

it('repeats the wheel action and its discounted total in the mobile bar', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { this.observe = () => callback([{ isIntersecting: false }]); }
    disconnect() {}
  });
  await withCard('downsell');
  const bar = document.querySelector('.offer-bar');
  const button = bar.querySelector('button');
  expect(button.textContent).toBe(postLabels().quickBuyDiscount);
  const total = document.getElementById(button.getAttribute('aria-describedby'));
  expect(total).toBe(bar.querySelector('strong'));
  expect(total.textContent).toBe('$32.90 USD');
  expect(start).not.toHaveBeenCalled();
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
  expect(document.body.textContent).not.toContain(postLabels().quickBuy);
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
  expect(document.body.textContent).not.toContain(postLabels().quickAccess);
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
  const spin = [...document.querySelectorAll('button')].find(item => item.textContent.includes(wheelCopy('en').reveal));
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
  expect(document.body.textContent).not.toContain(postLabels().quickBuyDiscount);
});
