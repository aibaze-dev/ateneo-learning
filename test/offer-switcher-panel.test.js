// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import { InternalThemeProvider } from '../src/components/InternalTheme.jsx';
import { offerPath } from '../src/lib/panel-routes.js';
import { WorkspaceLayout } from '../src/panel/Panel.jsx';

// What `offers.visited` answers; undefined while it loads. Every other query stays loading.
let visited, root;
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(),
  useQuery: ref => getFunctionName(ref) === 'offers:visited' ? visited : undefined,
}));

// As `offers.list` gives them: newest first.
const offers = ['quiet-new', 'visited-new', 'quiet-old', 'visited-old'].map(id => ({ _id: id, name: `Oferta ${id}`, stores: [] }));
const [quietOffer, visitedOffer] = offers;
const render = offer => act(async () => {
  root.render(createElement(InternalThemeProvider, null,
    createElement(MemoryRouter, { initialEntries: [offerPath(offer._id)] },
      createElement(WorkspaceLayout, { user: { email: 'owner@example.com' }, offers, offer, stores: [] }))));
});
const trigger = () => document.querySelector('.workspace-store-switch');
const icon = () => trigger().querySelector('.workspace-store-icon');
const open = () => act(async () => trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
// Each group of the list: its label and its offers, in the order shown.
const groups = () => [...document.querySelectorAll('[role="group"]')].map(group => [
  group.firstElementChild.textContent,
  [...group.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.replace('Oferta ', '')),
]);
const iconOf = id => [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === `Oferta ${id}`).querySelector('svg').getAttribute('class');

describe('Selector de ofertas del sidebar', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.body.appendChild(document.createElement('div')));
    visited = ['visited-new', 'visited-old'];
  });
  afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

  it('greys the icon of the selected offer when it is not active', async () => {
    await render(quietOffer);
    expect(icon().hasAttribute('data-quiet')).toBe(true);
    expect(trigger().getAttribute('aria-label')).toBe('Cambiar oferta: Oferta quiet-new. Menos de 10 visitas en las últimas 24 h');
    await render(visitedOffer);
    expect(icon().hasAttribute('data-quiet')).toBe(false);
    expect(trigger().getAttribute('aria-label')).toBe('Cambiar oferta: Oferta visited-new');
  });

  it('lists the active offers first and the others after, each group in the order of the list', async () => {
    await render(visitedOffer);
    await open();
    expect(groups()).toEqual([
      ['Activas', ['visited-new', 'visited-old']],
      ['Inactivas · menos de 10 visitas en 24 h', ['quiet-new', 'quiet-old']],
    ]);
    expect(iconOf('visited-old')).toContain('text-primary');
    expect(iconOf('quiet-old')).toContain('text-muted-foreground');
  });

  it('leaves out a group without offers', async () => {
    visited = offers.map(row => row._id);
    await render(visitedOffer);
    await open();
    expect(groups()).toEqual([['Activas', offers.map(row => row._id)]]);
  });

  it('lists them in one group before the first answer and keeps the last one while the next loads', async () => {
    visited = undefined;
    await render(quietOffer);
    expect(icon().hasAttribute('data-quiet')).toBe(false);
    await open();
    expect(groups()).toEqual([['Mis ofertas', offers.map(row => row._id)]]);
    visited = ['visited-new', 'visited-old'];
    await render(quietOffer);
    expect(icon().hasAttribute('data-quiet')).toBe(true);
    visited = undefined;
    await render(quietOffer);
    expect(icon().hasAttribute('data-quiet')).toBe(true);
    expect(groups().map(([label]) => label)).toEqual(['Activas', 'Inactivas · menos de 10 visitas en 24 h']);
  });
});
