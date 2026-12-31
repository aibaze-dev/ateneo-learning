// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import { adBalance, offerBalance } from '../shared/profitability.js';
import { formatMoney } from '../src/lib/format.js';
import { InternalThemeProvider } from '../src/components/InternalTheme.jsx';
import StoreAnalyticsPage from '../src/panel/analytics/StoreAnalyticsPage.jsx';
import business from '../src/config/businessData.json';
import { dateKey, shiftDate } from '../shared/analytics.js';

const load = vi.fn();
const details = vi.fn();
const saveSpend = vi.fn();
const client = {};
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useAction: ref => getFunctionName(ref) === 'analytics:offerBalance' ? load : details,
  useQuery: () => [],
  useMutation: ref => getFunctionName(ref) === 'ad_totals:saveOfferSpend' ? saveSpend : vi.fn(),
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
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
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
  expect(load).not.toHaveBeenCalledWith({ offerId: null });
  const { total } = response({ amount: 1000, currency: 'USD' });
  const global = { total, asOf: Date.now(), offers: [{ ...total, offerId: 'a' }, { ...response(null).total, offerId: 'b' }] };
  load.mockRejectedValueOnce(Error('error')).mockResolvedValueOnce(global);
  await act(async () => { button('Todo Ateneo').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(load).toHaveBeenLastCalledWith({ offerId: null });
  await act(async () => button('Volver a intentar').click());
  expect(document.body.textContent).toContain('Total de Ateneo');
  expect(document.body.textContent).toContain('Desglose por oferta');
  expect(document.body.textContent).toContain('Audiencia en vivo');
  expect(document.body.textContent).toContain('Evolución');
  expect(document.body.textContent).not.toContain('Comparar mercados');
  expect(details).toHaveBeenCalledTimes(3);
  await act(async () => button('Ver embudo y extras').click());
  expect(details).toHaveBeenLastCalledWith({ offerId: null, asOf: global.asOf });
  await act(async () => document.querySelector('[aria-label="Ver detalle de Primera"]').click());
  expect(details).toHaveBeenLastCalledWith({ offerId: 'a', asOf: global.asOf });
  expect(document.querySelectorAll('[aria-label="Etapas del embudo"]')).toHaveLength(2);
  expect(document.body.textContent).toContain('Últimas ventas');
  load.mockResolvedValueOnce(response(null));
  await act(async () => button('Ver oferta').click());
  expect(load).toHaveBeenLastCalledWith({ offerId: 'a' });
  expect(document.querySelector('select').value).toBe('a');
  expect(document.body.textContent).toContain('Desglose por mercado');
  expect(document.body.textContent).not.toContain('Audiencia en vivo');
});

it('tracks historical net revenue against the USD 5,000 goal and caps only the bar', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const offers = [{ _id: 'a', name: 'Primera' }];
  const report = (income, partialIncome = false) => {
    const total = offerBalance([adBalance({ revenue: { USD: income }, partialIncome }, null)]);
    return { total, asOf: Date.now(), offers: [{ ...total, offerId: 'a' }] };
  };
  load.mockResolvedValueOnce(report(250_000)).mockResolvedValueOnce(report(600_000))
    .mockResolvedValueOnce(report(0)).mockResolvedValueOnce(report(125_000, true)).mockResolvedValueOnce(report(null, true));
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(StoreAnalyticsPage, { globalView: true, offers }))));
  const button = name => [...document.querySelectorAll('button')].find(node => node.textContent === name);
  const refresh = () => act(async () => button('Actualizar').click());
  const bar = () => document.querySelector('[role="progressbar"]');
  await act(async () => { button('Todo Ateneo').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(bar().parentElement.textContent).toContain(formatMoney(500_000, 'USD'));
  expect(bar().getAttribute('aria-valuenow')).toBe('50');
  await refresh();
  expect(bar().firstElementChild.style.width).toBe('100%');
  expect(bar().parentElement.textContent).toMatch(/120\s*%/);
  await refresh();
  expect(bar().getAttribute('aria-valuenow')).toBe('0');
  await refresh();
  expect(bar().getAttribute('aria-valuenow')).toBe('25');
  expect(bar().getAttribute('aria-valuetext')).toContain('Parcial');
  await refresh();
  expect(bar()).toBeNull();
  expect(document.body.textContent).toContain('Falta valor en USD');
});

it('includes the three pre-Ateneo offers in the count and crosses every fifth tally mark', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const offers = Array.from({ length: 9 }, (_, index) => ({ _id: 'offer' + index, name: 'Oferta ' + index }));
  const total = offerBalance([adBalance({ revenue: { USD: 100_000 } }, null)]);
  load.mockResolvedValueOnce({ total, asOf: Date.now(), offers: [{ ...total, offerId: 'offer0' }] });
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(StoreAnalyticsPage, { globalView: true, offers }))));
  const tab = [...document.querySelectorAll('button')].find(node => node.textContent === 'Todo Ateneo');
  await act(async () => { tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  const counter = [...document.querySelectorAll('p')].find(node => node.textContent === 'Ofertas12');
  expect([...counter.querySelectorAll('svg')].map(group => group.querySelectorAll('line').length)).toEqual([5, 5, 2]);
  expect(counter.querySelector('[aria-hidden="true"]').contains(counter.querySelector('svg'))).toBe(true);
});

