// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import { adBalance, offerBalance } from '../shared/profitability.js';
import { formatMoney } from '../src/lib/format.js';
import StoreAnalyticsPage from '../src/panel/analytics/StoreAnalyticsPage.jsx';

const load = vi.fn();
const details = vi.fn();
const client = {};
const globalReport = vi.fn(async () => ({ asOf: Date.now(), days: [{ day: '2026-12-01' }], total: { views: 0, purchases: 0 } }));
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useAction: ref => getFunctionName(ref) === 'analytics:offerBalance' ? load : getFunctionName(ref) === 'analytics:offerDetail' ? details : globalReport,
  useQuery: () => [],
  useMutation: () => vi.fn(),
  useConvex: () => client,
  useConvexConnectionState: () => ({ isWebSocketConnected: false }),
}));

let root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('loads the selected offer on demand, ignores stale results and defers Todo Ateneo until opened', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const offers = [{ _id: 'a', name: 'Primera' }, { _id: 'b', name: 'Segunda' }];
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(StoreAnalyticsPage, { globalView: true, offers }))));
  expect(load).not.toHaveBeenCalled();
  const select = document.querySelector('select');
  const choose = id => act(async () => {
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const button = name => [...document.querySelectorAll('button')].find(node => node.textContent === name);
  const response = spend => {
    const markets = [{ storeId: 'es', language: 'es', ...adBalance({ revenue: { USD: 2500 }, purchases: 1 }, spend) }];
    return { markets, total: offerBalance(markets), asOf: Date.now() };
  };
  const first = Promise.withResolvers();
  load.mockReturnValueOnce(first.promise).mockResolvedValueOnce(response(null));
  await choose('a');
  await choose('b');
  await act(async () => first.resolve(response({ amount: 100, currency: 'USD' })));
  expect(document.body.textContent).toContain('Balance incompleto');
  expect(document.body.textContent).toContain('Gasto pendiente');
  expect(document.body.textContent).not.toContain('25×');
  load.mockResolvedValueOnce(response({ amount: 1000, currency: 'USD' }));
  await act(async () => button('Actualizar').click());
  expect(load).toHaveBeenLastCalledWith({ offerId: 'b' });
  expect(document.body.textContent).toContain(formatMoney(1500, 'USD').replace(/\s/, ' '));
  expect(document.body.textContent).toContain('2,5×');
  expect(document.body.textContent).not.toContain('Balance incompleto');
  expect(details).not.toHaveBeenCalled();
  const toggle = document.querySelector('[aria-label="Ver detalle de Español"]');
  const detail = { purchases: 1, mainUsd: 1600, extraUsd: 400, postUsd: 500, landing: 7, checkout: 3, withExtras: 1, withPost: 1 };
  details.mockRejectedValueOnce(Error('error')).mockResolvedValue(detail);
  await act(async () => toggle.click());
  expect(details).toHaveBeenCalledWith({ offerId: 'b', storeId: 'es', asOf: expect.any(Number) });
  expect(document.body.textContent).toContain('2,5×');
  await act(async () => button('Reintentar detalle').click());
  expect(document.body.textContent).toContain('Embudo de conversión');
  expect(document.body.textContent).toContain('Extras del checkout');
  expect(document.body.textContent).toContain(formatMoney(400, 'USD'));
  expect(document.body.textContent).not.toContain('Sesiones de pago');
  await act(async () => toggle.click());
  expect(document.body.textContent).not.toContain('Embudo de conversión');
  await act(async () => toggle.click());
  expect(details).toHaveBeenCalledTimes(2);
  await act(async () => button('Ver embudo y extras').click());
  expect(details).toHaveBeenLastCalledWith({ offerId: 'b', asOf: expect.any(Number) });
  expect(select.value).toBe('b');
  expect(globalReport).not.toHaveBeenCalled();
  await act(async () => { button('Todo Ateneo').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(globalReport).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain('Últimas ventas');
});
