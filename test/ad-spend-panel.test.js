import { describe, expect, it, vi } from 'vitest';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { getFunctionName } from 'convex/server';
import PeriodProfit from '../src/panel/analytics/PeriodProfit.jsx';
import MetaAdsPage from '../src/panel/global/MetaAdsPage.jsx';
import MetaAdsSection, { MarketAdSummary, useMetaAds } from '../src/panel/analytics/MetaAdsSection.jsx';
import MarketCampaigns from '../src/panel/market/MarketCampaigns.jsx';
import { accountNotices, accountState, campaignChoices, campaignsByOffer, campaignsSummary, marketCampaigns, pendingSpend, periodBalance, restNotice, runSummary } from '../src/lib/ad-spend.js';
import { formatDate, formatMoney } from '../src/lib/format.js';
import { campaignIdKey } from '../shared/attribution.js';

const queries = {};
vi.mock('convex/react', () => ({
  useMutation: () => vi.fn(),
  useAction: () => vi.fn(),
  useQuery: ref => queries[getFunctionName(ref)],
}));

const money = value => formatMoney(value, 'USD').replace(/\s/, ' ');
// A period of 20 main sales for USD 438.73 against USD 263 of ads and 456 clicks.
const profit = { from: Date.UTC(2026, 11, 25, 3), pending: null, staleAccount: null, staleSince: null, revenue: { USD: 43873 }, partialIncome: false, missingIncome: [], purchases: 20, spend: 26300, clicks: 456, impressions: 9000 };
const ads = (extra = {}) => ({ syncedAt: Date.UTC(2026, 11, 25, 6, 40), profit, campaigns: [], ...extra });
const section = (data, props = {}) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PeriodProfit, { ads: data, hourly: true, rolling: true, ...props })));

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
    // The last hours open at a clock hour, and the header says which. A day does not need it.
    expect(html).toContain('Desde las 10:00 · USD');
    expect(section(ads(), { rolling: false })).not.toContain('Desde las');
    expect(html).toContain('lo gastado después todavía no figura');
    expect(html).toContain('Gasto de Meta importado');
  });

  it('keeps the balance pending, with the reason, while the spend cannot be trusted', () => {
    const stale = { ...profit, pending: 'stale', staleAccount: 'Digital Books', staleSince: Date.UTC(2026, 11, 25, 4, 10) };
    expect(periodBalance(stale)).toMatchObject({ spend: 26300, partialSpend: true, profit: null, roas: null, cpa: null, margin: null, income: 43873, ticket: 2193.65 });
    const html = section(ads({ profit: stale }));
    expect(html).toContain(`Meta sin actualizar desde el ${formatDate(stale.staleSince)} (cuenta Digital Books)`);
    expect(html).toContain('Parcial');
    expect(html).not.toContain('1,67×');
    expect(pendingSpend({ ...profit, pending: 'none' })).toContain('todavía no tiene campañas de Meta asignadas');
    expect(pendingSpend({ ...profit, pending: 'none' })).toContain('marcalo «Sin campaña» en su Configuración');
    expect(periodBalance({ ...profit, pending: 'none', spend: null })).toMatchObject({ spend: null, clicks: null, profit: null });
    expect(pendingSpend({ ...profit, pending: 'backfill' })).toContain('carga inicial');
    expect(pendingSpend(profit)).toBeNull();
  });

  it('takes a market marked as running no campaign as one that spent nothing, and says so', () => {
    const none = { ...profit, spend: 0, clicks: 0, impressions: 0 };
    expect(periodBalance(none)).toMatchObject({ spend: 0, partialSpend: false, profit: 43873, roas: null, cpa: 0 });
    const html = section(ads({ syncedAt: null, noCampaigns: true, profit: none }));
    expect(html).toContain(`El mercado está marcado «Sin campaña»: su gasto cuenta como ${formatMoney(0, 'USD')}.`);
    expect(html).not.toContain('última importación de Meta');
    expect(html).not.toContain('Parcial');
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
    // The Meta Ads page lists every account with its state: its notices are the ones that offer something.
    expect(accountNotices(accounts).map(notice => [notice.accountId, notice.action])).toEqual([['lost', 'close'], ['back', 'reopen']]);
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
  const history = (campaigns, extra) => ({ data: {
    sources, total: { revenue: { USD: 55000 }, checkoutPurchases: 4, purchases: 4 },
    ads: { syncedAt: 1, profit: { ...profit, revenue: { USD: 55000 }, purchases: 4, spend: campaigns.length ? 12000 : null, pending: campaigns.length ? null : 'none', clicks: 60, impressions: 1500 }, campaigns, ...extra },
  } });
  function Market({ data, onAds }) {
    const ads = useMetaAds({ _id: 'store' }, data, true);
    onAds?.(ads);
    return createElement(Fragment, null, createElement(MarketAdSummary, { ads, history: data }), createElement(MetaAdsSection, { ads, history: data }));
  }
  const render = (campaigns, onAds, extra) => renderToStaticMarkup(createElement(Market, { data: history(campaigns, extra), onAds }));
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

  it('counts zero for a market marked as running no campaign, with what had been typed next to it', () => {
    queries['ad_totals:list'] = typed;
    let ads;
    const none = { noCampaigns: true, profit: { ...profit, revenue: { USD: 55000 }, purchases: 4, spend: 0, clicks: 0, impressions: 0 } };
    const html = render([], value => { ads = value; }, none);
    const summary = html.split('<section aria-label="Meta Ads"')[0];
    for (const text of ['Sin campaña', 'marcado «Sin campaña»', 'Cargado a mano antes', formatMoney(26300, 'USD'), formatMoney(-26300, 'USD'), 'reemplaza al cargado a mano']) expect(summary).toContain(text);
    expect(html).not.toContain('Importado de Meta');
    expect(summary).not.toContain('Editar gasto');
    expect(html).toContain('Sin campaña.');
    expect(ads.market.balance).toMatchObject({ spend: 0, partialSpend: false, profit: 55000 });
    expect(ads.market.imported).toMatchObject({ spend: 0, typed: 26300, noCampaigns: true, pending: null });
  });
});