it('edits several market spends, preserves drafts after an error and refreshes the selected offer after saving', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const offers = [{ _id: 'x', name: 'Curso' }];
  const market = (language, savedSpend, updatedAt) => ({
    storeId: language, language, savedSpend, updatedAt, ...adBalance({}, savedSpend),
  });
  const usd = amount => ({ amount, currency: 'USD' });
  const markets = [market('es', usd(1200), 10), market('pt', null, null), market('en', { amount: 15000, currency: 'MXN' }, 20)];
  const report = { markets, total: offerBalance(markets), asOf: Date.now() };
  load.mockClear().mockResolvedValue(report);
  await act(async () => root.render(createElement(InternalThemeProvider, null,
    createElement(MemoryRouter, null, createElement(StoreAnalyticsPage, { globalView: true, offers })))));
  const select = document.querySelector('select');
  await act(async () => {
    select.value = 'x';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const button = name => [...document.querySelectorAll('button')].find(el => el.textContent === name);
  await act(async () => button('Cargar gastos').click());
  const field = id => document.getElementById('spend-' + id);
  const edit = (id, value) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field(id), value);
    field(id).dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(field('es').value).toBe('12.00');
  expect(field('en').value).toBe('');
  expect(button('Guardar').disabled).toBe(true);
  await edit('es', '14,75');
  await edit('pt', '-1');
  expect(button('Guardar').disabled).toBe(true);
  await edit('pt', '0');
  saveSpend.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(null);
  await act(async () => button('Guardar').click());
  expect(document.querySelector('[role=alert]').textContent).toContain('No se guardaron');
  expect(field('es').value).toBe('14,75');
  expect(load).toHaveBeenCalledOnce();
  await act(async () => button('Guardar').click());
  expect(saveSpend).toHaveBeenLastCalledWith({ offerId: 'x', changes: [
    { storeId: 'es', spend: usd(1475), expectedUpdatedAt: 10 },
    { storeId: 'pt', spend: usd(0), expectedUpdatedAt: null },
  ] });
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(document.body.textContent).toContain('Gastos guardados.');
  expect(load).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenLastCalledWith({ offerId: 'x' });
});

it('narrows the balance to today or yesterday in both views, without the revenue goal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const offers = [{ _id: 'a', name: 'Primera' }];
  const today = dateKey(Date.now(), business.timeZone);
  const yesterday = shiftDate(today, -1);
  const row = adBalance({ revenue: { USD: 2500 }, purchases: 1 }, { amount: 1000, currency: 'USD' });
  // The balance of a day says where the import of its spend stands; a market, why it is pending.
  const pending = { ...adBalance({ revenue: { USD: 900 }, purchases: 1 }, null), pending: 'none', staleAccount: null, staleSince: null };
  load.mockReset().mockImplementation(async ({ offerId, day }) => {
    const markets = [{ storeId: 'es', language: 'es', ...row, pending: day ? null : undefined }, ...(day ? [{ storeId: 'pt', language: 'pt', ...pending }] : [])];
    const total = offerBalance(markets);
    const period = { asOf: 1, day: day ?? null, spendImport: day ? { syncedAt: null, pending: day === today ? 'stale' : null, staleAccount: 'Ebooks', staleSince: null } : null };
    return offerId ? { ...period, total, markets, recent: [] } : { ...period, total, offers: [{ ...total, offerId: 'a' }] };
  });
  details.mockReset().mockResolvedValue({ purchases: 2, mainUsd: 3400, extraUsd: 0, postUsd: 0, landing: 7, checkout: 3, withExtras: 0, withPost: 0 });
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(StoreAnalyticsPage, { globalView: true, offers }))));
  const button = name => [...document.querySelectorAll('button')].find(node => node.textContent === name);
  const press = name => act(async () => button(name).click());
  const pressed = () => [...document.querySelectorAll('[aria-pressed="true"]')].map(node => node.textContent);
  await act(async () => { button('Todo Ateneo').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(load).toHaveBeenLastCalledWith({ offerId: null });
  expect(pressed()).toContain('Historial');
  expect(document.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(document.body.textContent).toContain('Evolución');
  await press('Hoy');
  expect(load).toHaveBeenLastCalledWith({ offerId: null, day: today });
  expect(pressed()).toContain('Hoy');
  expect(document.body.textContent).toContain('Total de Ateneo');
  expect(document.body.textContent).toContain('desde las 00:00');
  expect(document.querySelector('[role="progressbar"]')).toBeNull();
  expect(document.body.textContent).not.toContain('Meta de facturación');
  expect(document.body.textContent).not.toContain('Evolución');
  expect(document.body.textContent).toContain('Últimas ventas');
  expect(document.body.textContent).toContain('El gasto de Meta todavía no se importó (cuenta Ebooks)');
  await press('Ver embudo y extras');
  expect(details).toHaveBeenLastCalledWith({ offerId: null, asOf: 1, day: today });
  await press('Ayer');
  expect(load).toHaveBeenLastCalledWith({ offerId: null, day: yesterday });
  expect(document.body.textContent).toContain('el día completo');
  expect(document.body.textContent).not.toContain('todavía no se importó');
  // «Ver oferta» opens the offer in the same day: its hand-typed spend is not edited there.
  await press('Ver oferta');
  expect(load).toHaveBeenLastCalledWith({ offerId: 'a', day: yesterday });
  expect(pressed()).toContain('Ayer');
  expect(button('Cargar gastos')).toBeUndefined();
  expect(document.body.textContent).toContain('todavía no tiene campañas de Meta asignadas');
  expect(document.body.textContent).not.toContain('Gasto pendiente de carga');
  await act(async () => document.querySelector('[aria-label="Ver detalle de Español"]').click());
  expect(details).toHaveBeenLastCalledWith({ offerId: 'a', storeId: 'es', asOf: 1, day: yesterday });
  await press('Historial');
  expect(load).toHaveBeenLastCalledWith({ offerId: 'a' });
  expect(button('Cargar gastos')).toBeDefined();
});
