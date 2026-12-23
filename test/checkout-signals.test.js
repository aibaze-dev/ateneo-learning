// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { checkoutDefaults } from '../shared/checkout-copy.js';
import { CheckoutClock, CheckoutCountdown, CheckoutHeader } from '../src/storefront/CheckoutSignals.jsx';
import { sessionDeadline, sessionExpiresAt } from '../shared/checkout-session.js';

let root;
const Body = vi.fn(({ language }) => createElement('div', null,
  createElement(CheckoutHeader, { copy: checkoutDefaults(language) }), createElement(CheckoutClock)));
const render = async (key = 'book', language = 'es') => act(async () => {
  root.render(createElement(CheckoutCountdown, { key }, createElement(Body, { language })));
});
const clocks = () => [...document.querySelectorAll('[role=timer]')].map(timer => timer.textContent);

beforeEach(() => {
  vi.useFakeTimers();
  Body.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shares one countdown, hides both clocks at zero and leaves secure checkout visible', async () => {
  await render();
  expect(document.querySelector('header').textContent).toBe('Pago seguro14:59');
  expect(clocks()).toEqual(['14:59', '14:59']);
  expect(vi.getTimerCount()).toBe(1);
  const stripeDeadline = sessionDeadline(sessionExpiresAt() * 1000);
  await act(async () => vi.advanceTimersByTime(898000));
  expect(clocks()).toEqual(['00:01', '00:01']);
  expect(Body).toHaveBeenCalledOnce();
  await render('book', 'en');
  expect(clocks()).toEqual(['00:01', '00:01']);
  await act(async () => vi.advanceTimersByTime(1000));
  expect(clocks()).toEqual([]);
  expect(document.querySelector('header').textContent).toBe(checkoutDefaults('en').secure);
  expect(vi.getTimerCount()).toBe(0);
  expect(stripeDeadline).toBeGreaterThan(Date.now());
  await act(async () => vi.advanceTimersByTime(1200000));
  await render();
  expect(clocks()).toEqual([]);
  await render('second');
  expect(clocks()).toEqual(['14:59', '14:59']);
});

it('accounts for time in a background tab even without interval ticks', async () => {
  await render();
  for (const [elapsed, expected] of [[120000, ['12:59', '12:59']], [800000, []]]) {
    vi.setSystemTime(Date.now() + elapsed);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(clocks()).toEqual(expected);
  }
});
