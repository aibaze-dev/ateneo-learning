// @vitest-environment happy-dom
import { act, createElement, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translateButton } from './translate-button.js';
import { getFunctionName } from 'convex/server';
import { shownCheckout } from '../shared/checkout-content.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { storageKeys } from '../src/storefront/storage.js';
import ErrorBoundary from '../src/components/ErrorBoundary.jsx';

const capture = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/sentry-client.js', () => ({ createSender: () => capture }));
const paymentInfo = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/pixel.js', async original => ({ ...await original(), trackPaymentInfo: paymentInfo }));
const start = vi.fn();
const startPostPurchase = vi.fn();
const resume = vi.fn();
let delivery, rates, cartStatus;
const deliveryQuery = vi.fn(() => delivery);
const update = vi.fn();
const recordPaymentActivity = vi.fn(async () => {});
const setDeliveryEmail = vi.fn(async () => true);
const save = vi.fn(async () => {});
const session = total => ({ currency: 'usd', total: { total: { minorUnitsAmount: total } } });
let providerOptions, checkout, loadFailure, elementFailure, failElement, changePayment, paymentOptions, express, methods;
vi.mock('convex/react', () => ({
  useAction: ref => ({
    'checkout:start': start, 'checkout:startPostPurchase': startPostPurchase,
    'checkout:updateExtras': update, 'checkout:resumeRedirect': resume,
  })[getFunctionName(ref)],
  useMutation: ref => ({
    'checkout:checkPostPurchase': async () => true, 'checkout:recordPaymentActivity': recordPaymentActivity, 'checkout:setDeliveryEmail': setDeliveryEmail,
  })[getFunctionName(ref)] ?? save, useQuery: (ref, args) => {
    const name = getFunctionName(ref);
    if (name === 'storefront:getDelivery') return deliveryQuery(args);
    return { 'fx:rates': rates, 'checkout:sessionStatus': cartStatus }[name];
  },
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}));
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children, options }) => { providerOptions = options; return children; },
  useCheckoutElements: () => loadFailure ? { type: 'error', error: loadFailure } : { type: 'success', checkout },
  ExpressCheckoutElement: props => {
    express = props;
    useEffect(() => { props.onReady({ availablePaymentMethods: methods }); }, []);
    return createElement('div', { id: 'wallet' });
  },
  // An uncontrolled field loses its value on remount, just like the Stripe iframe.
  PaymentElement: ({ onReady, onLoadError, onChange, options }) => {
    changePayment = onChange;
    failElement = onLoadError;
    paymentOptions = options;
    useEffect(() => { if (elementFailure) onLoadError({ error: elementFailure }); else onReady(); }, []);
    return createElement('input', { id: 'stripe-field' });
  },
}));

vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
window.history.replaceState({}, '', '/l/fixture/checkout');
const { startBuyerMonitoring, reportBuyerError } = await import('../src/lib/sentry.js');
startBuyerMonitoring();
const { CheckoutView, DownsellOffer, ThankYou } = await import('../src/storefront/CheckoutPages.jsx');
const { VisitorRatesProvider } = await import('../src/storefront/visitor-prices.js');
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
const first = { orderId: 'j123456789abcdef0123456789abcdef', sessionId: 'cs_test_1', clientSecret: 'secret_1', currency: 'USD', total: 2700 };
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
let now = Date.now();

beforeEach(() => {
  capture.mockClear();
  paymentInfo.mockClear();
  recordPaymentActivity.mockClear();
  setDeliveryEmail.mockClear();
  save.mockClear();
  delivery = rates = undefined;
  deliveryQuery.mockClear();
  startPostPurchase.mockClear();
  cartStatus = 'open';
  resume.mockReset();
  sessionStorage.removeItem(storageKeys.redirectProof(first.sessionId));
  vi.useFakeTimers();
  vi.setSystemTime(now += 10000); // Each checkout starts outside the previous deduplication window.
  loadFailure = elementFailure = express = methods = paymentOptions = undefined;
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

// A session opened by an older form: Stripe still needs a name to confirm it.
async function openDownsell() {
  await act(async () => root.render(createElement(SessionPayment, {
    ...first, totalLabel: '$27', askContact: true, requireName: true, initialBuyer: { name: 'Ana', email: 'ana@example.com' },
  })));
}

it('can pay the main offer without extras or a cart refresh', async () => {
  await open({ ...view, offer: { ...view.offer, upsells: [] } });
  expect(find(extra)).toBeNull();
  expect(find(pay).disabled).toBe(false);
  await click(pay);
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][0].emailOnly).toBe(true);
  expect(find('input[name=name]')).toBeNull();
  expect(checkout.updateIndividualName).not.toHaveBeenCalled();
  expect(checkout.runServerUpdate).not.toHaveBeenCalled();
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
  expect(sessionStorage.getItem(storageKeys.redirectProof(first.sessionId))).toBe(start.mock.calls[0][0].attemptId);
});

it('opens every payment form on the card, with wallets behind it and no PayPal', async () => {
  const cardFirst = () => {
    expect(paymentOptions.layout).toBe('tabs');
    expect(paymentOptions.paymentMethodOrder).toEqual(['card', 'apple_pay', 'google_pay']);
  };
  await open();
  cardFirst();
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  paymentOptions = undefined;
  // Offer, retry and post-purchase share this form. A session that needs a name has no express buttons to move wallets to.
  await openDownsell();
  cardFirst();
  paymentOptions = undefined;
  await act(async () => root.render(createElement(SessionPayment, { ...first, totalLabel: '$27' })));
  cardFirst();
});

async function returnPage(entry = '/post-purchase?session_id=' + first.sessionId) {
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: [entry] },
    createElement(ThankYou, { subdomain: 'fixture', via: 'path' }))));
}

function rememberPreviousPurchase() {
  vi.stubGlobal('localStorage', { getItem: key => key === storageKeys.lastPurchase('fixture') ? 'cs_previous' : null });
}

it.each(['?from=email', '?from=email&session_id='])('never loads a remembered purchase for an incomplete email link %s', async search => {
  rememberPreviousPurchase();
  await returnPage('/post-purchase' + search);
  expect(deliveryQuery).toHaveBeenCalledWith('skip');
  expect(deliveryQuery).not.toHaveBeenCalledWith({ sessionId: 'cs_previous' });
  expect(startPostPurchase).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('reloads the email purchase from this history entry after cleaning the link', async () => {
  rememberPreviousPurchase();
  await returnPage({ pathname: '/post-purchase', search: '?from=email', state: { purchaseSession: first.sessionId } });
  expect(deliveryQuery).toHaveBeenCalledWith({ sessionId: first.sessionId });
  expect(deliveryQuery).not.toHaveBeenCalledWith({ sessionId: 'cs_previous' });
});

it('keeps the remembered purchase for direct visits', async () => {
  rememberPreviousPurchase();
  await returnPage('/post-purchase');
  expect(deliveryQuery).toHaveBeenCalledWith({ sessionId: 'cs_previous' });
});

function prepareReturn() {
  const retry = { ...first, requireName: false, intentId: 'pi_1', expiresAt: Date.now() + 120000, buyer: { name: 'Ana', email: 'ana@example.com' } };
  delivery = { status: 'pending', subdomain: 'fixture', presentation: { language: 'es' }, metaPixelIds: [],
    currency: first.currency, total: first.total, items: [{ name: 'Guía', price: first.total, role: 'main' }] };
  sessionStorage.setItem(storageKeys.redirectProof(first.sessionId), 'attempt');
  checkout.status = { type: 'open' };
  resume.mockResolvedValue(retry);
  return retry;
}

it('resumes only on explicit submit, rechecks and confirms once on double submit', async () => {
  prepareReturn();
  await returnPage();
  expect(resume).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, subdomain: 'fixture', proof: 'attempt' });
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find('input[name=email]').value).toBe('ana@example.com');
  expect(find('input[name=name]')).toBeNull();
  expect(find('h1').textContent).toContain('Tu pago no se completó');
  expect(document.body.textContent).not.toContain('Total pagado');
  await act(async () => { submit(); submit(); });
  expect(resume).toHaveBeenCalledTimes(2);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
  expect(start).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it('does not queue a retry when another tab is already confirming', async () => {
  prepareReturn();
  const request = vi.fn(async (_name, _options, callback) => callback(null));
  vi.stubGlobal('navigator', { locks: { request } });
  await returnPage();
  await act(async () => { submit(); });
  expect(request).toHaveBeenCalledWith('checkout-retry:' + first.orderId, { ifAvailable: true }, expect.any(Function));
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(resume).toHaveBeenCalledOnce();
});

it('keeps an additional purchase separate and rechecks before paying without a name update', async () => {
  prepareReturn();
  delivery.isPostPurchase = true;
  checkout.email = 'ana@example.com';
  await returnPage();
  expect(find('input[name=email]')).toBeNull();
  resume.mockResolvedValueOnce(null);
  await act(async () => { submit(); });
  expect(checkout.updateIndividualName).not.toHaveBeenCalled();
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find(pay)).toBeNull();
});

