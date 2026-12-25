import { describe, expect, it, vi } from 'vitest';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import PeriodProfit from '../src/panel/analytics/PeriodProfit.jsx';
import AdImport from '../src/panel/analytics/AdImport.jsx';
import MetaAdsSection, { MarketAdSummary, useMetaAds } from '../src/panel/analytics/MetaAdsSection.jsx';
import MarketCampaigns from '../src/panel/analytics/MarketCampaigns.jsx';
import { accountNotices, campaignChoices, marketCampaigns, pendingSpend, periodBalance, restNotice } from '../src/lib/ad-spend.js';
import { formatMoney } from '../src/lib/format.js';
import { campaignIdKey } from '../shared/attribution.js';

const queries = {};
vi.mock('convex/react', () => ({
  useMutation: () => vi.fn(),
  useAction: () => vi.fn(),
  useQuery: ref => queries[getFunctionName(ref)],
}));

const money = value => formatMoney(value, 'USD').replace(/\s/, ' ');
// A period of 20 main sales for USD 438.73 against USD 263 of ads and 456 clicks.
const profit = { from: Date.UTC(2026, 11, 25, 3), until: Date.UTC(2026, 11, 25, 6), pending: null, staleAccount: null, staleSince: null, revenue: { USD: 43873 }, partialIncome: false, missingIncome: [], purchases: 20, spend: 26300, clicks: 456, impressions: 9000 };
const ads = (extra = {}) => ({ syncedAt: Date.UTC(2026, 11, 25, 6, 40), profit, campaigns: [], ...extra });
const section = (data, props = {}) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PeriodProfit, { ads: data, hourly: true, ...props })));

describe('profitability of a period in the panel', () => {
  it('shows the ten figures of the market balance for the period', () => {
    const html = section(ads());
    const cards = html.split('</dl>')[0];
    const value = label => cards.split('</dt>')[cards.split('</dt>').findIndex(part => part.endsWith(label)) + 1];
    for (const [label, main, caption, second] of [
      ['Ingresos netos', money(43873), 'Ticket medio', money(2193.65)], ['Gasto publicitario', money(26300), 'Clics', '456'],
      ['Balance', money(17573), 'Margen', '40,05'], ['ROAS', '1,67×', 'Ventas principales', '20'], ['CPA', money(1315), 'CPA máximo', money(2193.65)],
    ]) {
      const card = value(label);
      expect(card.split('</dd>')[0]).toContain(main);
      expect(card).toContain(caption);
      expect(card.split('</dd>')[1]).toContain(second);
    }
    expect(html).toContain('Rentabilidad del período');
    expect(html).toContain('Medido de ');
    expect(html).toContain('Gasto de Meta importado');
  });

  it('keeps the balance pending, with the reason, while the spend cannot be trusted', () => {
    const stale = { ...profit, pending: 'stale', staleAccount: 'Digital Books', staleSince: Date.UTC(2026, 11, 25, 4, 10) };
    expect(periodBalance(stale)).toMatchObject({ spend: 26300, partialSpend: true, profit: null, roas: null, cpa: null, margin: null, income: 43873, ticket: 2193.65 });
    const html = section(ads({ profit: stale }));
    expect(html).toContain('Meta sin actualizar desde las');
    expect(html).toContain('cuenta Digital Books');
    expect(html).toContain('Parcial');
    expect(html).not.toContain('1,67×');
    expect(pendingSpend({ ...profit, pending: 'none' })).toContain('todavía no tiene campañas de Meta asignadas');
    expect(periodBalance({ ...profit, pending: 'none', spend: null })).toMatchObject({ spend: null, clicks: null, profit: null });
    expect(pendingSpend({ ...profit, pending: 'backfill' })).toContain('carga inicial');
    expect(pendingSpend({ ...profit, pending: 'hours' })).toContain('ninguna hora completa');
    expect(pendingSpend(profit)).toBeNull();
  });

  it('says what the ad accounts of the market need', () => {
    const accounts = [
      { accountId: '1', name: 'Nueva', visible: true, closedAt: null, backfilling: true, inMarket: false },
      { accountId: '2', name: 'Perdida', visible: false, closedAt: null, syncedAt: Date.UTC(2026, 11, 20), inMarket: true },
      { accountId: '3', name: 'De otro mercado', visible: false, closedAt: null, inMarket: false },
    ];
    const html = section(ads(), { accounts });
    expect(html).toContain('Cuenta nueva «Nueva»: gasto todavía incompleto');
    expect(html).toContain('«Perdida» dejó de verse');
    expect(html).not.toContain('De otro mercado');
  });

  it('tells every market about a new account, and about a lost one only where it matters', () => {
    const base = { visible: true, closedAt: null, backfilling: false, inMarket: false, ignored: false };
    const accounts = [
      { ...base, accountId: 'new', name: 'Nueva', backfilling: true },
      { ...base, accountId: 'lost', name: 'Perdida', visible: false },
      { ...base, accountId: 'closed', name: 'Cerrada', visible: false, closedAt: 1 },
      { ...base, accountId: 'back', name: 'Volvió', closedAt: 1 },
      { ...base, accountId: 'failing', name: 'Con error', error: 'User request limit reached', errorAt: 1 },
      { ...base, accountId: 'aed', name: 'GoldenSpark', ignored: true, visible: false },
    ];
    // Analíticas generales sees them all, even with no campaign in any market.
    expect(accountNotices(accounts).map(notice => [notice.accountId, notice.action])).toEqual([['new', null], ['lost', 'close'], ['back', 'reopen'], ['failing', null]]);
    expect(accountNotices(accounts, { market: true }).map(notice => notice.accountId)).toEqual(['new']);
    expect(accountNotices(accounts.map(account => ({ ...account, inMarket: true })), { market: true }).map(notice => notice.accountId)).toEqual(['new', 'lost', 'back', 'failing']);
  });
});

