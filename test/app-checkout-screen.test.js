// @vitest-environment happy-dom
import { inspect } from 'node:util';
import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { appReturnUrl } from '../shared/app-checkout.js';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { storeLocale } from '../shared/languages.js';
import { appCheckoutCopy, postLabels } from '../shared/purchase-copy.js';
import { storefrontCopy } from '../shared/storefront-copy.js';
import { storageKeys } from '../src/storefront/storage.js';

// The payment page of a purchase made from an offer's app and the page Stripe returns to, as
// the browser mounts them: the server and Stripe are the only things replaced.
const PASS = '0b7e3c1a-52f4-4d8e-9a61-3f2c8d7e5b10';
const SESSION = 'cs_test_app_1';
const APP = 'https://fitness.example.com/inicio?plan=pro#hoy';
const PRODUCT = 'kd7productofixture';
const back = notice => appReturnUrl(APP, notice, PRODUCT);

let view, asked;
// What the address shows each time the server is asked about a pass or a session.
const viewQuery = vi.fn(args => { asked.push(window.location.href); return args === 'skip' ? undefined : view; });
const loadSession = vi.fn();
const check = vi.fn();
const returnStatus = vi.fn();
const other = vi.fn(async () => {});
const confirm = vi.fn();
const checkout = { currency: 'usd', email: 'ana@example.com', status: { type: 'open' }, total: { total: { minorUnitsAmount: 1999 } }, confirm };
vi.mock('convex/react', () => ({
  useAction: ref => ({ 'app_checkout:session': loadSession, 'app_checkout:returnStatus': returnStatus })[getFunctionName(ref)] ?? other,
  useMutation: ref => getFunctionName(ref) === 'app_checkout:check' ? check : other,
  useQuery: (ref, args) => getFunctionName(ref) === 'app_checkout:view' ? viewQuery(args) : undefined,
}));
vi.mock('@stripe/stripe-js/pure', () => ({ loadStripe: () => Promise.resolve(null) }));
vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }) => children,
  useCheckoutElements: () => ({ type: 'success', checkout }),
  ExpressCheckoutElement: () => createElement('div', { id: 'wallet' }),
  PaymentElement: ({ onReady }) => {
    useEffect(() => { onReady(); }, []);
    return createElement('input', { id: 'stripe-field' });
  },
}));

vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
const { default: AppCheckoutRoute } = await import('../src/storefront/AppCheckoutRoute.jsx');
await import('../src/storefront/AppCheckout.jsx');
vi.unstubAllEnvs();

const presentation = { language: 'es', accentColor: '#1d4ed8', colors: { accentColor: '#1d4ed8' }, brandName: 'Fitness', termsUrl: '', privacyUrl: '' };
const look = { presentation, storeName: 'Fitness' };
const open = () => ({
  status: 'open', appUrl: APP, productId: PRODUCT,
  product: { name: 'Calculadora', description: 'Calcula tus macros en segundos.', coverUrl: '' },
  currency: 'USD', total: 1999, compareAtPrice: 3900, email: 'ana@example.com', storeName: 'Fitness', presentation,
  expiresAt: Date.now() + 31 * 60_000,
});
const settled = status => ({ status, appUrl: APP, productId: PRODUCT });
const es = { app: appCheckoutCopy('es'), labels: postLabels({ language: 'es' }), checkout: checkoutConfig({ content: { language: 'es' } }) };
const en = { app: appCheckoutCopy('en'), labels: postLabels({ language: 'en' }), store: storefrontCopy('en') };