it.each(['unavailable', 'different intent', 'cart edited', 'payment arrived'])('stops before confirming if the recheck is %s', async reason => {
  const retry = prepareReturn();
  await returnPage();
  const pending = Promise.withResolvers();
  resume.mockReturnValueOnce(pending.promise);
  await act(async () => { submit(); });
  expect(find(pay).disabled).toBe(true);
  if (reason === 'payment arrived') {
    delivery = { ...delivery, status: 'needs_review' };
    await returnPage();
  }
  await act(async () => {
    if (reason === 'unavailable') pending.reject(new Error('offline'));
    else pending.resolve({ ...retry, ...(reason === 'different intent' && { intentId: 'pi_2' }), ...(reason === 'cart edited' && { revision: 'new' }) });
  });
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find(pay)).toBeNull();
  expect(start).not.toHaveBeenCalled();
});

it('does not offer another checkout on expiration, or trust the URL by itself', async () => {
  prepareReturn();
  await returnPage();
  expect(find(pay)).not.toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(61000));
  expect(find(pay)).toBeNull();
  expect(start).not.toHaveBeenCalled();
  sessionStorage.removeItem(storageKeys.redirectProof(first.sessionId));
  await act(async () => root.render(null));
  await returnPage();
  expect(resume).toHaveBeenCalledOnce();
  expect(find(pay)).toBeNull();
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
  // Neither asks for a name: only a session opened by an older form does.
  expect(checkout.updateIndividualName).not.toHaveBeenCalled();
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith(askContact ? { email: buyer.email } : undefined);
});

it('asks for the missing post-purchase email without requesting a name', async () => {
  checkout.email = '';
  await act(async () => root.render(createElement(SessionPayment, { ...first, totalLabel: '$27' })));
  expect(find('input[name=name]')).toBeNull();
  const input = find('input[name=email]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'new@example.com');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'new@example.com' });
  expect(checkout.updateIndividualName).not.toHaveBeenCalled();
});

it('keeps the same card field, serializes rapid changes and blocks submit until the final total', async () => {
  await open();
  const field = find('#stripe-field');
  field.value = 'entered';
  const add = Promise.withResolvers();
  const remove = Promise.withResolvers();
  update.mockReturnValueOnce(add.promise).mockReturnValueOnce(remove.promise);
  await click(extra);
  expect(find('.checkout-summary-toggle').textContent).toContain('36.00');
  await click(extra);
  expect(find('.checkout-summary-toggle').textContent).toContain('27.00');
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
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  expect(capture.mock.calls[0][0].tags).toMatchObject({ cause: 'cart-sync', order_id: first.orderId, priority: 'blocking' });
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
  await vi.waitFor(() => expect(capture).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    tags: expect.objectContaining({ cause: 'checkout-session' }),
  })));
  expect(find(pay).disabled).toBe(true);
  await retry();
  await act(async () => vi.advanceTimersByTimeAsync(300));
  const { attemptId, cardRetryKey } = start.mock.calls[0][0];
  expect(cardRetryKey).toBeTruthy();
  expect(cardRetryKey).not.toBe(attemptId);
  expect(start.mock.calls[1][0]).toMatchObject({ attemptId, cardRetryKey, oneClick: true, retry: true });
  expect(find(pay).disabled).toBe(false);
});

it('reports failure to prepare an attempt and allows retry before an order exists', async () => {
  const uuid = vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => { throw new Error('UUID unavailable'); });
  try {
    await open();
    expect(start).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
    const event = capture.mock.calls[0][0];
    expect(event.tags).toMatchObject({ cause: 'checkout-session', priority: 'blocking' });
    expect(event.tags).not.toHaveProperty('order_id');
    expect(event.exception.values[0].value).toBe('UUID unavailable');
    await retry();
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(find(pay).disabled).toBe(false);
  } finally { uuid.mockRestore(); }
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
  expect(find('input[name="name"]')).toBeNull();
  expect(find('input[name="email"]').value).toBe(buyer.email);
  await act(async () => vi.advanceTimersByTimeAsync(801));
  expect(save).toHaveBeenCalledWith({ sessionId: first.sessionId, ...buyer });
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

it('suggests another payment method only for a decline, keeps the form and clears the alert on retry', async () => {
  await open();
  const field = find('#stripe-field');
  for (const error of [
    { code: 'card_declined' },
    { code: 'paymentFailed', paymentFailed: { declineCode: 'insufficient_funds' } },
    { code: 'paymentFailed', paymentFailed: { declineCode: null } },
    { type: 'validation_error' },
  ]) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { ...error, message: 'Error' } });
    await click(pay);
    const alert = find('form [role="alert"]');
    const declined = Boolean(error.code === 'card_declined' || error.paymentFailed?.declineCode);
    expect(alert.textContent.includes('Prueba con otra tarjeta u otro método de pago.')).toBe(declined);
    if (declined) expect(document.activeElement).toBe(alert);
    expect(find('#stripe-field')).toBe(field);
  }
  await click(pay);
  expect(find('form [role="alert"]')).toBeNull();
});

it.each(['checkout', 'oferta', 'post-purchase'])('clears a previous decline or 3DS failure on card edits in %s', async page => {
  if (page === 'checkout') await open();
  else if (page === 'oferta') {
    start.mockResolvedValue({ ...first, total: 2025, requireName: false });
    Object.assign(checkout, session(2025));
    await renderOffer();
    await click('main .wheel-action');
  } else {
    checkout.email = 'ana@example.com';
    await secondary({ redirectProof: 'cs_test_parent', initialRetry: true, copy: checkoutConfig(view) });
  }
  const field = find('#stripe-field');
  const change = (type, complete) => act(async () => changePayment({ value: { type }, complete }));
  const alert = () => find('form [role="alert"]');
  await change('card', false);
  if (page === 'post-purchase') expect(alert().textContent).toContain(checkoutConfig(view).retryPayment);
  await change('card', true);
  expect(alert()).toBeNull();
  for (const declineCode of ['insufficient_funds', null]) {
    const message = declineCode ?? 'Authentication failed';
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'paymentFailed', paymentFailed: { declineCode }, message } });
    await click(pay);
    expect(alert().textContent).toContain(message);
    await change('card', false);
    expect(alert()).toBeNull();
    await change('card', true);
    expect(find('#stripe-field')).toBe(field);
  }
  expect(checkout.confirm).toHaveBeenCalledTimes(2);
  expect(find(pay).disabled).toBe(false);
});

it('clears a decline when switching methods but keeps connection errors while editing', async () => {
  await open();
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'card_declined', message: 'Declined' } });
  await click(pay);
  await act(async () => changePayment({ value: { type: 'apple_pay' } }));
  expect(find('form [role="alert"]')).toBeNull();
  checkout.confirm.mockRejectedValueOnce(new Error('offline'));
  await click(pay);
  await act(async () => changePayment({ value: { type: 'card' }, complete: false }));
  expect(find('form [role="alert"]').textContent).toContain(checkoutConfig(view).confirmError);
});

it('tracks each submit separately and skips validation and declines', async () => {
  await open();
  checkout.livemode = true;
  for (const error of [
    { type: 'card_error' }, { type: 'validation_error' },
    { code: 'paymentFailed', paymentFailed: { declineCode: 'insufficient_funds' } },
  ]) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { ...error, message: 'Declined' } });
    await click(pay);
    expect(document.body.textContent).toContain('Declined');
  }
  const failure = { type: 'invalid_request_error', message: 'Unexpected status for ana@example.com', payment_intent: { id: 'pi_private' } };
  for (const code of ['resource_missing', 'resource_missing', 'payment_intent_unexpected_state', 'cs_live_private']) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { ...failure, code } });
    await click(pay);
  }
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(4));
  const [event, retry, second, third] = capture.mock.calls.map(([event]) => event);
  expect(event.tags).toMatchObject({
    order_id: first.orderId, pay_label_dom: 'plain',
    cause: 'stripe-confirm', source: 'storefront', priority: 'blocking', stripe_mode: 'live',
    stripe_step: 'confirm', stripe_failure: 'returned', stripe_type: 'invalid_request_error', stripe_code: 'resource_missing',
  });
  expect(event.exception.values[0].value).toBe('Unexpected status for [email]');
  expect(event.tags.payment_attempt).toBeTruthy();
  expect(retry.tags.payment_attempt).not.toBe(event.tags.payment_attempt);
  expect(retry.fingerprint).toEqual(event.fingerprint);
  expect(event.breadcrumbs.slice(-5).map(item => item.message)).toEqual([
    'payment.submit', 'payment.refresh_meta', 'payment.prepare', 'payment.confirm', 'error.stripe-confirm',
  ]);
  expect(event.fingerprint).not.toContain(first.orderId);
  expect(second.fingerprint).not.toEqual(event.fingerprint);
  expect(third.tags.stripe_code).toBe('unknown');
  expect(JSON.stringify(capture.mock.calls)).not.toMatch(/ana@|private|secret_1|cs_test_1/);
});

