import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';

const rows = vi.hoisted(() => ({ current: [] }));
vi.mock('convex/react', () => ({ useQuery: () => rows.current }));
vi.mock('../src/panel/PanelContext.jsx', () => ({ usePanelContext: () => ({ store: { _id: 's1', name: 'Mercado' } }) }));
const { default: OrdersPage } = await import('../src/panel/sales/OrdersPage.jsx');
const { default: RecentSales } = await import('../src/panel/sales/RecentSales.jsx');

// One sale with the fields both lists read (convex/orders.ts).
const sale = country => ({
  _id: 'o1', storeId: 's1', storeName: 'Mercado', createdAt: 0, paidAt: 0, buyer: { email: 'ana@example.com', name: 'Ana' }, country,
  status: 'paid', currency: 'MXN', total: 30000, amount: 30000, items: [{ name: 'Libro', role: 'main', price: 30000 }], deliveries: [],
});
const render = (Page, country) => { rows.current = [sale(country)]; return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Page))); };

describe('the country of a sale in the panel', () => {
  it.each([['Cobros y entregas', OrdersPage], ['Últimas ventas', RecentSales]])('is named in «%s», and left out when unknown', (title, Page) => {
    const known = render(Page, 'MX'), unknown = render(Page, null);
    expect(known).toContain(title);
    expect(known).toContain('>México</span>');
    expect(unknown).toContain('ana@example.com');
    expect(unknown).toBe(known.replace(/<span[^>]*>México<\/span>/, ''));
  });
});