let root, replace, assign, reload, logs;
const text = () => document.body.textContent;
const find = selector => document.querySelector(selector);
const settle = async () => { for (let turn = 0; turn < 3; turn++) await act(async () => {}); };
async function mount() {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(BrowserRouter, null, createElement(Routes, null,
    createElement(Route, { path: '/app-checkout', element: createElement(AppCheckoutRoute) }),
    createElement(Route, { path: '/app-checkout/return', element: createElement(AppCheckoutRoute, { returning: true }) })))));
  // The page's code is loaded on demand.
  await settle();
}
async function visit(address) {
  window.history.replaceState(null, '', address);
  await mount();
}
// The same history entry, mounted again from nothing.
async function reloadPage() {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  await mount();
}
const pay = () => act(async () => find('.checkout-pay').click());
const pass = seconds => act(async () => { await vi.advanceTimersByTimeAsync(seconds * 1000); });
const address = () => window.location.pathname + window.location.search + window.location.hash;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  asked = [];
  view = undefined;
  sessionStorage.clear();
  loadSession.mockResolvedValue({ clientSecret: 'secret_1', sessionId: SESSION, orderId: 'order_1', expiresAt: Date.now() + 31 * 60_000, currency: 'USD', total: 1999, requireName: false });
  check.mockResolvedValue(true);
  confirm.mockResolvedValue({ type: 'success' });
  replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  logs = ['log', 'info', 'warn', 'error', 'debug'].map(method => vi.spyOn(console, method).mockImplementation(() => {}));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.useRealTimers();
  document.body.replaceChildren();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the pass', () => {
  it('leaves the address before anything is asked or shown, and a reload still has it', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(address()).toBe('/app-checkout');
    expect(window.history.state.usr).toEqual({ appPass: PASS });
    expect(viewQuery).toHaveBeenCalledWith({ pass: PASS });
    expect(asked.length).toBeGreaterThan(0);
    for (const href of asked) expect(href).not.toContain(PASS);
    expect(text()).toContain('Calculadora');

    viewQuery.mockClear();
    await reloadPage();
    expect(address()).toBe('/app-checkout');
    expect(viewQuery).toHaveBeenCalledWith({ pass: PASS });
    expect(text()).toContain('Calculadora');
    expect(find('.checkout-pay')).not.toBeNull();
  });

  it('is written nowhere: not in the page, the console or the browser storage', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'card_declined', message: 'Your card was declined.' } });
    await pay();
    check.mockRejectedValueOnce(new Error('offline'));
    await pay();
    expect(document.documentElement.outerHTML).not.toContain(PASS);
    expect(inspect(logs.map(spy => spy.mock.calls), { depth: 6 })).not.toContain(PASS);
    // What the page leaves in the tab is the look of the market, by the Stripe session.
    const kept = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index));
    expect(kept).toEqual([storageKeys.appCheckoutLook(SESSION)]);
    expect(kept[0] + sessionStorage.getItem(kept[0])).not.toContain(PASS);
    // The server is the only one told, as the argument of its own functions.
    expect(loadSession).toHaveBeenCalledWith({ pass: PASS });
    expect(check).toHaveBeenCalledWith({ pass: PASS });
  });

  it.each([
    ['no pass', '/app-checkout', undefined],
    ['a pass the server does not know', `/app-checkout#${PASS}`, null],
  ])('shows nothing of any purchase with %s', async (_, url, answer) => {
    view = answer;
    await visit(url);
    expect(find('h1').textContent).toBe(en.store.unavailableTitle);
    expect(text()).toContain(en.store.unavailableOffer);
    expect(find('.checkout-pay, #stripe-field, a[href]')).toBeNull();
    expect(loadSession).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    if (answer === undefined) expect(viewQuery.mock.calls.every(([args]) => args === 'skip')).toBe(true);
  });

  it('shows nothing inside a frame of another site, and asks nothing', async () => {
    vi.stubGlobal('top', {});
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(text()).toBe('');
    expect(viewQuery).not.toHaveBeenCalled();
    expect(loadSession).not.toHaveBeenCalled();
    await reloadPage();
    window.history.replaceState(null, '', `/app-checkout/return?session_id=${SESSION}`);
    await reloadPage();
    expect(text()).toBe('');
    expect(returnStatus).not.toHaveBeenCalled();
  });
});