it('shows normal card validation to the buyer without reporting it to Sentry', async () => {
  await open();
  for (const error of [
    { code: null, message: 'El número de tu tarjeta está incompleto.' },
    { message: 'El número de tu tarjeta no es válido.' },
    { message: 'Votre numéro de carte est incomplet.' },
    { message: 'Your card’s expiration date is incomplete.' },
    { message: 'El código de seguridad de tu tarjeta está incompleto.' },
    { message: 'Tu código de seguridad está incompleto.' },
    { message: 'La date d’expiration saisie n’est pas complète.' },
    { message: 'Numer karty jest niepełny.' },
    { message: 'O número do seu cartão está incompleto.' },
    { code: 'incomplete_cvc', message: 'CVC' },
    { code: 'invalid_expiry_month', message: 'Expiry' },
  ]) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error });
    await click(pay);
    expect(find('form [role="alert"]').textContent).toContain(error.message);
    expect(find(pay).disabled).toBe(false);
  }
  expect(capture).not.toHaveBeenCalled();
});

it('filters a plain decline and separates authentication from unexplained failures without changing retries', async () => {
  await open();
  await act(async () => changePayment({ complete: true, value: { type: 'card' } }));
  const messages = [
    'Tu tarjeta ha sido rechazada.',
    'No podemos autenticar tu método de pago. Elige otro método y vuelve a intentarlo.',
    'No se ha completado el pago. Vuelve a intentarlo.',
  ];
  for (const message of messages) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message } });
    await click(pay);
    expect(find('form [role="alert"]').textContent).toBe(message);
    expect(find(pay).disabled).toBe(false);
    expect(recordPaymentActivity.mock.calls.at(-1)[0].kind).toBe('unconfirmed');
  }
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledTimes(4);
  expect(find('form [role="alert"]')).toBeNull();
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
  const [auth, unknown] = capture.mock.calls.map(([event]) => event);
  expect(auth.tags).toMatchObject({ signal: 'stripe-authentication', priority: 'diagnostic', payment_method: 'card' });
  expect(auth.exception.values[0].value).toBe(messages[1]);
  expect(unknown.exception.values[0].value).toBe(messages[2]);
  expect(unknown.tags).not.toHaveProperty('signal');
  expect(auth.fingerprint).not.toEqual(unknown.fingerprint);
});

it.each(['Your card number is incomplete.', 'Tu tarjeta ha sido rechazada.'])('keeps technical errors and ambiguous responses mentioning %s', async message => {
  await open();
  for (const error of [
    { type: 'api_error', message },
    { code: 'paymentFailed', paymentFailed: { declineCode: null }, message },
    { message: message + ' Could not load payment settings.' },
  ]) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error });
    await click(pay);
  }
  checkout.confirm.mockRejectedValueOnce(new Error(message));
  await click(pay);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(4));
  expect(capture.mock.calls.map(([event]) => event.tags.priority)).toEqual([
    'blocking', 'diagnostic', 'diagnostic', 'blocking',
  ]);
});

it('separates Stripe connectivity from other message-only errors across languages', async () => {
  await open();
  checkout.livemode = true;
  const messages = [
    'Estamos teniendo problemas de conexión con nuestro proveedor de servicios de pagos. Comprueba tu conexión a Internet.',
    "We're having trouble connecting to our payment provider. Please check your internet connection.",
    'Unable to confirm this session',
  ];
  for (const message of messages) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message } });
    await click(pay);
    expect(find('form [role="alert"]').textContent).toContain(message);
  }
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(3));
  const [connection, translated, unknown] = capture.mock.calls.map(([event]) => event);
  expect(connection.tags).toMatchObject({
    cause: 'stripe-confirm', signal: 'stripe-connection', stripe_step: 'confirm', stripe_mode: 'live',
    stripe_failure: 'returned', priority: 'diagnostic', order_id: first.orderId,
  });
  expect(connection.exception.values[0].value).toBe(messages[0]);
  expect(connection.fingerprint).toEqual(translated.fingerprint);
  expect(connection.fingerprint).not.toEqual(unknown.fingerprint);
  expect(unknown.tags).not.toHaveProperty('signal');
});

it('snapshots only a known method at submit and groups connection failures across payment methods', async () => {
  await open();
  const failure = { type: 'error', error: { message: 'Estamos teniendo problemas de conexión con nuestro proveedor de servicios de pagos.' } };
  const pending = Promise.withResolvers();
  checkout.confirm.mockReturnValueOnce(pending.promise).mockResolvedValue(failure);
  changePayment({ value: { type: 'klarna', billingDetails: { name: 'Private Name' }, payment_method: { id: 'pm_private' } } });
  await click(pay);
  changePayment({ value: { type: 'card' } });
  await act(async () => pending.resolve(failure));
  await click(pay);
  changePayment({ value: { type: 'private@example.com' } });
  await click(pay);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(3));
  const [klarna, card, other] = capture.mock.calls.map(([event]) => event);
  expect(klarna.tags).toMatchObject({ payment_method: 'klarna', signal: 'stripe-connection' });
  expect(card.tags.payment_method).toBe('card');
  expect(card.tags.payment_attempt).not.toBe(klarna.tags.payment_attempt);
  expect(card.fingerprint).toEqual(klarna.fingerprint);
  expect(other.tags).not.toHaveProperty('payment_method');
  expect(JSON.stringify(capture.mock.calls)).not.toMatch(/private/i);
});

it('distinguishes a rejected name update from a thrown confirmation in test mode', async () => {
  await openDownsell();
  checkout.livemode = false;
  const failure = Object.assign(new TypeError('ana@example.com'), { type: 'api_connection_error' });
  failure.stack = 'TypeError: private\n at fn (' + location.origin + '/assets/main.js:5:7)';
  checkout.updateIndividualName.mockRejectedValueOnce(failure);
  await click(pay);
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find(pay).disabled).toBe(false);
  checkout.confirm.mockRejectedValueOnce(failure);
  await click(pay);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
  const [name, confirm] = capture.mock.calls.map(([event]) => event);
  expect(name.tags).toMatchObject({
    order_id: first.orderId,
    stripe_mode: 'test', stripe_step: 'update_name', stripe_failure: 'thrown',
    stripe_type: 'api_connection_error', stripe_code: 'none', stripe_stack: 'original', signal: 'stripe-connection',
  });
  expect(name.exception.values[0]).toMatchObject({ type: 'TypeError', stacktrace: { frames: [{ lineno: 5, colno: 7 }] } });
  expect(confirm.tags.stripe_step).toBe('confirm');
  expect(confirm.fingerprint).not.toEqual(name.fingerprint);
  expect(JSON.stringify(capture.mock.calls)).not.toMatch(/ana@|private/);
});

it('keeps the message when Stripe returns no classification', async () => {
  await open();
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: null, message: 'Unable to confirm this session' } });
  await click(pay);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  const event = capture.mock.calls[0][0];
  expect(event.tags).toMatchObject({ stripe_code: 'none', stripe_step: 'confirm', priority: 'diagnostic' });
  expect(event.exception.values[0].value).toBe('Unable to confirm this session');
});

it('captures unexplained payment failures and message-only responses, but skips local validation', async () => {
  await open();
  const email = find('input[name=email]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(email, '');
    email.dispatchEvent(new Event('input', { bubbles: true }));
    submit();
  });
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(email, 'ana@example.com');
    email.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (const error of [
    { code: 'paymentFailed', paymentFailed: { declineCode: null }, request_id: 'req_demo', message: 'Cannot process' },
    { code: 'paymentFailed' }, { message: 'Unable to confirm' },
  ]) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error });
    await click(pay);
  }
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(3));
  const events = capture.mock.calls.map(([event]) => event);
  expect(events.map(event => event.tags.stripe_code)).toEqual(['paymentFailed', 'paymentFailed', 'none']);
  expect(events[0].tags.stripe_request_id).toBe('req_demo');
  expect(events[2].exception.values[0].value).toBe('Unable to confirm');
  for (const event of events) expect(event.tags).toMatchObject({
    cause: 'stripe-confirm', stripe_step: 'confirm', priority: 'diagnostic', order_id: first.orderId,
  });
  reportBuyerError('javascript', new Error('Unrelated'));
  expect(capture.mock.calls.at(-1)[0].tags).not.toHaveProperty('payment_attempt');
  reportBuyerError('render', new Error('Unrelated after displaying the error'));
  expect(capture.mock.calls.at(-1)[0].tags).not.toHaveProperty('payment_attempt');
});