describe('typed and imported spend of a market', () => {
  const sources = [
    { attribution: { campaign: 'Promo' }, landingViews: 0, checkoutViews: 0, purchases: 2, revenue: { USD: 30000 } },
    { attribution: { campaign: 'Promo', campaignId: '77' }, landingViews: 0, checkoutViews: 0, purchases: 1, revenue: { USD: 20000 } },
    { attribution: { campaign: 'Promo', campaignId: '88' }, landingViews: 0, checkoutViews: 0, purchases: 1, revenue: { USD: 5000 } },
  ];
  // Two campaigns of Meta named alike come from the report as one, under the lowest ID.
  const campaign = { campaignId: '77', ids: ['77', '88'], name: 'Promo', cleanName: 'Promo', spend: 10000, clicks: 50, impressions: 1000 };
  const history = campaigns => ({ data: {
    sources, total: { revenue: { USD: 55000 }, checkoutPurchases: 4, purchases: 4 },
    ads: { syncedAt: 1, profit: { ...profit, revenue: { USD: 55000 }, purchases: 4, spend: campaigns.length ? 12000 : null, pending: campaigns.length ? null : 'none', clicks: 60, impressions: 1500 }, campaigns },
  } });
  function Market({ data, onAds }) {
    const ads = useMetaAds({ _id: 'store' }, data, true);
    onAds?.(ads);
    return createElement(Fragment, null, createElement(MarketAdSummary, { ads, history: data }), createElement(MetaAdsSection, { ads, history: data }));
  }
  const render = (campaigns, onAds) => renderToStaticMarkup(createElement(Market, { data: history(campaigns), onAds }));
  // Typed under the name of the campaign, before its links carried an ID.
  const typed = [{ campaign: '', spend: { amount: 26300, currency: 'USD' }, clicks: 456, updatedAt: 1 }, { campaign: campaignIdKey('Promo'), spend: { amount: 9000, currency: 'USD' }, updatedAt: 2 }];

  it('uses the imported spend at once, with what had been typed next to it', () => {
    queries['ad_totals:list'] = typed;
    let ads;
    const html = render([campaign], value => { ads = value; });
    const summary = html.split('<section aria-label="Meta Ads"')[0];
    for (const text of ['Importado de Meta', formatMoney(12000, 'USD'), 'Cargado a mano antes', formatMoney(26300, 'USD'), 'Diferencia', formatMoney(-14300, 'USD'), 'reemplaza al cargado a mano']) expect(summary).toContain(text);
    expect(summary).not.toContain('Editar gasto');
    expect(html).toContain('Importado de Meta.');
    expect(ads.market.balance).toMatchObject({ spend: 12000, clicks: 60, profit: 43000 });
    // The detail is asked for the same stretch the balance measured.
    expect(ads.market.imported.until).toBe(profit.until);
    // One campaign: its old links by name, its new ones by ID and its namesake, with the total
    // typed for its name and its own imported spend against all those sales.
    expect([...ads.labels]).toEqual([[campaignIdKey('77'), 'Promo · 2 campañas']]);
    const form = ads.formFor(campaignIdKey('77'));
    expect(form.saved).toMatchObject({ campaign: campaignIdKey('Promo') });
    expect(form.activity).toMatchObject({ purchases: 4, revenue: { USD: 55000 } });
    expect(form.balance).toMatchObject({ spend: 10000, clicks: 50, profit: 45000 });
    expect(form.imported).toMatchObject({ spend: 10000, typed: 9000 });
  });

  it('falls back to the typed totals for a market without imported campaigns', () => {
    queries['ad_totals:list'] = typed;
    let ads;
    const summary = render([], value => { ads = value; }).split('<section aria-label="Meta Ads"')[0];
    expect(summary).toContain('Editar gasto');
    expect(summary).not.toContain('Importado de Meta');
    expect(ads.market.balance).toMatchObject({ spend: 26300, profit: 28700 });
    expect(ads.market.imported).toBeNull();
  });
});