describe('the Meta Ads page', () => {
  const page = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(MetaAdsPage)));
  const good = { at: Date.UTC(2026, 11, 25, 6, 30), manual: false, synced: 3, accounts: 3, requests: 7, usage: 0.3, errors: [] };
  const failed = { at: Date.UTC(2026, 11, 25, 1, 15), manual: true, synced: 1, accounts: 3, requests: 1, usage: 0, errors: ['API access blocked.'] };

  it('says how the last pass of each kind went, and where each ad account stands', () => {
    expect(runSummary(good)).toMatchObject({ ok: true, result: 'Salió bien', errors: [] });
    expect(runSummary(good).detail).toContain('Automática · 3 de 3 cuentas · 7 consultas a Meta · Cupo informado por Meta 0,3');
    expect(runSummary(failed)).toMatchObject({ ok: false, result: 'Falló', errors: ['API access blocked.'] });
    expect(runSummary(failed).detail).toContain('Manual · 1 de 3 cuentas · 1 consulta a Meta');
    expect(runSummary(null)).toBeNull();
    const base = { visible: true, closedAt: null, syncedAt: 1, error: null, backfilling: false };
    expect([base, { ...base, backfilling: true }, { ...base, error: 'User request limit reached' }, { ...base, visible: false }, { ...base, visible: false, closedAt: 1 }, { ...base, syncedAt: null }]
      .map(account => [accountState(account).text, accountState(account).problem])).toEqual([
      ['Sin errores', false], ['Carga inicial en curso', false], ['Con error: User request limit reached', true],
      ['Dejó de verse para el token', true], ['Dada de baja: no se importa', false], ['Todavía sin importar', false],
    ]);
  });

  it('shows the state of the imports, the accounts and the campaigns to place, each with what can be done', () => {
    queries['stores:list'] = [{ _id: 's1', name: 'Oferta Uno', language: 'es' }, { _id: 's2', name: 'Oferta Dos', language: 'fr' }];
    queries['ad_spend:status'] = {
      configured: true, autoSync: true, restingUntil: null, runs: { recent: good, daily: null },
      accounts: [
        { accountId: '1', name: 'Digital Books', visible: true, closedAt: null, syncedAt: Date.UTC(2026, 11, 25, 6), ignored: false, backfilling: false },
        { accountId: '2', name: 'Sin campañas', visible: false, closedAt: null, syncedAt: null, ignored: false, backfilling: false, inMarket: false },
        { accountId: '3', name: 'GoldenSpark', visible: true, closedAt: null, ignored: true },
      ],
      // One that spent nothing yet is to be placed too; spend of no campaign only while there is some.
      campaigns: [
        { campaignId: '120262021973060059', name: 'FR-White-Split', storeId: null, spend: 21137, unidentified: false },
        { campaignId: 'unidentified-1', name: 'Gasto sin identificar · Digital Books', storeId: null, spend: 500, unidentified: true },
        { campaignId: '77', name: 'Recién creada', storeId: null, spend: 0, unidentified: false },
        { campaignId: 'unidentified-2', name: 'Gasto sin identificar · Ebooks', storeId: null, spend: 0, unidentified: true },
      ],
    };
    const html = page();
    for (const text of ['Recién creada', 'ID 77', 'aria-label="Recién creada no aplica"', `3 campañas de Meta · ${formatMoney(21637, 'USD')} gastados`]) expect(html).toContain(text);
    expect(html).not.toContain('Gasto sin identificar · Ebooks');
    for (const text of ['<h1', 'Meta Ads', 'Sincronizar ahora', 'Importaciones', 'Última sincronización', 'Salió bien', '7 consultas a Meta',
      'Última sincronización diaria (28 días)', 'Todavía no corrió. Es una vez al día.', 'Cuentas publicitarias', 'Digital Books', 'Última importación buena', 'Sin errores',
      'Dejó de verse para el token', '«Sin campañas» dejó de verse', 'Esta cuenta ya no se usa', 'Campañas sin mercado', 'FR-White-Split', 'ID 120262021973060059',
      formatMoney(21137, 'USD'), 'Meta no lo atribuye a ninguna campaña de la lista', 'Oferta Uno · Español', 'Oferta Dos · Francés', 'aria-label="FR-White-Split no aplica"']) expect(html).toContain(text);
    expect(html).not.toContain('GoldenSpark');
    expect(html).not.toContain('ID unidentified-1');
    expect(html).not.toContain('Meta rechazó las últimas consultas');
    expect(html).not.toContain('Campañas que no aplican');
    expect(html).not.toContain('Falló');
    expect(html).not.toContain('Se vuelve a intentar');
    // A pass that failed says what Meta answered, and a resting sync until when.
    const old = { campaignId: '99', name: 'Vieja', storeId: null, excluded: true, spend: 41595, unidentified: false };
    queries['ad_spend:status'] = { ...queries['ad_spend:status'], autoSync: false, campaigns: [old], runs: { recent: failed, daily: good }, restingUntil: Date.UTC(2026, 11, 25, 9, 30) };
    const later = page();
    for (const text of ['Falló', 'Meta respondió: API access blocked.', `Meta rechazó las últimas consultas. Para no insistir, la sincronización automática espera hasta el ${formatDate(Date.UTC(2026, 11, 25, 9, 30))}.`,
      'No hay campañas sin mercado.', 'Campañas que no aplican (1)', 'Vieja', 'ID 99', formatMoney(41595, 'USD'), 'Volver a contar Vieja', 'tampoco en el total de Ateneo']) expect(later).toContain(text);
    expect(later).toContain('Volvé a intentar con «Sincronizar ahora».');
    expect(restNotice(null)).toBeNull();
    // A daily pass that failed stays marked until the next one, and says so next to a good sync.
    queries['ad_spend:status'] = { ...queries['ad_spend:status'], autoSync: true, runs: { recent: good, daily: failed }, restingUntil: null };
    const mixed = page();
    for (const text of ['Salió bien', 'Falló', 'Se vuelve a intentar sola en la próxima diaria. Hasta entonces queda marcada, aunque la sincronización común salga bien.']) expect(mixed).toContain(text);
    expect(mixed).not.toContain('en la próxima sincronización.');
  });

  it('says what is missing while the import is not configured, and waits for the data', () => {
    queries['ad_spend:status'] = { configured: false, accounts: [], campaigns: [], runs: { recent: null, daily: null } };
    const html = page();
    expect(html).toContain('La importación de Meta no está configurada');
    expect(html).toContain('META_ADS_TOKENS');
    expect(html).not.toContain('Sincronizar ahora');
    queries['ad_spend:status'] = undefined;
    expect(page()).toContain('Cargando Meta Ads');
  });
});