it.each(['returned_error', 'thrown'])('links a React commit failure while displaying a Stripe error (%s) to its submit', async outcome => {
  const confirmation = Promise.withResolvers();
  checkout.livemode = true;
  checkout.confirm.mockReturnValueOnce(confirmation.promise);
  await act(async () => root.render(createElement(ErrorBoundary, {
    onError: (error, info) => reportBuyerError('render', error, info),
  }, createElement(MemoryRouter, null, createElement(CheckoutView, {
    view, via: 'path', initialBuyer: { name: 'Ana', email: 'ana@example.com' },
  })))));
  await act(async () => vi.advanceTimersByTimeAsync(300));
  await click(pay);
  // Fail the actual commit that inserts the error alert, after Stripe settles.
  const insert = vi.spyOn(find('.checkout-payment-card'), 'insertBefore').mockImplementationOnce(() => {
    throw new DOMException("Failed to execute 'insertBefore' on 'Node'", 'NotFoundError');
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => {
      if (outcome === 'thrown') confirmation.reject(new TypeError('Failed to fetch'));
      else confirmation.resolve({ type: 'error', error: { type: 'api_error', message: 'Cannot confirm' } });
    });
  } finally {
    insert.mockRestore();
    log.mockRestore();
  }
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
  const [stripe, render] = capture.mock.calls.map(([event]) => event);
  expect(stripe.tags.cause).toBe('stripe-confirm');
  expect(stripe.tags.payment_attempt).toBeTruthy();
  expect(render.tags).toMatchObject({
    cause: 'render', dom_operation: 'insertBefore', order_id: first.orderId,
    payment_attempt: stripe.tags.payment_attempt, payment_step: outcome, stripe_mode: 'live', pay_label_dom: 'plain',
  });
  expect(render.breadcrumbs.slice(-3).map(item => item.message)).toEqual(['error.stripe-confirm', 'payment.' + outcome, 'error.render']);
  reportBuyerError('render', new Error('Unrelated render'));
  expect(capture.mock.calls.at(-1)[0].tags).not.toHaveProperty('payment_attempt');
});

it('keeps a late failure separate from a new payment even on the same page', async () => {
  await open();
  const pending = Promise.withResolvers();
  checkout.confirm.mockReturnValueOnce(pending.promise);
  await click(pay);
  const next = Promise.withResolvers();
  checkout.confirm.mockReturnValueOnce(next.promise);
  const orderId = 'b'.repeat(32);
  checkout.email = 'ana@example.com';
  await act(async () => root.render(createElement(SessionPayment, { ...first, orderId, sessionId: 'cs_test_2', totalLabel: '$27' })));
  await click(pay);
  await act(async () => pending.reject(new Error('First failure')));
  reportBuyerError('render', new Error('Second render'));
  await act(async () => next.reject(new Error('Second failure')));
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(3));
  const [late, render, second] = capture.mock.calls.map(([event]) => event);
  expect(late.tags.order_id).toBe(first.orderId);
  expect(late.tags.payment_attempt).not.toBe(second.tags.payment_attempt);
  expect(render.tags).toMatchObject({ order_id: orderId, payment_attempt: second.tags.payment_attempt, payment_step: 'confirm' });
  expect(render.breadcrumbs.slice(-2).map(item => item.message)).toEqual(['payment.confirm', 'error.render']);
  expect(late.breadcrumbs.slice(-3).map(item => item.message)).toEqual(['payment.prepare', 'payment.confirm', 'error.stripe-confirm']);
});

it.each(['stripe-load', 'stripe-element', 'stripe-total'])('reports %s once when payment is blocked before submit', async cause => {
  if (cause === 'stripe-load') loadFailure = new Error('Session unavailable');
  if (cause === 'stripe-element') elementFailure = new Error('Element unavailable');
  if (cause === 'stripe-total') Object.assign(checkout, session(1));
  await open();
  expect(find(pay).disabled).toBe(true);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  expect(capture.mock.calls[0][0].tags).toMatchObject({ cause, priority: 'blocking', order_id: first.orderId });
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('reports a changed amount after updating the name and prevents confirmation', async () => {
  await openDownsell();
  checkout.updateIndividualName.mockResolvedValueOnce({ type: 'success', session: session(1) });
  await click(pay);
  expect(checkout.confirm).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  expect(capture.mock.calls[0][0].tags).toMatchObject({ cause: 'stripe-total', payment_step: 'update_name', order_id: first.orderId });
});

it('shows a localized fallback and keeps the Stripe request reference when the message is missing', async () => {
  await open();
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: {
    type: 'api_error', request_log_url: 'https://dashboard.stripe.com/test/logs/req_test123?t=secret',
  } });
  await click(pay);
  expect(find('form [role="alert"]')?.textContent).toContain(checkoutConfig(view).confirmError);
  expect(find(pay).disabled).toBe(false);
  expect(checkout.confirm).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  const event = capture.mock.calls[0][0];
  expect(event.extra.stripe_request_id).toBe('req_test123');
  expect(event.tags.stripe_request_id).toBe('req_test123');
  expect(JSON.stringify(event)).not.toMatch(/dashboard\.stripe|secret/);
  expect(event.fingerprint).not.toContain('req_test123');
});

it('keeps the form mounted when a translator replaces the payment label before and during confirmation', async () => {
  await open();
  const button = find(pay);
  const field = find('#stripe-field');
  const initial = button.textContent;
  const confirmation = Promise.withResolvers();
  checkout.confirm.mockReturnValueOnce(confirmation.promise);
  translateButton(button);
  await click(pay);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe(checkoutConfig(view).processing);
  expect(button.querySelector('.animate-spin')).toBeTruthy();
  translateButton(button);
  await act(async () => { confirmation.reject(new TypeError('Failed to fetch')); });
  expect(find(pay)).toBe(button);
  expect(button.disabled).toBe(false);
  expect(button.textContent).toBe(initial);
  expect(find('#stripe-field')).toBe(field);
  expect(checkout.confirm).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  const event = capture.mock.calls[0][0];
  expect(event.tags).toMatchObject({ cause: 'stripe-confirm', pay_label_dom: 'wrapped', order_id: first.orderId });
  expect(JSON.stringify(event)).not.toContain('Translated label');
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledTimes(2);
});

it('preserves a translated payment label when extras change the summary total', async () => {
  await open();
  const button = find(pay);
  const added = Promise.withResolvers();
  update.mockReturnValueOnce(added.promise);
  translateButton(button);
  await click(extra);
  expect(button.textContent).toBe('Translated label');
  expect(find('.checkout-summary-toggle').textContent).toContain('36.00');
  expect(button.disabled).toBe(true);
  await act(async () => { added.resolve({ total: 3600, currency: 'USD' }); });
  expect(find(pay)).toBe(button);
  expect(button.disabled).toBe(false);
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('adds and removes an extra after a translator replaces the action text', async () => {
  await open();
  const field = find('#stripe-field');
  const button = find(extra);
  const copy = checkoutConfig(view);
  for (const selected of [true, false]) {
    translateButton(button);
    await click(extra);
    expect(find(extra)).toBe(button);
    expect(button.getAttribute('aria-pressed')).toBe(String(selected));
    expect(button.textContent).toBe(selected ? copy.removeExtra : copy.add);
    expect(find('.checkout-summary-toggle').textContent).toContain(selected ? '36.00' : '27.00');
    expect(find('#stripe-field')).toBe(field);
  }
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('observes native validation once per tap even for contact fields outside the form', async () => {
  await open();
  const input = find('input[name=email]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(pay);
  expect(recordPaymentActivity).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, id: expect.any(String), kind: 'email' });
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
});

// Pressing pay from the bottom of a long page: whatever stopped it is brought into view.
it('takes the buyer to a wrong email with the checkout’s own message and to the alert of a refused payment', async () => {
  const scrolled = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrolled;
  try {
    await open();
    const input = find('input[name=email]');
    const type = value => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const message = () => document.getElementById(`${input.id}-error`);
    // Empty, and an address the browser accepts but the checkout refuses before charging.
    for (const value of ['', 'ana@correo']) {
      scrolled.mockClear();
      await type(value);
      expect(message()).toBeNull();
      const invalid = vi.fn();
      input.addEventListener('invalid', invalid, { once: true });
      await click(pay);
      // The browser's bubble is cancelled: only the checkout's message is shown.
      expect(invalid.mock.calls[0][0].defaultPrevented).toBe(true);
      expect(message().textContent).toBe(checkoutConfig(view).emailError);
      expect(message().getAttribute('role')).toBe('alert');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.getAttribute('aria-describedby').split(' ')).toContain(message().id);
      expect(scrolled.mock.contexts).toEqual([input]);
      expect(scrolled).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
      expect(document.activeElement).toBe(input);
      expect(checkout.confirm).not.toHaveBeenCalled();
    }
    // Typing takes the message away, and a valid address reaches Stripe.
    await type('ana@example.com');
    expect(message()).toBeNull();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    // Card details missing: Stripe's message, at the top of the screen with the form under it.
    scrolled.mockClear();
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { message: 'Introduce los datos de tu tarjeta.' } });
    await click(pay);
    const alert = find('form [role="alert"]');
    expect(alert.textContent).toBe('Introduce los datos de tu tarjeta.');
    expect(scrolled.mock.contexts).toEqual([alert]);
    expect(scrolled).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    expect(document.activeElement).toBe(alert);
  } finally { Element.prototype.scrollIntoView = original; }
});

