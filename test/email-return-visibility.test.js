// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Navigate, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emailRedirect, useEmailClick, useEmailReturn } from '../src/storefront/useEmailReturn.js';

const click = vi.fn(async () => true);
const resolve = vi.fn();
vi.mock('convex/react', () => ({ useMutation: () => click, useQuery: (_, args) => resolve(args) }));
let root, current;

function Commercial({ destination, ready }) {
  const location = useLocation();
  const link = useEmailReturn('inversion', destination === 'post' ? 'post' : 'cart');
  useEmailClick('inversion', destination, ready);
  current = { location, link };
  return null;
}

function Route(props) {
  const redirect = emailRedirect(useLocation());
  return redirect ? createElement(Navigate, { ...redirect, replace: true }) : createElement(Commercial, props);
}

const render = (entry, destination, ready = true) => act(async () => {
  root.render(createElement(MemoryRouter, { initialEntries: [entry] }, createElement(Route, { destination, ready })));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
  click.mockClear();
  resolve.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  delete document.prerendering;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('measures only the visible destination after loading, never a prerender', async () => {
  const url = '/l/inversion/oferta?utm_source=email#return=token';
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await render(url, 'offer', false);
  expect(current.location).toMatchObject({ pathname: '/l/inversion/oferta', hash: '', search: '' });
  expect(current.link).toEqual({ token: 'token', view: undefined });
  expect(click).not.toHaveBeenCalled();
  resolve.mockReturnValue({ destination: 'offer' });
  await render(url, 'offer');
  expect(click).not.toHaveBeenCalled();
  document.prerendering = true;
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(click).not.toHaveBeenCalled();
  document.prerendering = false;
  document.dispatchEvent(new Event('prerenderingchange'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(click).toHaveBeenCalledExactlyOnceWith({
    flow: 'cart', subdomain: 'inversion', destination: 'offer', token: 'token',
    navigationId: current.location.state.emailReturn.navigationId,
  });
});

it('keeps the purchase credential separate from the token in history', async () => {
  await render('/post-purchase?from=email#return=token&session_id=cs_test_1', 'post');
  expect(current.location).toMatchObject({ search: '?from=email', hash: '', state: { purchaseSession: 'cs_test_1' } });
  expect(click).toHaveBeenCalledExactlyOnceWith({
    flow: 'post', subdomain: 'inversion', destination: 'post', token: 'token', sessionId: 'cs_test_1',
    navigationId: current.location.state.emailReturn.navigationId,
  });
});

it.each([
  ['/post-purchase?session_id=cs_test_1&from=email', 'post'],
  ['/post-purchase?from=email#return=token&session_id=preview', 'post'],
  ['/post-purchase?from=email#return=token', 'post'],
  ['/checkout?utm_source=email&utm_medium=recovery', 'checkout'],
  ['/baja?id=key#return=token', 'checkout'],
  ['/soporte#return=token', 'checkout'],
])('never measures %s', async (url, destination) => {
  await render(url, destination);
  if (destination === 'post' && url.includes('#return')) expect(current.location.state.purchaseSession).toBe('missing');
  expect(click).not.toHaveBeenCalled();
});
