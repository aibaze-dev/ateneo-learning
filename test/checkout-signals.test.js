// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { checkoutDefaults } from '../shared/checkout-copy.js';
import { CheckoutHeader } from '../src/storefront/CheckoutSignals.jsx';
import { sessionDeadline, sessionExpiresAt } from '../shared/checkout-session.js';

let root;
const render = async (key = 'book', language = 'es') => act(async () => {
  root.render(createElement(CheckoutHeader, { key, copy: checkoutDefaults(language) }));
});
const clock = () => document.querySelector('[role=timer]').textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('starts at 14:59, preserves elapsed time across renders, and stays at zero until a new opening', async () => {
  await render();
  expect(document.querySelector('header').textContent).toBe('Pago seguro14:59');
  const stripeDeadline = sessionDeadline(sessionExpiresAt() * 1000);
  await act(async () => vi.advanceTimersByTime(898000));
  expect(clock()).toBe('00:01');
  await render('book', 'en');
  expect(clock()).toBe('00:01');
  await act(async () => vi.advanceTimersByTime(1000));
  expect(clock()).toBe('00:00');
  expect(stripeDeadline).toBeGreaterThan(Date.now());
  await act(async () => vi.advanceTimersByTime(1200000));
  expect(clock()).toBe('00:00');
  await render('second');
  expect(clock()).toBe('14:59');
});

it('accounts for time in a background tab even without interval ticks', async () => {
  await render();
  for (const [elapsed, expected] of [[120000, '12:59'], [800000, '00:00']]) {
    vi.setSystemTime(Date.now() + elapsed);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(clock()).toBe(expected);
  }
});