it('updates the same observation on validation and never sends private values or confirms a decline itself', async () => {
  await open();
  for (const [error, kind] of [
    [{ message: 'El número de tu tarjeta está incompleto.' }, 'payment_data'],
    [{ code: 'incomplete_cvc', message: 'private' }, 'payment_data'],
    [{ code: 'paymentFailed', paymentFailed: { declineCode: 'insufficient_funds' } }, 'decline_reported'],
    [{ code: 'paymentFailed', paymentFailed: { declineCode: null } }, 'unconfirmed'],
  ]) {
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error });
    await click(pay);
    const [[submitted], [result]] = recordPaymentActivity.mock.calls.slice(-2);
    expect(submitted).toEqual({ sessionId: first.sessionId, id: expect.any(String), kind: 'confirm' });
    expect(result).toEqual({ ...submitted, kind });
  }
  expect(new Set(recordPaymentActivity.mock.calls.map(([arg]) => arg.id)).size).toBe(4);
});

it('does not block Stripe or convert a failed name update into a confirmation attempt', async () => {
  await openDownsell();
  checkout.updateIndividualName.mockRejectedValueOnce(new Error('offline'));
  await click(pay);
  expect(recordPaymentActivity.mock.calls.map(([arg]) => arg.kind)).toEqual(['interrupted']);
  recordPaymentActivity.mockRejectedValueOnce(new Error('unavailable'));
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledOnce();
});

it('records an incomplete Payment Element without reading its fields or blocking a wallet', async () => {
  await open();
  changePayment({ complete: false, value: { type: 'card' } });
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'incomplete_number' } });
  await click(pay);
  expect(recordPaymentActivity.mock.calls.map(([arg]) => arg.kind)).toEqual(['incomplete']);
  changePayment({ complete: false, value: { type: 'apple_pay' } });
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledTimes(2);
  expect(recordPaymentActivity.mock.calls.at(-1)[0].kind).toBe('confirm');
  // A validation in a wording the checkout does not recognize keeps the missing details.
  // Without that signal, or with a failed payment, the cause stays unclassified.
  const unknown = { code: null, message: 'Dane karty są niekompletne.' };
  for (const [complete, error, kinds] of [
    [false, unknown, ['incomplete']],
    [true, unknown, ['confirm', 'unconfirmed']],
    [false, { code: 'paymentFailed', paymentFailed: { declineCode: null } }, ['incomplete', 'unconfirmed']],
  ]) {
    recordPaymentActivity.mockClear();
    changePayment({ complete, value: { type: 'card' } });
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error });
    await click(pay);
    expect(recordPaymentActivity.mock.calls.map(([arg]) => arg.kind)).toEqual(kinds);
  }
});

// Seen in production: a wallet tab is chosen, its sheet returns no payment and Stripe asks for card details.
it('names a wallet left without paying and offers the buyer another way to pay', async () => {
  await open();
  const copy = checkoutConfig(view);
  const answer = { code: null, message: 'Introduce los datos de tu tarjeta.' };
  const kinds = () => recordPaymentActivity.mock.calls.map(([arg]) => arg.kind);
  const alert = () => find('form [role="alert"]').textContent;
  for (const type of ['google_pay', 'apple_pay']) {
    recordPaymentActivity.mockClear();
    await act(async () => changePayment({ complete: true, value: { type } }));
    checkout.confirm.mockResolvedValueOnce({ type: 'error', error: answer });
    await click(pay);
    expect(kinds()).toEqual(['confirm', 'wallet_unfinished']);
    expect(alert()).toBe(copy.confirmError + copy.retryPayment);
  }
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { message: 'Podaj dane karty.' } });
  await click(pay);
  expect(capture).not.toHaveBeenCalled();
  // A payment the wallet did send and Stripe failed stays unclassified, with Stripe's own words.
  recordPaymentActivity.mockClear();
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'paymentFailed', message: 'Stripe', paymentFailed: { declineCode: null } } });
  await click(pay);
  expect(kinds()).toEqual(['confirm', 'unconfirmed']);
  expect(alert()).toBe('Stripe');
  // The same answer on the card tab is about the card.
  recordPaymentActivity.mockClear();
  await act(async () => changePayment({ complete: true, value: { type: 'card' } }));
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: answer });
  await click(pay);
  expect(kinds()).toEqual(['confirm', 'unconfirmed']);
  expect(alert()).toBe(answer.message);
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
  expect(capture.mock.calls.map(([event]) => event.exception.values[0].value)).toEqual(['Stripe', answer.message]);
});

it('changes the promise for a delayed payment, retaining the updated total and email', async () => {
  await open();
  const copy = checkoutConfig(view);
  expect(find(pay).textContent).toBe(copy.accessPay);
  expect(find(pay + ' .checkout-lock')).toBeTruthy();
  await act(async () => changePayment({ value: { type: 'oxxo' } }));
  await click(extra);
  expect(find(pay).textContent).toBe(copy.deferredPay);
  expect(find('.checkout-summary-toggle').textContent).toContain('36.00');
  expect(find('form').textContent).toContain(copy.confirmedAccess);
  await act(async () => changePayment({ value: { type: 'apple_pay' } }));
  expect(find(pay).textContent).toBe(copy.accessPay);
  expect(find('form').textContent).not.toContain(copy.confirmedAccess);
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
});

it.each([true, false])('respects the exit setting (%s) when returning to the offer', async enabled => {
  const current = { ...view, home: 'custom', subdomain: 'back-' + enabled, content: shownCheckout({ checkout: { showExit: enabled } }, 'es') };
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries: ['/checkout'] },
    createElement(Routes, null,
      createElement(Route, { path: '/checkout', element: createElement(CheckoutView, { view: current, via: 'path' }) }),
      createElement(Route, { path: '/', element: createElement('p', { id: 'landing' }, 'Landing') })))));
  await act(async () => vi.advanceTimersByTimeAsync(300));
  await click('.checkout-back');
  if (enabled) {
    expect(find('[role=dialog]').textContent).toContain('Espera un segundo.');
    expect(find('#landing')).toBeNull();
    await click('[role=dialog] button[data-variant=link]');
    await act(async () => vi.advanceTimersByTimeAsync(100));
  }
  expect(find('#landing')).toBeTruthy();
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it('can retry loading the payment field without another order or losing the contact', async () => {
  elementFailure = new Error('offline');
  await open();
  expect(find(pay).disabled).toBe(true);
  elementFailure = null;
  await retry();
  expect(find(pay).disabled).toBe(false);
  expect(find('input[name=email]').value).toBe('ana@example.com');
  expect(start).toHaveBeenCalledOnce();
});

it('keeps queued extras locked through a card load failure and retries with the final cart', async () => {
  elementFailure = new Error('offline');
  await open();
  const adding = Promise.withResolvers();
  const removing = Promise.withResolvers();
  update.mockReturnValueOnce(adding.promise).mockReturnValueOnce(removing.promise);
  await click(extra);
  await click(extra);
  elementFailure = null;
  await retry();
  expect(find(pay).disabled).toBe(true);
  await click(pay);
  expect(checkout.confirm).not.toHaveBeenCalled();
  await act(async () => adding.resolve({ total: 3600, currency: 'USD' }));
  await retry();
  expect(find(pay).disabled).toBe(true);
  expect(update.mock.calls.map(([args]) => args.upsellProductIds)).toEqual([['extra'], []]);
  await act(async () => removing.resolve({ total: 2700, currency: 'USD' }));
  await retry();
  expect(find(pay).disabled).toBe(false);
  expect(find('.checkout-summary-toggle').textContent).toContain('27.00');
  expect(checkout.total.total.minorUnitsAmount).toBe(2700);
  expect(start).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledTimes(2);
});