describe('the payment page', () => {
  it('shows the purchase in the language and the name of its market, with the email it is delivered to', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(document.documentElement.lang).toBe(storeLocale('es'));
    expect(document.documentElement.getAttribute('translate')).toBe('no');
    expect(document.title).toBe('Fitness');
    expect(find('h1').textContent).toBe(es.checkout.title);
    const product = find('.app-checkout-product');
    expect(product.querySelector('h2').textContent).toBe('Calculadora');
    expect(product.textContent).toContain('Calcula tus macros en segundos.');
    expect(product.querySelector('.checkout-product-price strong').textContent).toBe('$19.99');
    expect(product.querySelector('.checkout-product-price del').textContent).toBe('$39.00');
    expect(find('.app-checkout-email').textContent).toBe(es.labels.supportEmail + 'ana@example.com');
    // The email is fixed: the form asks for no contact.
    expect(find('input[name="email"], input[type="email"], .checkout-personal')).toBeNull();
    expect(find('#stripe-field')).not.toBeNull();
    expect(find('.checkout-pay').textContent).toContain('$19.99');
    expect(loadSession).toHaveBeenCalledExactlyOnceWith({ pass: PASS });
    // The page Stripe returns to reads the market's look from this tab.
    expect(JSON.parse(sessionStorage.getItem(storageKeys.appCheckoutLook(SESSION)))).toEqual(look);
  });

  it('leaves the regular price out when the server sends none', async () => {
    view = { ...open(), compareAtPrice: undefined };
    await visit(`/app-checkout#${PASS}`);
    expect(find('.checkout-product-price strong').textContent).toBe('$19.99');
    expect(find('.checkout-product-price del')).toBeNull();
  });

  it('charges only after the server confirms the purchase is still the same', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(check).not.toHaveBeenCalled();
    await pay();
    expect(check).toHaveBeenCalledExactlyOnceWith({ pass: PASS });
    expect(confirm).toHaveBeenCalledOnce();
    expect(check.mock.invocationCallOrder[0]).toBeLessThan(confirm.mock.invocationCallOrder[0]);
    // Stripe takes the buyer to the return page: this one sends nobody anywhere.
    expect(replace).not.toHaveBeenCalled();
  });

  it('does not charge a product whose price or availability changed, and offers the way back', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    check.mockResolvedValueOnce(false);
    await pay();
    expect(confirm).not.toHaveBeenCalled();
    expect(find('[role="alert"]').textContent).toContain(es.app.changed);
    expect(find('.checkout-pay, #stripe-field')).toBeNull();
    const links = [...document.querySelectorAll('a[href]')].filter(link => link.textContent === es.app.back);
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe(back('cancelled'));
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps the buyer on the page after a declined card, to try again', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    confirm.mockResolvedValueOnce({ type: 'error', error: { code: 'card_declined', message: 'Your card was declined.' } });
    await pay();
    expect(text()).toContain('Your card was declined.');
    expect(text()).toContain(es.checkout.retryPayment);
    expect(replace).not.toHaveBeenCalled();
    expect(address()).toBe('/app-checkout');
    expect(find('#stripe-field')).not.toBeNull();
    await pay();
    expect(check).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(replace).not.toHaveBeenCalled();
  });

  it('says so and lets the buyer retry when the check before charging cannot be made', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    check.mockRejectedValueOnce(new Error('offline'));
    await pay();
    expect(confirm).not.toHaveBeenCalled();
    expect(text()).toContain(es.checkout.confirmError);
    expect(text()).not.toContain(es.app.changed);
    await pay();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('goes back to the app without paying by replacing the page, with «cancelled»', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    const link = find('a.checkout-back');
    expect(link.textContent).toBe(es.app.back);
    expect(link.getAttribute('href')).toBe(back('cancelled'));
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(click); });
    // The link's own navigation would leave this page in the history.
    expect(click.defaultPrevented).toBe(true);
    expect(replace).toHaveBeenCalledExactlyOnceWith('https://fitness.example.com/inicio?plan=pro&ateneo=cancelled&product=kd7productofixture#hoy');
    expect(assign).not.toHaveBeenCalled();
  });

  it('offers a retry when the payment form cannot be prepared', async () => {
    loadSession.mockResolvedValueOnce(null);
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(text()).toContain(es.checkout.sessionError);
    expect(find('#stripe-field')).toBeNull();
    // The purchase and the way back stay on screen.
    expect(text()).toContain('Calculadora');
    expect(find('a.checkout-back')).not.toBeNull();
    const retry = [...document.querySelectorAll('button')].find(button => button.textContent === es.checkout.retry);
    await act(async () => retry.click());
    expect(loadSession).toHaveBeenCalledTimes(2);
    expect(find('#stripe-field')).not.toBeNull();
  });

  it('stops taking the payment when its session runs out', async () => {
    vi.useFakeTimers();
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(find('.checkout-pay')).not.toBeNull();
    await pass(29 * 60);
    expect(find('.checkout-pay')).not.toBeNull();
    await pass(60);
    expect(find('.checkout-pay, #stripe-field')).toBeNull();
    expect(find('h1').textContent).toBe(es.app.endedTitle);
    expect(find('a.purchase-open').getAttribute('href')).toBe(back('cancelled'));
    expect(replace).not.toHaveBeenCalled();
  });

  it.each(['paid', 'pending'])('shows no form for a purchase already %s: «back» after paying returns to the app', async status => {
    view = settled(status);
    await visit('/app-checkout');
    window.history.replaceState({ usr: { appPass: PASS } }, '', '/app-checkout');
    await reloadPage();
    expect(viewQuery).toHaveBeenCalledWith({ pass: PASS });
    expect(find('.checkout-pay, #stripe-field, form')).toBeNull();
    expect(loadSession).not.toHaveBeenCalled();
    expect(text()).not.toContain('ana@example.com');
    expect(replace).toHaveBeenCalledExactlyOnceWith(back(status));
    expect(assign).not.toHaveBeenCalled();
  });

  it('sends the buyer back as soon as the purchase on screen is paid', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    expect(replace).not.toHaveBeenCalled();
    view = settled('paid');
    await reloadPage();
    expect(find('.checkout-pay, form')).toBeNull();
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('paid'));
  });

  it('says a purchase that can no longer be paid is over, with the way back and nothing of the order', async () => {
    view = settled('ended');
    await visit(`/app-checkout#${PASS}`);
    expect(find('h1').textContent).toBe(en.app.endedTitle);
    expect(find('.checkout-pay, #stripe-field, form')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    const link = find('a[href]');
    expect(link.textContent).toBe(en.app.back);
    expect(link.getAttribute('href')).toBe(back('cancelled'));
    await act(async () => link.click());
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('cancelled'));
  });

  it.each([['paid', en.labels.paidTitle], ['pending', en.labels.pendingTitle], ['ended', en.app.endedTitle]])(
    'stays with a message when a %s purchase has no app to go back to', async (status, title) => {
      view = { status, appUrl: null, productId: PRODUCT };
      await visit(`/app-checkout#${PASS}`);
      expect(find('h1').textContent).toBe(title);
      expect(find('a[href], form')).toBeNull();
      expect(replace).not.toHaveBeenCalled();
    });

  it('starts over when the browser restores it as it was left', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it('loads no pixel and no session recording', async () => {
    view = open();
    await visit(`/app-checkout#${PASS}`);
    await pay();
    view = settled('paid');
    await reloadPage();
    expect(window.fbq).toBeUndefined();
    expect(window._fbq).toBeUndefined();
    expect(window.clarity).toBeUndefined();
    expect([...document.querySelectorAll('script, noscript, img[src*="facebook"]')]).toEqual([]);
  });
});

