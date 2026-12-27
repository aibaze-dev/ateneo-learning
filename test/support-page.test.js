// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSeen } from '../src/storefront/support-chat.js';
import { useNewReplies } from '../src/storefront/useNewReplies.js';
import { MemoryRouter } from 'react-router-dom';
import { purchasePresentation } from '../shared/checkout-content.js';
import { SupportView } from '../src/storefront/SupportPage.jsx';

let root;
let result;
let visibility;
const Probe = ({ thread }) => { result = useNewReplies('tienda', thread); return null; };
const mount = () => { root = createRoot(document.body.appendChild(document.createElement('div'))); };
const show = thread => act(async () => root.render(createElement(Probe, { thread })));
const turn = async next => { visibility = next; await act(async () => { document.dispatchEvent(new Event('visibilitychange')); }); };
const thread = (...messages) => ({ messages: messages.map(([id, from, at]) => ({ id, from, at })) });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  // Node's own localStorage is off in tests: the browser's is a plain map here.
  const data = new Map();
  Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) } });
  mount();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('marks the answers that arrive, counts the ones the tab missed and remembers what it showed', async () => {
  await show(undefined);
  expect(result).toEqual({ firstNew: undefined, unread: 0 });
  await show(thread(['a', 'buyer', 10]));
  expect(result).toEqual({ firstNew: undefined, unread: 0 });

  // An answer with the page in front: marked, seen at once, nothing to count.
  await show(thread(['a', 'buyer', 10], ['b', 'store', 20]));
  expect(result).toEqual({ firstNew: 'b', unread: 0 });
  expect(readSeen('tienda')).toBe(20);

  // Leaving the tab clears the mark; what comes meanwhile is counted and not yet seen.
  await turn('hidden');
  expect(result).toEqual({ firstNew: undefined, unread: 0 });
  await show(thread(['a', 'buyer', 10], ['b', 'store', 20], ['c', 'store', 30], ['d', 'store', 35]));
  expect(result).toEqual({ firstNew: 'c', unread: 2 });
  expect(readSeen('tienda')).toBe(20);

  // Back in front: the mark stays where the unread ones start, and they are seen.
  await turn('visible');
  expect(result).toEqual({ firstNew: 'c', unread: 0 });
  expect(readSeen('tienda')).toBe(35);

  // The next visit starts with nothing new, until the store answers a later message.
  await act(async () => root.unmount());
  mount();
  await show(thread(['a', 'buyer', 10], ['b', 'store', 20], ['c', 'store', 30], ['d', 'store', 35]));
  expect(result).toEqual({ firstNew: undefined, unread: 0 });
  await show(thread(['a', 'buyer', 10], ['b', 'store', 20], ['c', 'store', 30], ['d', 'store', 35], ['e', 'buyer', 40], ['f', 'store', 50]));
  expect(result).toEqual({ firstNew: 'f', unread: 0 });
});

it('on a browser that never showed the chat, marks the answers since the buyer last wrote', async () => {
  await show(thread(['a', 'buyer', 10], ['b', 'store', 20], ['c', 'buyer', 30], ['d', 'store', 40]));
  expect(result).toEqual({ firstNew: 'd', unread: 0 });
  expect(readSeen('tienda')).toBe(40);
});

it('starts the form with the purchase email when it arrives, without replacing what the buyer typed', async () => {
  const data = { storeName: 'Tienda', presentation: purchasePresentation({}, 'es') };
  const view = props => act(async () => root.render(createElement(MemoryRouter, null, createElement(SupportView, { onSend() {}, ...props }))));
  const field = () => document.querySelector('input[type=email]');
  // While the store loads there is no form; the email last used here is what it would start with.
  await view({ data: undefined, initialEmail: 'antes@example.com' });
  expect(field()).toBeNull();
  await view({ data, initialEmail: 'compra@example.com' });
  expect(field().value).toBe('compra@example.com');
  await view({ data, initialEmail: '' });
  expect(field().value).toBe('compra@example.com');
  // The buyer corrects it; an email that arrives later leaves theirs alone.
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field(), 'otro@example.com');
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await view({ data, initialEmail: 'tarde@example.com' });
  expect(field().value).toBe('otro@example.com');
});