it('remounts the payment element with the last saved extras without replaying them', async () => {
  elementFailure = new Error('offline');
  await open();
  await click(extra);
  elementFailure = null;
  await retry();
  expect(update).toHaveBeenCalledOnce();
  expect(find(pay).disabled).toBe(false);
  expect(checkout.total.total.minorUnitsAmount).toBe(3600);
});

it('checks the amount on submit without an individual name update', async () => {
  await open();
  checkout.total = session(1).total;
  await click(pay);
  expect(checkout.updateIndividualName).not.toHaveBeenCalled();
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find('form').textContent).toContain(checkoutConfig(view).changedError);
});

it.each([['other@example.com', ''], ['Ａna@example.com', 'Ana']])('retains the hidden quiz name only for the same email key (%s)', async (address, name) => {
  await open();
  const email = find('input[name=email]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(email, address);
    email.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(801));
  expect(save).toHaveBeenCalledWith({ sessionId: first.sessionId, email: address, name });
});

it('leaves the cart and the in-flight confirmation alone at 00:00 and only renews at the real expiry', async () => {
  start.mockResolvedValueOnce({ ...first, expiresAt: Date.now() + 960000 });
  await open();
  expect(find('[role=timer]').textContent).toBe('14:59');
  await click(extra);
  await act(async () => vi.advanceTimersByTimeAsync(898000));
  expect(Array.from(document.querySelectorAll('[role=timer]'), timer => timer.textContent)).toEqual(['00:01', '00:01']);
  const field = find('#stripe-field');
  const confirmation = Promise.withResolvers();
  checkout.confirm.mockReturnValueOnce(confirmation.promise);
  await click(pay);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(find('[role=timer]')).toBeNull();
  expect(find('#stripe-field')).toBe(field);
  expect(find(extra).getAttribute('aria-pressed')).toBe('true');
  expect(find(pay).disabled).toBe(true);
  expect(start).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledOnce();
  expect(checkout.confirm).toHaveBeenCalledOnce();
  await act(async () => confirmation.resolve({ type: 'error', error: { code: 'card_declined' } }));
  expect(find('.checkout-summary-toggle').textContent).toContain('36.00');
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(find(pay).textContent).toBe(checkoutConfig(view).renew);
  await click(pay);
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(start.mock.calls[1][0].attemptId).not.toBe(start.mock.calls[0][0].attemptId);
  expect(start.mock.calls[1][0].upsellProductIds).toEqual(['extra']);
  expect(find('input[name=email]').value).toBe('ana@example.com');
  expect(find('[role=timer]')).toBeNull();
});

it('disables a recovered checkout edited in another tab even for an equal total', async () => {
  const cartReturn = { token: crypto.randomUUID(), view: { upsellProductIds: [] } };
  cartStatus = 'changed';
  const render = () => act(async () => root.render(createElement(MemoryRouter, null, createElement(CheckoutView, {
    view, via: 'path', cartReturn, initialBuyer: { email: 'buyer@example.com' },
  }))));
  await render();
  await act(async () => vi.advanceTimersByTimeAsync(300));
  await act(async () => { await vi.waitFor(() => expect(start).toHaveBeenCalledOnce()); });
  expect(find(pay).disabled).toBe(true);
  await act(async () => { submit(); });
  expect(checkout.confirm).not.toHaveBeenCalled();
  update.mockResolvedValueOnce({ total: 2700, currency: 'USD' });
  await retry();
  expect(update.mock.calls[0][0].upsellProductIds).toEqual([]);
  expect(find(pay).disabled).toBe(true);
  // Simulate the Convex subscription receiving the matching cart.
  cartStatus = 'open';
  await render();
  expect(find(pay).disabled).toBe(false);
});

it('charges the Spanish total after individual, joint and removal actions with just one update per action', async () => {
  sessionStorage.setItem(storageKeys.visitorCountry, 'ES');
  rates = { base: 'USD', fetchedAt: Date.now(), rates: { EUR: 0.9 } };
  const offer = {
    main: { productId: 'book', name: 'VRF', price: 1500 }, bonuses: [],
    upsells: [
      { productId: 'a', name: 'Manual', price: 900 },
      { productId: 'b', name: 'Errores', price: 700 },
      { productId: 'c', name: 'Inverter', price: 1000 },
    ],
  };
  const eur = amount => ({ ...session(amount), currency: 'eur' });
  Object.assign(checkout, eur(1300));
  checkout.runServerUpdate.mockImplementation(async callback => {
    const result = await callback();
    Object.assign(checkout, eur(result.total));
    return { type: 'success', session: eur(result.total) };
  });
  start.mockResolvedValueOnce({ ...first, currency: 'EUR', total: 1300 });
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(VisitorRatesProvider, null,
    createElement(CheckoutView, { view: { ...view, offer }, via: 'path', initialBuyer: { email: 'ana@example.com' } })))));
  await act(async () => vi.advanceTimersByTimeAsync(300));
  expect(start.mock.calls[0][0]).toMatchObject({ currency: 'EUR', upsellProductIds: [] });
  expect(find('.checkout-summary-toggle').textContent).toMatch(/13\s*€/);
  const items = document.querySelectorAll(extra);
  for (const [index, total, ids] of [[1, 19, ['b']], ['all', 36, ['a', 'b', 'c']], [2, 27, ['a', 'b']], ['all', 36, ['a', 'b', 'c']], [1, 30, ['a', 'c']]]) {
    const button = index === 'all' ? find('.checkout-bundle') : items[index];
    update.mockResolvedValueOnce({ total: total * 100, currency: 'EUR' });
    await act(async () => button.click());
    expect(update.mock.calls.at(-1)[0].upsellProductIds).toEqual(ids);
    expect(find(pay).disabled).toBe(false);
    expect(find('.checkout-summary-toggle').textContent).toContain(total.toString());
    expect(find(pay).textContent).toBe(checkoutConfig(view).accessPay);
    if (ids.length === 3) expect(find('.checkout-bundle')).toBeNull();
    else expect(find('.checkout-bundle').textContent).not.toContain('€');
  }
  expect(update).toHaveBeenCalledTimes(5);
  expect(start).toHaveBeenCalledOnce();
  sessionStorage.removeItem(storageKeys.visitorCountry);
});


const wallet = email => ({ expressPaymentType: 'apple_pay', billingDetails: { email }, paymentFailed: vi.fn() });

it('shows two express rows on mobile and switches to one desktop row without restarting checkout', async () => {
  const width = window.innerWidth;
  try {
    window.happyDOM.setViewport({ width: 1366 });
    methods = { link: true, googlePay: true };
    await open();
    const card = find('#stripe-field');
    const email = find('input[name=email]');
    expect(express.options.layout).toMatchObject({ maxColumns: 2, maxRows: 1 });
    await act(async () => window.happyDOM.setViewport({ width: 390 }));
    expect(express.options.layout).toMatchObject({ maxColumns: 1, maxRows: 2 });
    await act(async () => window.happyDOM.setViewport({ width: 1366 }));
    expect(express.options.layout).toMatchObject({ maxColumns: 2, maxRows: 1 });
    expect(find('#stripe-field')).toBe(card);
    expect(find('input[name=email]')).toBe(email);
    expect(start).toHaveBeenCalledOnce();
  } finally {
    await act(async () => window.happyDOM.setViewport({ width }));
  }
});

it('offers express payment above the visible email and uses the wallet only when the field is blank', async () => {
  methods = { applePay: true };
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(CheckoutView, { view, via: 'path' }))));
  await act(async () => vi.advanceTimersByTimeAsync(300));
  const field = find('input[name=email]');
  expect(field.value).toBe('');
  expect(find('#wallet').compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(find('#wallet').parentElement.hasAttribute('inert')).toBe(false);
  const event = wallet('wallet@example.com');
  await act(async () => changePayment({ complete: false, value: { type: 'card' } }));
  await act(async () => express.onConfirm(event));
  expect(setDeliveryEmail).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, attemptId: start.mock.calls[0][0].attemptId, email: 'wallet@example.com' });
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'wallet@example.com', expressCheckoutConfirmEvent: event });
  expect(recordPaymentActivity.mock.calls.map(([arg]) => arg.kind)).toEqual(['confirm']);
  expect(event.paymentFailed).not.toHaveBeenCalled();
});

it('requires an email when neither checkout nor wallet supplied one', async () => {
  methods = { link: true };
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(CheckoutView, { view, via: 'path' }))));
  await act(async () => vi.advanceTimersByTimeAsync(300));
  const event = wallet(undefined);
  await act(async () => express.onConfirm(event));
  expect(event.paymentFailed).toHaveBeenCalledOnce();
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(find('form').textContent).toContain(checkoutConfig(view).emailError);
  expect(find('input[name=email]').disabled).toBe(false);
  expect(document.activeElement).toBe(find('input[name=email]'));
});