describe('the return from Stripe', () => {
  const RETURN = `/app-checkout/return?session_id=${SESSION}`;
  const answer = status => ({ status, appUrl: APP, productId: PRODUCT });

  it('takes the session out of the address before asking, and a reload still has it', async () => {
    returnStatus.mockImplementation(async () => { asked.push(window.location.href); return answer('pending'); });
    await visit(RETURN);
    expect(address()).toBe('/app-checkout/return');
    expect(window.history.state.usr).toEqual({ appSession: SESSION });
    expect(returnStatus).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION });
    expect(asked).toEqual([expect.not.stringContaining(SESSION)]);
    await reloadPage();
    expect(returnStatus).toHaveBeenLastCalledWith({ sessionId: SESSION });
  });

  it.each(['paid', 'failed'])('goes back to the app at once with «%s»', async status => {
    vi.useFakeTimers();
    returnStatus.mockResolvedValue(answer(status));
    await visit(RETURN);
    expect(replace).toHaveBeenCalledExactlyOnceWith(back(status));
    expect(assign).not.toHaveBeenCalled();
    await pass(60);
    expect(returnStatus).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledOnce();
  });

  it('waits up to 30 seconds for a payment still being confirmed, then goes back with «pending»', async () => {
    vi.useFakeTimers();
    sessionStorage.setItem(storageKeys.appCheckoutLook(SESSION), JSON.stringify(look));
    returnStatus.mockResolvedValue(answer('pending'));
    await visit(RETURN);
    // In the language and the name of the market the payment page was shown in.
    expect(document.documentElement.lang).toBe(storeLocale('es'));
    expect(document.title).toBe('Fitness');
    expect(find('h1').textContent).toBe(es.labels.pendingTitle);
    expect(find('[role="status"]').textContent).toBe(es.app.pendingText);
    expect(find('a[href]')).toBeNull();
    expect(returnStatus).toHaveBeenCalledOnce();
    await pass(3);
    expect(returnStatus).toHaveBeenCalledTimes(2);
    await pass(26);
    expect(replace).not.toHaveBeenCalled();
    await pass(1);
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('pending'));
    const calls = returnStatus.mock.calls.length;
    await pass(60);
    expect(returnStatus).toHaveBeenCalledTimes(calls);
    expect(replace).toHaveBeenCalledOnce();
  });

  it('goes back with «paid» as soon as the confirmation arrives', async () => {
    vi.useFakeTimers();
    returnStatus.mockResolvedValueOnce(answer('pending')).mockResolvedValueOnce(answer('pending')).mockResolvedValue(answer('paid'));
    await visit(RETURN);
    expect(find('h1').textContent).toBe(en.labels.pendingTitle);
    expect(text()).toContain(en.app.pendingText);
    await pass(3);
    expect(replace).not.toHaveBeenCalled();
    await pass(3);
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('paid'));
    await pass(60);
    expect(returnStatus).toHaveBeenCalledTimes(3);
  });

  it('goes back with «failed» when Stripe says, while waiting, that the payment was not made', async () => {
    vi.useFakeTimers();
    returnStatus.mockResolvedValueOnce(answer('pending')).mockResolvedValue(answer('failed'));
    await visit(RETURN);
    await pass(3);
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('failed'));
  });

  it.each([
    ['a session that is not of a purchase from an app', RETURN, null],
    ['no session', '/app-checkout/return', null],
  ])('shows a neutral message and no link with %s', async (_, url, result) => {
    returnStatus.mockResolvedValue(result);
    await visit(url);
    expect(find('h1').textContent).toBe(en.store.unavailableTitle);
    expect(find('a[href]')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    if (!url.includes('session_id')) expect(returnStatus).not.toHaveBeenCalled();
  });

  it.each([['paid', en.labels.paidTitle], ['failed', en.labels.failedTitle]])(
    'stays with a message when a %s purchase has no app to go back to', async (status, title) => {
      returnStatus.mockResolvedValue({ status, appUrl: null, productId: PRODUCT });
      await visit(RETURN);
      expect(find('h1').textContent).toBe(title);
      expect(find('a[href]')).toBeNull();
      expect(replace).not.toHaveBeenCalled();
    });

  it('keeps asking through a failed request, and offers a retry when none could be made', async () => {
    vi.useFakeTimers();
    returnStatus.mockRejectedValue(new Error('offline'));
    await visit(RETURN);
    expect(find('h1').textContent).toBe(en.labels.pendingTitle);
    await pass(30);
    expect(find('h1').textContent).toBe(en.store.errorTitle);
    expect(replace).not.toHaveBeenCalled();
    returnStatus.mockResolvedValue(answer('paid'));
    const retry = [...document.querySelectorAll('button')].find(button => button.textContent === en.store.errorRetry);
    await act(async () => retry.click());
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('paid'));
  });

  it('goes back with what it last knew when the requests start failing', async () => {
    vi.useFakeTimers();
    returnStatus.mockResolvedValueOnce(answer('pending')).mockRejectedValue(new Error('offline'));
    await visit(RETURN);
    await pass(30);
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('pending'));
  });

  it('never stays in the history: the app takes its place', async () => {
    returnStatus.mockResolvedValue(answer('paid'));
    await visit(RETURN);
    expect(replace).toHaveBeenCalledExactlyOnceWith(back('paid'));
    expect(assign).not.toHaveBeenCalled();
    expect(find('a[href]')).toBeNull();
    expect(window.fbq).toBeUndefined();
    expect(window.clarity).toBeUndefined();
  });
});
