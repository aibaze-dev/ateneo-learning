// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ConvexError } from 'convex/values';
import { formatDate } from '../src/lib/format.js';

const orders = vi.hoisted(() => ({ current: [] }));
const request = vi.hoisted(() => vi.fn());
vi.mock('convex/react', () => ({ useQuery: () => orders.current, useMutation: () => request }));
vi.mock('../src/panel/PanelContext.jsx', () => ({ usePanelContext: () => ({ store: { _id: 's1', name: 'Mercado' } }) }));
const { default: OrdersPage } = await import('../src/panel/sales/OrdersPage.jsx');

// One paid order as convex/orders.ts lists it, with a deliverable.
const order = extra => ({
  _id: 'o1', storeId: 's1', storeName: 'Mercado', createdAt: 0, paidAt: 0, buyer: { email: 'dev+redelivery-panel@aibaze.agency', name: 'Ana' },
  status: 'paid', currency: 'USD', total: 2700, items: [{ name: 'Libro', role: 'main', price: 2700 }],
  deliveries: [{ productName: 'Libro', title: 'Libro.pdf', url: 'https://files.example.com/libro.pdf' }],
  email: { status: 'sent', error: '' }, redelivery: null, ...extra,
});

describe('«Reenviar email de entrega» in Cobros y entregas', () => {
  let root;
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root'));
    request.mockReset();
    request.mockResolvedValue(null);
  });
  afterEach(() => act(() => root.unmount()));
  const render = extra => act(async () => {
    orders.current = [order(extra)];
    root.render(createElement(MemoryRouter, null, createElement(OrdersPage)));
  });
  const contents = () => document.body.textContent;
  const button = label => [...document.querySelectorAll('button')].find(b => b.textContent.includes(label));
  const click = label => act(async () => button(label).click());

  it('asks before sending, and sends the order once confirmed', async () => {
    await render();
    await click('Reenviar email de entrega');
    expect(contents()).toContain('¿Reenviar a dev+redelivery-panel@aibaze.agency?');
    expect(request).not.toHaveBeenCalled();

    await click('Cancelar');
    expect(contents()).not.toContain('¿Reenviar a');
    expect(request).not.toHaveBeenCalled();

    await click('Reenviar email de entrega');
    await click('Sí, reenviar');
    expect(request).toHaveBeenCalledExactlyOnceWith({ orderId: 'o1' });
    expect(contents()).not.toContain('¿Reenviar a');
  });

  it.each([
    ['a pending order', { status: 'pending' }],
    ['a refunded order', { status: 'refunded' }],
    ['an order without the buyer email', { buyer: null }],
    ['an order without deliverables', { deliveries: [] }],
  ])('is not offered for %s', async (_, extra) => {
    await render(extra);
    expect(button('Reenviar email de entrega')).toBeUndefined();
  });

  it('shows the reason when the server rejects it, and keeps the question open to retry', async () => {
    request.mockRejectedValue(new ConvexError('El email de entrega todavía se está enviando. Probá de nuevo en unos minutos.'));
    await render();
    await click('Reenviar email de entrega');
    await click('Sí, reenviar');
    expect(document.querySelector('[role="alert"]').textContent).toContain('todavía se está enviando');
    expect(button('Sí, reenviar').disabled).toBe(false);
  });

  it('tells what happened to the last one', async () => {
    await render({ redelivery: { status: 'pending', error: '', at: 0 } });
    expect(contents()).toContain('Reenviando el email…');
    expect(button('Reenviar email de entrega').disabled).toBe(true);

    const at = Date.UTC(2026, 11, 20, 15);
    await render({ redelivery: { status: 'sent', error: '', at } });
    expect(contents()).toContain(`Reenviado el ${formatDate(at)}`);
    expect(button('Reenviar email de entrega').disabled).toBe(false);

    await render({ redelivery: { status: 'skipped', error: 'status_changed', at } });
    expect(contents()).toContain('El reenvío no salió: la compra cambió de estado. Podés volver a intentar.');
    await render({ redelivery: { status: 'failed', error: 'application_error', at } });
    expect(contents()).toContain('El reenvío no salió. Podés volver a intentar.');
    expect(contents()).not.toContain('application_error');
  });
});