it('does not replace an invalid typed address with the wallet address', async () => {
  methods = { link: true };
  await open();
  const field = find('input[name=email]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'incomplete@');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const event = wallet('valid@example.com');
  await act(async () => express.onConfirm(event));
  expect(checkout.confirm).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('incomplete@');
});

it('blocks express confirmation during cart changes and preserves the explicit delivery email', async () => {
  methods = { googlePay: true };
  await open();
  const pending = Promise.withResolvers();
  update.mockReturnValueOnce(pending.promise);
  await click(extra);
  const blocked = wallet('other@example.com');
  expect(find('#wallet').parentElement.hasAttribute('inert')).toBe(true);
  await act(async () => express.onConfirm(blocked));
  expect(blocked.paymentFailed).toHaveBeenCalledOnce();
  expect(checkout.confirm).not.toHaveBeenCalled();
  await act(async () => pending.resolve({ total: 3600, currency: 'USD' }));
  const event = wallet('other@example.com');
  await act(async () => { express.onConfirm(event); submit(); });
  expect(setDeliveryEmail).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, attemptId: start.mock.calls[0][0].attemptId, email: 'ana@example.com' });
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com', expressCheckoutConfirmEvent: event });
  expect(start).toHaveBeenCalledOnce();
});

it('waits for the recipient before charging and lets the buyer retry when it cannot be saved', async () => {
  methods = { link: true };
  await open();
  const pending = Promise.withResolvers();
  setDeliveryEmail.mockReturnValueOnce(pending.promise);
  const event = wallet('different@example.com');
  await act(async () => { express.onConfirm(event); });
  expect(checkout.confirm).not.toHaveBeenCalled();
  await act(async () => pending.resolve(false));
  expect(event.paymentFailed).toHaveBeenCalledOnce();
  expect(checkout.confirm).not.toHaveBeenCalled();
  await click(pay);
  expect(setDeliveryEmail).toHaveBeenCalledTimes(2);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
});

it('leaves the card and email usable when express methods are unavailable or fail', async () => {
  await open();
  expect(find('#wallet').parentElement.hasAttribute('inert')).toBe(true);
  await act(async () => express.onReady({ availablePaymentMethods: { link: true } }));
  expect(find('#wallet').parentElement.hasAttribute('inert')).toBe(false);
  await act(async () => express.onLoadError({}));
  expect(find('#wallet').parentElement.hasAttribute('inert')).toBe(true);
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
});

const secondary = props => act(async () => root.render(createElement(SessionPayment, { ...first, totalLabel: '$27', ...props })));

it('offers the wallets above every secondary form, except when its session still needs a name', async () => {
  methods = { applePay: true };
  await secondary({ askContact: true, requireName: true });
  expect(find('#wallet')).toBeNull();
  expect(find('input[name=name]')).not.toBeNull();
  await secondary({ askContact: true });
  expect(find('input[name=name]')).toBeNull();
  expect(find('#wallet').compareDocumentPosition(find('input[name=email]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(find('#wallet').compareDocumentPosition(find('#stripe-field')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('saves the recipient of an offer before a wallet charges it, and does not charge when it cannot', async () => {
  methods = { googlePay: true };
  const attemptId = 'b3a1c0de-0000-4000-8000-000000000001';
  await secondary({ askContact: true, deliveryAttempt: attemptId });
  const event = wallet('wallet@example.com');
  await act(async () => express.onConfirm(event));
  expect(setDeliveryEmail).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, attemptId, email: 'wallet@example.com' });
  expect(checkout.updateIndividualName).not.toHaveBeenCalled();
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'wallet@example.com', expressCheckoutConfirmEvent: event });
  expect(event.paymentFailed).not.toHaveBeenCalled();
  expect(paymentInfo.mock.calls.at(-1)[4]).toBe(false);

  setDeliveryEmail.mockResolvedValueOnce(false);
  const refused = wallet('wallet@example.com');
  await act(async () => express.onConfirm(refused));
  expect(refused.paymentFailed).toHaveBeenCalledOnce();
  expect(checkout.confirm).toHaveBeenCalledOnce();
  // The card follows the same rule on this form.
  setDeliveryEmail.mockClear();
  await secondary({ askContact: true, deliveryAttempt: attemptId, initialBuyer: { email: 'ana@example.com' } });
  await click(pay);
  expect(setDeliveryEmail).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, attemptId, email: 'ana@example.com' });
  expect(checkout.confirm).toHaveBeenLastCalledWith({ email: 'ana@example.com' });
});

it('lets a wallet pay a post-purchase with the email of its session and without choosing a recipient', async () => {
  methods = { link: true };
  checkout.email = 'ana@example.com';
  await secondary({ redirectProof: 'cs_test_parent' });
  expect(find('input[name=email]')).toBeNull();
  const event = wallet('other@example.com');
  await act(async () => express.onConfirm(event));
  expect(setDeliveryEmail).not.toHaveBeenCalled();
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ expressCheckoutConfirmEvent: event });
  expect(event.paymentFailed).not.toHaveBeenCalled();
  // Meta counts this payment as the additional purchase, as the card does.
  expect(paymentInfo.mock.calls.at(-1)[4]).toBe(true);
});

it('runs the retry check, not the recipient shortcut, before a wallet confirms a returned payment', async () => {
  methods = { applePay: true };
  checkout.status = { type: 'open' };
  const beforeConfirm = vi.fn(async () => true);
  await secondary({ askContact: true, deliveryAttempt: 'b3a1c0de-0000-4000-8000-000000000002', beforeConfirm });
  const event = wallet('wallet@example.com');
  await act(async () => express.onConfirm(event));
  expect(beforeConfirm).toHaveBeenCalledExactlyOnceWith('wallet@example.com');
  expect(setDeliveryEmail).not.toHaveBeenCalled();
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'wallet@example.com', expressCheckoutConfirmEvent: event });
});

it('offers the wallets on a returned payment, except when its session still needs a name', async () => {
  methods = { googlePay: true };
  const retry = prepareReturn();
  await returnPage();
  await act(async () => {});
  expect(find('#wallet').compareDocumentPosition(find('input[name=email]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const event = wallet('wallet@example.com');
  await act(async () => express.onConfirm(event));
  expect(resume).toHaveBeenCalledTimes(2);
  expect(setDeliveryEmail).toHaveBeenCalledExactlyOnceWith({ sessionId: first.sessionId, attemptId: 'attempt', email: 'ana@example.com' });
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com', expressCheckoutConfirmEvent: event });

  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement('div')));
  resume.mockResolvedValue({ ...retry, requireName: true });
  await returnPage();
  await act(async () => {});
  expect(find('input[name=name]')).not.toBeNull();
  expect(find('#wallet')).toBeNull();
});

const rememberButton = 'form p button[type=button]';

it.each(['save', 'without', 'implicit', 'implicit-off', 'express'])('keeps the CTA and records the current card choice (%s)', async mode => {
  const { cardVisitFor, forgetCardVisit } = await import('../src/storefront/card-visit.js');
  forgetCardVisit();
  const localWrites = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: localWrites, removeItem: vi.fn() });
  const cardVisit = crypto.randomUUID();
  start.mockResolvedValue({ ...first, cardVisit });
  await open();
  const label = find(pay).textContent;
  expect(find(rememberButton)).toBeNull();
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  expect(find(pay).textContent).toBe(label);
  expect(find(pay).querySelector('.checkout-lock')).not.toBeNull();
  const toggle = find(rememberButton);
  expect(toggle.textContent).toBe('No recordarme');
  // Three lines: what the buyer accepts, with Stripe's own pages; the current choice; Stripe's mark.
  const [terms, notice, mark] = toggle.closest('div').querySelectorAll('p');
  expect(terms.textContent).toBe('Al continuar, aceptas los Términos de servicio y la Política de privacidad de Stripe.');
  expect([...terms.querySelectorAll('a')].map(link => [link.textContent, link.href, link.target])).toEqual([
    ['Términos de servicio', 'https://stripe.com/legal/consumer', '_blank'],
    ['Política de privacidad', 'https://stripe.com/privacy', '_blank'],
  ]);
  expect(notice.textContent).toBe('Stripe te recordará para que pagues más rápido. No recordarme');
  expect(mark.textContent.trim()).toBe('Powered by');
  expect(mark.querySelector('svg').getAttribute('aria-label')).toBe('Stripe');
  const saveCard = mode === 'save' || mode === 'implicit';
  if (mode === 'without' || mode === 'implicit-off') {
    await click(rememberButton);
    expect(notice.textContent).toBe('Stripe no te recordará. Recordarme');
    expect(checkout.confirm).not.toHaveBeenCalled();
    expect(setDeliveryEmail).not.toHaveBeenCalled();
    expect(recordPaymentActivity).not.toHaveBeenCalled();
  }
  if (mode === 'express') await act(async () => express.onConfirm({ expressPaymentType: 'link' }));
  else if (mode.startsWith('implicit')) await act(async () => submit());
  else await click(pay);
  expect(setDeliveryEmail.mock.calls[0][0]).toMatchObject({ visit: cardVisit, saveCard });
  expect(checkout.confirm).toHaveBeenCalledOnce();
  expect(checkout.confirm.mock.calls[0][0].savePaymentMethod).toBe(mode === 'express' ? undefined : saveCard);
  expect(cardVisitFor(first.sessionId)).toBe(saveCard ? cardVisit : undefined);
  expect(JSON.stringify(sessionStorage)).not.toContain(cardVisit);
  expect(JSON.stringify(localWrites.mock.calls)).not.toContain(cardVisit);
  expect(cardVisitFor('cs_test_other')).toBeUndefined();
  window.dispatchEvent(new Event('pagehide'));
  expect(cardVisitFor(first.sessionId)).toBeUndefined();
});

