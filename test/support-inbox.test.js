// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ConvexProvider } from 'convex/react';
import { SupportInbox } from '../src/panel/sales/SupportInboxPage.jsx';

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('opens only the first sidebar initially and keeps each conversation and draft separate', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const links = [{ productName: 'Guía', role: 'main', title: 'Libro', url: 'https://example.com/book.pdf' }];
  const empty = [];
  const client = { watchQuery: vi.fn((_, { id }) => ({
    localQueryResult: () => id === 'one' ? links : empty,
    onUpdate: () => () => {},
  })) };
  const requests = ['one', 'two'].map(_id => ({ _id, email: `${_id}@example.com`, createdAt: 1, status: 'open', message: 'Ayuda' }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(ConvexProvider, { client },
    createElement(MemoryRouter, {}, createElement(SupportInbox, { requests, filter: 'open', canReply: true })))));
  expect(document.querySelectorAll('aside')).toHaveLength(1);
  expect(client.watchQuery.mock.calls.every(([, args]) => args.id === 'one')).toBe(true);
  const link = document.querySelector('aside a');
  expect(link.href).toBe(links[0].url);
  expect(link.target).toBe('_blank');
  await act(async () => document.querySelector('aside button').click());
  expect(copy).toHaveBeenCalledWith(links[0].url);
  const toggles = document.querySelectorAll('button[aria-expanded]');
  await act(async () => toggles[0].click());
  expect(document.querySelector('aside')).toBeNull();
  await act(async () => [...document.querySelectorAll('button')].filter(button => button.textContent === 'Responder')[1].click());
  expect(document.querySelector('aside').textContent).toContain('No hay entregables');
  expect(document.querySelector('aside a')).toBeNull();
  const draft = document.querySelector('textarea');
  await act(async () => toggles[1].click());
  expect(document.querySelector('textarea')).toBe(draft);
  expect(document.querySelector('aside')).toBeNull();
});
