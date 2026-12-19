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

it('shows the historical CPA and ROAS with one market spend input inside the ROAS card', () => {
  const html = render({ sources: [], total: { landingUniques: 100, checkoutUniques: 20, checkoutPurchases: 2, revenue: { USD: 55000 } } });
  const [summary, details] = html.split('<section aria-label="Meta Ads"');
  const [cpa, roas] = summary.split('ROAS estimado</h2>');
  expect(cpa).toContain('Costo por compra (CPA)');
  expect(cpa).toContain(formatMoney(2500, 'USD'));
  expect(roas).toContain('11×');
  expect(roas).toContain('Gasto total de la oferta en este mercado (USD)');
  expect(roas).toContain('value="50.00"');
  expect(details).not.toContain('value="50.00"');
  expect(html).not.toContain('<details');
  expect(html).toContain('value="50.00"');
  expect(html).toContain('>Guardar</button>');
  expect(html).toContain(formatMoney(50, 'USD'));
  expect(html).toContain(formatMoney(2500, 'USD'));
  expect(html).toContain('11×');
});

it('keeps saved inputs and CTR visible while historical orders and visits load', () => {
  const html = render(null);
  expect(html).toContain('value="50.00"');
  expect(html).toContain('CTR del enlace');
  expect(html).toContain('Costo por compra (CPA)');
  expect(html).toContain('ROAS estimado');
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