it('keeps the opt-out when reloading Stripe but starts fresh on a new session', async () => {
  start.mockResolvedValue({ ...first, cardVisit: crypto.randomUUID() });
  await open();
  const selectCard = () => act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  await selectCard();
  await click(rememberButton);
  await act(async () => failElement({ error: new Error('offline') }));
  await retry();
  await selectCard();
  expect(find(rememberButton).textContent).toBe('Recordarme');
  expect(start).toHaveBeenCalledOnce();
  start.mockResolvedValue({ ...first, sessionId: 'cs_test_new', clientSecret: 'secret_new', cardVisit: crypto.randomUUID(), total: 2025 });
  Object.assign(checkout, session(2025));
  await renderOffer();
  await click('main .wheel-action');
  await selectCard();
  expect(find(rememberButton).textContent).toBe('No recordarme');
  expect(checkout.confirm).not.toHaveBeenCalled();
});

it.each(['checkout', 'oferta'])('keeps the card choice through declines and method changes in %s', async page => {
  const total = page === 'checkout' ? 2700 : 2025;
  start.mockResolvedValue({ ...first, total, cardVisit: crypto.randomUUID(), requireName: false });
  Object.assign(checkout, session(total));
  if (page === 'checkout') await open();
  else { await renderOffer(); await click('main .wheel-action'); }
  const select = type => act(async () => changePayment({ value: { type }, complete: true }));
  await select('card');
  await click(rememberButton);
  await click(rememberButton);
  expect(find(rememberButton).textContent).toBe('No recordarme');
  await click(rememberButton);
  expect(checkout.confirm).not.toHaveBeenCalled();
  checkout.confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'card_declined', message: 'Declined' } });
  await click(pay);
  await select('apple_pay');
  expect(find(rememberButton)).toBeNull();
  await select('card');
  expect(find(rememberButton).textContent).toBe('Recordarme');
  await act(async () => submit());
  expect(setDeliveryEmail.mock.calls.map(([args]) => args.saveCard)).toEqual([false, false]);
  expect(checkout.confirm.mock.calls.map(([args]) => args.savePaymentMethod)).toEqual([false, false]);
  expect(start).toHaveBeenCalledOnce();
});

async function renderOffer(cartReturn) {
  const offerView = { ...view, downsell: { percent: 25, price: 2025, finalPercent: 35, finalPrice: 1755 } };
  const initialEntries = [{ pathname: '/oferta', state: { buyer: { email: 'ana@example.com' } } }];
  await act(async () => root.render(createElement(MemoryRouter, { initialEntries },
    createElement(Routes, null,
      createElement(Route, { path: '/oferta', element: createElement(DownsellOffer, { view: offerView, via: 'path', cartReturn }) }),
      createElement(Route, { path: '/post-purchase', element: createElement('div', { id: 'receipt' }) })))));
}

it.each(['checkout', 'oferta'])('hides both save options for a recovered %s without visit proof', async page => {
  const total = page === 'checkout' ? 2700 : 2025;
  start.mockResolvedValue({ ...first, total, hideSaveOption: true, requireName: false });
  Object.assign(checkout, session(total));
  if (page === 'checkout') await open();
  else { await renderOffer(); await click('main .wheel-action'); }
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  expect(find(rememberButton)).toBeNull();
  expect(providerOptions.elementsOptions.savedPaymentMethod).toEqual({ enableSave: 'never', enableRedisplay: 'never' });
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
});

it.each(['checkout', 'oferta'])('pays normally in %s if saving was disabled while the form was open', async page => {
  const { cardVisitFor, forgetCardVisit } = await import('../src/storefront/card-visit.js');
  forgetCardVisit();
  const total = page === 'checkout' ? 2700 : 2025;
  start.mockResolvedValue({ ...first, total, cardVisit: crypto.randomUUID(), requireName: false });
  Object.assign(checkout, session(total));
  if (page === 'checkout') await open();
  else { await renderOffer(); await click('main .wheel-action'); }
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  setDeliveryEmail.mockResolvedValueOnce('without_saving');
  find(pay).focus();
  await click(pay);
  expect(setDeliveryEmail.mock.calls[0][0].saveCard).toBe(true);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com', savePaymentMethod: false });
  expect(cardVisitFor(first.sessionId)).toBeUndefined();
  expect(document.body.textContent).not.toContain(checkoutConfig(view).confirmError);
});

it.each([false, true])('opens /oferta, uses the selected price and carries the visit to the receipt (final=%s)', async final => {
  const { cardVisitFor, forgetCardVisit } = await import('../src/storefront/card-visit.js');
  const cardVisit = crypto.randomUUID();
  const total = final ? 1755 : 2025;
  start.mockResolvedValue({ ...first, total, cardVisit, requireName: false });
  Object.assign(checkout, session(total));
  await renderOffer();
  expect(start).not.toHaveBeenCalled();
  if (final) await click('main button[data-variant=ghost]');
  expect(start).not.toHaveBeenCalled();
  await click(final ? '[role=dialog] .wheel-action' : 'main .wheel-action');
  expect(start).toHaveBeenCalledOnce();
  const request = start.mock.calls[0][0];
  expect(request).toMatchObject({ downsell: true, finalDownsell: final, upsellProductIds: [],
    oneClick: true, cardRetryKey: expect.any(String), emailOnly: true });
  expect(find(pay).textContent).toContain(final ? '17.55' : '20.25');
  expect(find('input[name=name]')).toBeNull();
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  expect(find(rememberButton).textContent).toBe('No recordarme');
  find(pay).focus();
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({
    email: 'ana@example.com', savePaymentMethod: true, redirect: 'if_required',
  });
  expect(find('#receipt')).not.toBeNull();
  expect(cardVisitFor(first.sessionId)).toBe(cardVisit);
  expect(sessionStorage.getItem(storageKeys.redirectProof(first.sessionId))).toBe(request.attemptId);
  forgetCardVisit();
});

it('retries /oferta with the original private key and can opt out before paying', async () => {
  await renderOffer();
  start.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    ...first, total: 2025, cardVisit: crypto.randomUUID(), requireName: false,
  });
  Object.assign(checkout, session(2025));
  await click('main .wheel-action');
  await click('main .wheel-action');
  const { attemptId, cardRetryKey } = start.mock.calls[0][0];
  expect(cardRetryKey).toBeTruthy();
  expect(start.mock.calls[1][0]).toMatchObject({ attemptId, cardRetryKey, retry: true });
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  await click(rememberButton);
  expect(checkout.confirm).not.toHaveBeenCalled();
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com', savePaymentMethod: false });
});

it('does not request a card visit for the /oferta recovery link', async () => {
  const cartReturn = { token: crypto.randomUUID(), view: { buyer: { email: 'ana@example.com' }, finalDownsell: true } };
  start.mockResolvedValue({ ...first, total: 1755, requireName: false });
  Object.assign(checkout, session(1755));
  await renderOffer(cartReturn);
  await click('main .wheel-action');
  // A recovery link hashes its token before starting: that work outlives the click.
  await act(async () => { await vi.waitFor(() => expect(start).toHaveBeenCalledOnce()); });
  const request = start.mock.calls[0][0];
  expect(request).toMatchObject({ returnToken: cartReturn.token, finalDownsell: true });
  expect(request.oneClick).toBeUndefined();
  expect(request.cardRetryKey).toBeUndefined();
  expect(find(pay).textContent).toContain('17.55');
  await act(async () => changePayment({ value: { type: 'card' }, complete: true }));
  expect(find(rememberButton)).toBeNull();
  await click(pay);
  expect(checkout.confirm).toHaveBeenCalledExactlyOnceWith({ email: 'ana@example.com' });
});