describe('the import seen from Analíticas generales', () => {
  it('lists the campaigns without a market, each with the markets to choose from, and what each account needs', () => {
    queries['stores:list'] = [{ _id: 's1', name: 'Oferta Uno', language: 'es' }, { _id: 's2', name: 'Oferta Dos', language: 'fr' }];
    queries['ad_spend:status'] = {
      configured: true, autoSync: false,
      accounts: [
        { accountId: '1', name: 'Digital Books', visible: true, closedAt: null, syncedAt: Date.UTC(2026, 11, 25, 6), ignored: false, backfilling: false },
        { accountId: '2', name: 'Sin campañas', visible: false, closedAt: null, syncedAt: null, ignored: false, backfilling: false, inMarket: false },
        { accountId: '3', name: 'GoldenSpark', visible: true, closedAt: null, ignored: true },
      ],
      unassigned: [
        { campaignId: '120262021973060059', name: 'FR-White-Split', storeId: null, spend: 21137, unidentified: false },
        { campaignId: 'unidentified-1', name: 'Gasto sin identificar · Digital Books', storeId: null, spend: 500, unidentified: true },
      ],
    };
    const html = renderToStaticMarkup(createElement(AdImport));
    for (const text of ['Gasto importado de Meta', '2 cuentas publicitarias', 'se sincroniza a pedido', 'Sincronizar ahora', 'FR-White-Split', 'ID 120262021973060059',
      formatMoney(21137, 'USD'), 'Meta no lo atribuye a ninguna campaña de la lista', 'Oferta Uno · Español', 'Oferta Dos · Francés',
      '«Sin campañas» dejó de verse', 'Esta cuenta ya no se usa']) expect(html).toContain(text);
    expect(html).not.toContain('GoldenSpark');
    expect(html).not.toContain('ID unidentified-1');
    expect(html).not.toContain('Meta rechazó las últimas consultas');
    // Each one can be said not to apply; the ones that do not are listed apart, to count them again.
    expect(html).toContain('aria-label="FR-White-Split no aplica"');
    expect(html).not.toContain('Campañas que no aplican');
    const old = { campaignId: '99', name: 'Vieja', storeId: null, excluded: true, spend: 41595, unidentified: false };
    queries['ad_spend:status'] = { ...queries['ad_spend:status'], campaigns: [old] };
    const withOld = renderToStaticMarkup(createElement(AdImport));
    for (const text of ['Campañas que no aplican (1)', 'Vieja', 'ID 99', formatMoney(41595, 'USD'), 'Volver a contar Vieja', 'tampoco en el total de Ateneo']) expect(withOld).toContain(text);
    // While the scheduled sync leaves Meta alone, it says until when.
    queries['ad_spend:status'] = { ...queries['ad_spend:status'], restingUntil: Date.UTC(2026, 11, 25, 9, 30) };
    expect(renderToStaticMarkup(createElement(AdImport))).toContain('Meta rechazó las últimas consultas. Para no insistir, la sincronización automática espera hasta las');
    expect(restNotice(null)).toBeNull();
    queries['ad_spend:status'] = { configured: false, accounts: [], unassigned: [] };
    expect(renderToStaticMarkup(createElement(AdImport))).toBe('');
  });
});

