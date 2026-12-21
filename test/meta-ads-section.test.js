import { expect, it, vi } from 'vitest';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MetaAdsSection, { MarketAdSummary, useMetaAds } from '../src/panel/analytics/MetaAdsSection.jsx';
import { formatMoney } from '../src/lib/format.js';

vi.mock('convex/react', () => ({
  useMutation: () => vi.fn(),
  useQuery: () => [{ campaign: '', spend: { amount: 5000, currency: 'USD' }, clicks: 20, impressions: 200, updatedAt: 1 }],
}));

function AdSections({ data }) {
  const history = { data };
  const ads = useMetaAds({ _id: 'store' }, history, true);
  return createElement(Fragment, null,
    createElement(MarketAdSummary, { ads, history }),
    createElement(MetaAdsSection, { ads, history }));
}

const render = data => renderToStaticMarkup(createElement(AdSections, { data }));

it('shows the same historical balance as the global view and one market spend editor', () => {
  const html = render({ sources: [], total: { landingUniques: 100, checkoutUniques: 20, purchases: 3, checkoutPurchases: 2, revenue: { USD: 55000 } } });
  const [summary, details] = html.split('<section aria-label="Meta Ads"');
  const cards = summary.split('</dl>')[0];
  const money = value => formatMoney(value, 'USD').replace(/\s/, ' ');
  const card = label => cards.split('</dt>').findIndex(part => part.endsWith(label));
  for (const [label, value] of [
    ['Ingresos netos', money(55000)], ['Gasto publicitario', money(5000)], ['Balance', money(50000)],
    ['ROAS', '11×'], ['CPA', money(2500)],
  ]) {
    expect(card(label)).toBeGreaterThanOrEqual(0);
    expect(cards.split('</dt>')[card(label) + 1].split('</dd>')[0]).toContain(value);
  }
  expect(summary).toContain('Editar gasto');
  expect(summary).toContain('Gasto total de la oferta en este mercado (USD)');
  expect(summary).toContain('value="50.00"');
  expect(details).not.toContain('value="50.00"');
  expect(html).toContain('>Guardar</button>');
  expect(details).toContain(formatMoney(50, 'USD'));
  expect(details).toContain('Costo por clic (CPC)');
  expect(details).toContain(formatMoney(250, 'USD'));
  expect(details).toContain('Costo por mil (CPM)');
  expect(details).toContain(formatMoney(25000, 'USD'));
});

it('marks partial income and withholds only the metrics that depend on it', () => {
  const html = render({ total: { revenue: { USD: 4000 }, partialIncome: true, missingIncome: ['MXN'], checkoutPurchases: 2 } });
  expect(html).toContain('Parcial');
  expect(html).toContain('cobros en MXN');
  expect(html).toContain(formatMoney(2500, 'USD').replace(/\s/, ' '));
  expect(html).not.toContain('0,8×');
  expect(html).not.toContain(formatMoney(-1000, 'USD').replace(/\s/, ' '));
});

it('keeps saved inputs and CTR visible while historical orders and visits load', () => {
  const html = render(null);
  expect(html).toContain('value="50.00"');
  expect(html).toContain('CTR del enlace');
  expect(html).toContain('Balance del mercado');
  expect(html).not.toContain('Ventas principales');
  expect(html).toContain('Cargando las compras y la facturación');
  expect(html).not.toContain('0×');
});

it('uses the same net USD for ROAS, maximum CPA and break-even sales', () => {
  const html = render({ total: { revenue: { USD: 4000 }, landingUniques: 10, checkoutUniques: 2, checkoutPurchases: 1 } });
  expect(html).toContain('0,8×');
  expect(html).toContain(formatMoney(4000, 'USD'));
  expect(html.split('Ventas necesarias').at(-1)).toContain('>2<');
  expect(html).not.toContain('Moneda del gasto');
});