describe('where every campaign is', () => {
  const stores = [
    { _id: 's1', offerId: 'o1', name: 'Oferta Uno', language: 'es' }, { _id: 's2', offerId: 'o1', name: 'Oferta Uno', language: 'fr' },
    { _id: 's3', offerId: 'o2', name: 'Oferta Dos', language: 'pt' }, { _id: 's4', offerId: 'o2', name: 'Oferta Dos', language: 'en' },
  ];
  const campaigns = [
    { campaignId: '1', name: 'ES chica', storeId: 's1', spend: 100 }, { campaignId: '2', name: 'FR grande', storeId: 's2', spend: 900 },
    { campaignId: '3', name: 'FR media', storeId: 's2', spend: 500 }, { campaignId: '4', name: 'PT enorme', storeId: 's3', spend: 5000 },
    { campaignId: '5', name: 'Suelta', storeId: null, spend: 70 }, { campaignId: '6', name: 'Vieja', storeId: null, excluded: true, spend: 9000 },
  ];

  it('groups the campaigns that have a market by offer and by market, the ones that spent the most first', () => {
    const offers = campaignsByOffer(campaigns, stores);
    expect(offers.map(offer => [offer.name, offer.count, offer.spend])).toEqual([['Oferta Dos', 1, 5000], ['Oferta Uno', 3, 1500]]);
    // A market without campaigns is not listed, and neither is a campaign without a market.
    expect(offers[0].markets.map(market => market.store._id)).toEqual(['s3']);
    expect(offers[1].markets.map(market => [market.store._id, market.spend, market.campaigns.map(campaign => campaign.campaignId)])).toEqual([['s2', 1400, ['2', '3']], ['s1', 100, ['1']]]);
    expect(campaignsByOffer(campaigns, undefined)).toEqual([]);
    expect(campaignsSummary(campaigns.slice(0, 2))).toBe(`2 campañas de Meta · ${formatMoney(1000, 'USD')} gastados`);
  });

  it('shows them in the Meta Ads page, with the way to change the campaigns of each market', () => {
    queries['stores:list'] = stores;
    queries['ad_spend:status'] = { configured: true, autoSync: true, restingUntil: null, runs: { recent: null, daily: null }, accounts: [], campaigns };
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(MetaAdsPage)));
    for (const text of ['Campañas por oferta y mercado', 'Oferta Dos', 'Oferta Uno', 'Francés', 'Portugués', 'FR grande', 'PT enorme', formatMoney(1400, 'USD'), formatMoney(1500, 'USD'), 'Cambiar sus campañas',
      'href="/panel/tiendas/s2/configuracion"', `1 campaña de Meta · ${formatMoney(70, 'USD')} gastados`, 'Campañas que no aplican (1)']) expect(html).toContain(text);
    // The offer that spent the most comes first. Both are also named above, in the choice of a market.
    const placed = html.split('Campañas por oferta y mercado')[1];
    expect(placed.indexOf('Oferta Dos')).toBeLessThan(placed.indexOf('Oferta Uno'));
    queries['ad_spend:status'] = { ...queries['ad_spend:status'], campaigns: [campaigns[4]] };
    expect(renderToStaticMarkup(createElement(MemoryRouter, null, createElement(MetaAdsPage)))).toContain('Todavía no hay campañas con mercado.');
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
    { campaignId: '106', name: 'Recién creada', storeId: null, spend: 0, unidentified: false },
    { campaignId: 'unidentified-2', name: 'Gasto sin identificar · Ebooks', storeId: null, spend: 0, unidentified: true },
  ];
  const ids = list => list.map(campaign => campaign.campaignId);

  it('offers a market only the campaigns that have no market, and finds them by name or ID', () => {
    // Neither the ones of a market, its own or another, nor the ones that do not apply. One that
    // spent nothing yet is offered, last; spend of no campaign that came down to zero is not.
    expect(ids(campaignChoices(campaigns))).toEqual(['103', '102', 'unidentified-1', '106']);
    // Accents and capitals do not matter, every word typed has to be there, and an ID works too.
    expect(ids(campaignChoices(campaigns, '  espanol BROAD '))).toEqual(['103']);
    expect(ids(campaignChoices(campaigns, 'white'))).toEqual(['102']);
    expect(ids(campaignChoices(campaigns, '102'))).toEqual(['102']);
    expect(ids(campaignChoices(campaigns, 'retargeting'))).toEqual([]);
    expect(ids(campaignChoices(campaigns, 'unidentified'))).toEqual([]);
    expect(ids(campaignChoices(campaigns, 'vieja'))).toEqual([]);
    expect(marketCampaigns(campaigns, 's2')).toMatchObject({ spend: 21137, summary: `1 campaña de Meta · ${formatMoney(21137, 'USD')} gastados` });
    expect(marketCampaigns(campaigns, 's3')).toMatchObject({ own: [], summary: 'Sin campañas de Meta' });
  });

  it('shows the campaigns of the market and what they add up to, with no word on the ones without a market', () => {
    const status = { configured: true, campaigns };
    const html = renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's1', name: 'Oferta Uno' }, status }));
    for (const text of ['Campañas de Meta de este mercado', `1 campaña de Meta · ${formatMoney(400, 'USD')} gastados`, 'Agregar campañas', 'ES Retargeting', 'ID 104', 'Quitar ES Retargeting']) expect(html).toContain(text);
    // The list is in sight, not folded.
    expect(html).not.toContain('<details');
    // A campaign without a market is no one's: the market says nothing about it.
    expect(html).not.toContain('Español · Broad');
    expect(html).not.toContain('sin mercado');
    expect(html).not.toContain('role="status"');
    const empty = renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's3', name: 'Tres' }, status }));
    expect(empty).toContain('todavía no tiene campañas de Meta');
    // Only a market without campaigns can be marked as running none, and unmarked again.
    expect(empty).toContain('>Sin campaña</button>');
    expect(html).not.toContain('Sin campaña');
    const marked = renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's3', name: 'Tres', noCampaigns: true }, status }));
    for (const text of [`Sin campaña · ${formatMoney(0, 'USD')} de gasto publicitario`, 'marcado «Sin campaña»', 'Agregarle una campaña le quita la marca', '>Quitar marca</button>', 'Agregar campañas']) expect(marked).toContain(text);
    expect(marked).not.toContain('todavía no tiene campañas');
    expect(renderToStaticMarkup(createElement(MarketCampaigns, { store: { _id: 's1', name: 'Uno' }, status: { configured: false } }))).toBe('');
  });
});