describe('the campaigns of a market', () => {
  const campaigns = [
    { campaignId: '101', name: 'FR-White-Split', storeId: 's2', spend: 21137, unidentified: false },
    { campaignId: '102', name: 'FR-White-Split', storeId: null, spend: 1829, unidentified: false },
    { campaignId: '103', name: 'Español · Broad', storeId: null, spend: 9000, unidentified: false },
    { campaignId: '104', name: 'ES Retargeting', storeId: 's1', spend: 400, unidentified: false },
    { campaignId: 'unidentified-1', name: 'Gasto sin identificar · Digital Books', storeId: null, spend: 500, unidentified: true },
    { campaignId: '105', name: 'Español · vieja', storeId: null, excluded: true, spend: 70000, unidentified: false },
  ];
  const ids = list => list.map(campaign => campaign.campaignId);

  it('offers the ones the market does not have, the ones without a market first, and finds them by name or ID', () => {
    expect(ids(campaignChoices(campaigns, 's1'))).toEqual(['103', '102', 'unidentified-1', '101']);
    // Accents and capitals do not matter, every word typed has to be there, and an ID works too.
    expect(ids(campaignChoices(campaigns, 's1', '  espanol BROAD '))).toEqual(['103']);
    expect(ids(campaignChoices(campaigns, 's1', 'white'))).toEqual(['102', '101']);
    expect(ids(campaignChoices(campaigns, 's1', '102'))).toEqual(['102']);
    expect(ids(campaignChoices(campaigns, 's1', 'retargeting'))).toEqual([]);
    expect(ids(campaignChoices(campaigns, 's1', 'unidentified'))).toEqual([]);
    // One the seller said does not apply is not offered to any market.
    expect(ids(campaignChoices(campaigns, 's1', 'vieja'))).toEqual([]);
    expect(marketCampaigns(campaigns, 's2')).toMatchObject({ spend: 21137, summary: `una campaña de Meta · ${formatMoney(21137, 'USD')} gastados` });
    expect(marketCampaigns(campaigns, 's3')).toMatchObject({ own: [], summary: 'Sin campañas de Meta' });
  });

  it('shows the campaigns of the market and what they add up to, with no word on the ones without a market', () => {
    const status = { configured: true, campaigns, unassigned: campaigns.filter(campaign => !campaign.storeId) };
    const html = renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's1', name: 'Oferta Uno' }, status }));
    for (const text of ['Campañas de Meta de este mercado', `una campaña de Meta · ${formatMoney(400, 'USD')} gastados`, 'Agregar campañas', 'ES Retargeting', 'ID 104', 'Quitar ES Retargeting']) expect(html).toContain(text);
    // The list starts closed in the analytics and open in the settings of the market.
    expect(html).not.toContain('<details class="group" open');
    expect(renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's1', name: 'Oferta Uno' }, status, expanded: true }))).toContain('<details class="group" open');
    // A campaign without a market is no one's: the market says nothing about it.
    expect(html).not.toContain('Español · Broad');
    expect(html).not.toContain('sin mercado');
    expect(html).not.toContain('role="status"');
    const empty = renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's3', name: 'Tres' }, status }));
    expect(empty).toContain('todavía no tiene campañas de Meta');
    expect(renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's1', name: 'Uno' }, status: { configured: false } }))).toBe('');
  });
});
