import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, PencilLine } from 'lucide-react';
import BalanceSummary from './BalanceSummary.jsx';
import { BalanceDetails } from './OfferDetail.jsx';
import { useMutation, useQuery } from 'convex/react';
import { ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api } from '@/lib/api.js';
import { amountHint, errorText, formatDate, formatDecimal, formatNumber, formatPeople, formatRate, formatUsd } from '@/lib/format.js';
import { campaignLabel, adDraftFrom, parseAdDraft, sameAsSaved } from '@/lib/ad-totals.js';
import { noCampaignsNote, pendingSpend, periodBalance, spendSource } from '@/lib/ad-spend.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { campaignAliases, campaignIdKey, campaignKey, groupSources, OTHER_SOURCES } from '../../../shared/attribution.js';
import Metric from './AnalyticsMetric.jsx';
import { adBalance } from '../../../shared/profitability.js';
import { BASE_CURRENCY } from '../../../shared/currencies.js';

const otherLinks = campaignKey(OTHER_SOURCES);
const adFields = [['impressions', 'Impresiones'], ['clicks', 'Clics en el enlace']];

// The historical balance of a market and of each of its campaigns. Their spend is the one
// imported from Meta, which comes with the historical report (`history.data.ads`), or zero for a
// market the seller said runs no campaign. The totals typed by hand (adTotals) are what a
// market or a campaign without either falls back to; next to them they are only shown, to compare.
export function useMetaAds(store, history, enabled) {
  const totals = useQuery(api.adTotals.list, enabled ? { storeId: store._id } : 'skip');
  const save = useMutation(api.adTotals.save);
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const imported = history.data?.ads;
  const aliases = useMemo(() => campaignAliases(imported?.campaigns), [imported]);
  const campaigns = useMemo(() => groupSources(history.data?.sources ?? [], 'campaign', aliases).filter(row => row.key && row.key !== otherLinks), [history.data, aliases]);
  const labels = new Map(campaigns.map(row => [row.key, campaignLabel(row)]));
  // An imported campaign is listed even before it brought a visit.
  const importedOf = scope => imported?.campaigns.find(campaign => campaignIdKey(campaign.campaignId) === scope);
  for (const campaign of imported?.campaigns ?? []) {
    const key = campaignIdKey(campaign.campaignId);
    labels.set(key, campaignLabel({ name: campaign.name, id: campaign.campaignId, ids: campaign.ids }));
  }
  // The totals typed for a campaign were saved under its name, before links carried IDs. They
  // are paired when read, by the ID first and then by the name of the campaign.
  const savedFor = scope => {
    const direct = totals?.find(row => row.campaign === scope);
    const campaign = !direct && scope ? importedOf(scope) : null;
    return direct ?? (campaign?.cleanName ? totals?.find(row => row.campaign === campaignIdKey(campaign.cleanName)) : undefined);
  };
  const paired = new Set((imported?.campaigns ?? []).filter(campaign => campaign.cleanName).map(campaign => campaignIdKey(campaign.cleanName)));
  for (const row of totals ?? []) {
    if (row.campaign && !labels.has(row.campaign) && !paired.has(row.campaign)) labels.set(row.campaign, row.campaign);
  }
  for (const [key, entry] of Object.entries(drafts)) {
    if (key && !labels.has(key)) labels.set(key, entry.label);
  }
  const pending = Object.entries(drafts);
  const unsaved = pending.length > 0;
  const canSave = pending.every(([, item]) => !parseAdDraft(item.draft).invalid.length);
  useEffect(() => {
    if (!unsaved) return;
    const warn = event => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  function edit(scope, nextDraft) {
    const saved = savedFor(scope);
    const entry = drafts[scope];
    setError('');
    const parsed = parseAdDraft(nextDraft);
    setDrafts(previous => {
      const next = { ...previous };
      if (parsed.invalid.length || !sameAsSaved(parsed.values, saved)) {
        next[scope] = { draft: nextDraft, label: labels.get(scope) ?? 'Todo el mercado', target: saved?.campaign ?? scope, base: entry ? entry.base : saved?.updatedAt ?? null };
      } else delete next[scope];
      return next;
    });
  }

  async function saveAll() {
    if (busy || !canSave) return;
    setBusy(true);
    setError('');
    try {
      for (const [campaign, item] of pending) {
        const { values } = parseAdDraft(item.draft);
        await save({ storeId: store._id, campaign: item.target, ...values, expectedUpdatedAt: item.base });
        setDrafts(({ [campaign]: _saved, ...rest }) => rest);
      }
    } catch (cause) {
      setError(errorText(cause, 'No se pudieron guardar los datos de Meta. Volvé a intentar.'));
    } finally {
      setBusy(false);
    }
  }

  function formFor(scope) {
    const saved = savedFor(scope);
    const entry = drafts[scope];
    const draft = entry?.draft ?? adDraftFrom(saved);
    const activity = scope ? campaigns.find(row => row.key === scope) : history.data?.total;
    const { values, invalid } = parseAdDraft(draft);
    const spend = draft.spend === null ? saved?.spend : values.spend;
    const typed = history.data && { ...adBalance(activity ?? {}, spend, history.data.fx), clicks: values.clicks, impressions: values.impressions };
    // The market's imported balance comes measured with the report. A campaign has its own
    // spend, set against all its sales, old links and new.
    const campaign = scope ? importedOf(scope) : null;
    const profit = imported?.profit;
    const trusted = profit && !profit.pending;
    const fromMeta = !profit || profit.spend == null ? null : !scope ? periodBalance(profit) : campaign && {
      ...adBalance(activity ?? {}, trusted ? { amount: campaign.spend, currency: BASE_CURRENCY } : null, null),
      spend: campaign.spend, clicks: campaign.clicks, impressions: campaign.impressions,
    };
    const balance = fromMeta || typed;
    return {
      saved, draft, invalid, activity, balance, changed: Boolean(entry),
      // What Meta says, with what had been typed for it. `noCampaigns`: it is zero because the
      // seller said the market runs none.
      imported: fromMeta && { spend: fromMeta.spend, clicks: fromMeta.clicks, impressions: fromMeta.impressions, typed: typed?.spend ?? null, pending: pendingSpend(profit), noCampaigns: Boolean(imported.noCampaigns) },
      metrics: funnelMetrics(activity, { balance, clicks: balance?.clicks, impressions: balance?.impressions }),
      edit: draft => edit(scope, draft),
    };
  }

  function discard() {
    setDrafts({});
    setError('');
  }

  return { market: formFor(''), formFor, labels, loading: totals === undefined, busy, unsaved, canSave, pending, error, saveAll, discard };
}

function SpendField({ form, busy, label }) {
  const { draft, invalid, edit, balance, saved } = form;
  const [replacing, setReplacing] = useState(false);
  const legacy = saved?.spend && saved.spend.currency !== BASE_CURRENCY;
  if (draft.spend === null && !replacing) return <div className="space-y-1">
    <p className="text-sm font-medium">{label} (USD)</p>
    <p className="font-semibold">{formatUsd(balance?.spend)}</p>
    <p className="text-xs text-muted-foreground">El gasto anterior se convierte solo para este informe.</p>
    <Button variant="outline" disabled={busy} onClick={() => setReplacing(true)}>Reemplazar gasto en USD</Button>
  </div>;
  function changeSpend(value) {
    // An empty replacement must not clear a legacy amount on a count-only save.
    edit({ ...draft, spend: legacy && !value.trim() ? null : value });
  }
  return <div className="space-y-2">
    <Field label={label + ' (USD)'} hint={(invalid.includes('spend') ? 'Ingresá un importe válido. ' : '') + amountHint('USD')}>
      {props => <Input {...props} inputMode="decimal" autoFocus={replacing} disabled={busy} value={draft.spend ?? ''} aria-invalid={invalid.includes('spend')} onChange={e => changeSpend(e.target.value)} />}
    </Field>
    {legacy && <>
      <p className="text-xs leading-5 text-muted-foreground">Dejá el campo vacío para conservar el gasto anterior.</p>
      <Button variant="ghost" disabled={busy} onClick={() => { changeSpend(''); setReplacing(false); }}>Cancelar reemplazo</Button>
    </>}
  </div>;
}

function SaveActions({ ads, saved }) {
  const { busy, unsaved, canSave, pending, error, saveAll, discard } = ads;
  return <>
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={busy || !unsaved || !canSave} onClick={saveAll}>{busy ? 'Guardando…' : 'Guardar'}</Button>
      {unsaved && <Button variant="ghost" disabled={busy} onClick={discard}>Descartar</Button>}
      <p role="status" className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{unsaved
        ? (canSave ? 'Cambios sin guardar' : 'Revisá los campos marcados') + ' · ' + pending.map(([, item]) => item.label).join(', ')
        : saved ? 'Guardado el ' + formatDate(saved.updatedAt) : ''}</p>
    </div>
    <ErrorAlert>{error}</ErrorAlert>
  </>;
}

// The balance uses what Meta says, or zero for a market marked as running no campaign. What
// had been typed by hand stays next to it, to compare.
function SpendSources({ imported }) {
  const figures = [[spendSource(imported.noCampaigns), formatUsd(imported.spend)]];
  if (imported.typed != null) figures.push(['Cargado a mano antes', formatUsd(imported.typed)], ['Diferencia', formatUsd(imported.spend - imported.typed)]);
  return <div className="space-y-2 rounded-xl border bg-card px-4 py-3 text-sm">
    <dl className="flex min-w-0 flex-wrap gap-x-6 gap-y-2 tabular-nums">
      {figures.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
    </dl>
    <p className="text-xs leading-5 text-muted-foreground">{imported.noCampaigns ? noCampaignsNote() : 'El balance usa el gasto importado de Meta'}{imported.typed != null && ', que reemplaza al cargado a mano'}.</p>
  </div>;
}

function ImportedFigures({ imported }) {
  const figures = [['Gasto publicitario (USD)', formatUsd(imported.spend)], ['Impresiones', formatNumber(imported.impressions)], ['Clics en el enlace', formatNumber(imported.clicks)]];
  return <>{figures.map(([label, value]) => <div key={label} className="space-y-2">
    <p className="text-sm font-medium">{label}</p>
    <p className="flex h-9 items-center text-base font-semibold tabular-nums">{value}</p>
    <p className="text-xs text-muted-foreground">{spendSource(imported.noCampaigns)}.</p>
  </div>)}</>;
}

export function MarketAdSummary({ ads, history, store }) {
  const { market: form } = ads;
  const { balance, saved, changed, imported } = form;
  const ready = !ads.loading && balance;
  return <section aria-label="Rentabilidad histórica del mercado" className="space-y-3">
    <header className="flex flex-wrap items-baseline justify-between gap-1">
      <h2 className="text-lg font-semibold tracking-tight">Balance del mercado</h2>
      <p className="text-xs text-muted-foreground">Todo el historial · USD{history.data?.asOf && ' · Actualizado ' + formatDate(history.data.asOf)}</p>
    </header>
    {ready ? <>
      <BalanceSummary row={balance} market pending={imported ? imported.pending : undefined} />
      {changed && <p role="status" className="text-sm font-medium text-[var(--order-pending)]">Vista previa con cambios sin guardar.</p>}
      {imported && <SpendSources imported={imported} />}
    </> : history.error ? <><ErrorAlert>{history.error}</ErrorAlert><Button variant="outline" onClick={history.retry}>Volver a intentar</Button></>
      : <PageSkeleton label="Cargando las compras y la facturación" />}
    <div className="flex flex-wrap items-start gap-2">
      {!ads.loading && !imported && <details className="group open:basis-full open:rounded-xl open:border open:bg-card open:p-4">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-accent">
          <PencilLine size={16} aria-hidden="true" />{saved?.spend ? 'Editar gasto' : 'Cargar gasto'}
          <ChevronDown size={16} className="group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="mt-4 grid items-center gap-4 @[44rem]:grid-cols-[minmax(0,22rem)_1fr]">
          <SpendField form={form} busy={ads.busy} label="Gasto total de la oferta en este mercado" />
          <div className="min-w-0"><SaveActions ads={ads} saved={saved} /></div>
        </div>
      </details>}
      {/* The detail reads the same stretch the balance measures, or it would not add up. */}
      {ready && store && <BalanceDetails key={history.data.asOf} offerId={store.offerId} asOf={history.data.asOf}
        row={{ ...balance, storeId: store._id }} rateDate={history.data.fx?.date} />}
    </div>
  </section>;
}

export default function MetaAdsSection({ ads, history }) {
  const [selectedScope, setScope] = useState('');
  const { labels, busy } = ads;
  const scope = labels.has(selectedScope) ? selectedScope : '';
  const form = scope ? ads.formFor(scope) : ads.market;
  const { saved, draft, invalid, edit, metrics: m, balance, activity, imported } = form;
  const { landingPeople, checkoutPeople } = m;
  const spend = balance?.spend;
  const { ticket, targetConversion, requiredSales, maxPersonCost } = m;
  const visits = history.data ? formatPeople(landingPeople, activity?.missingLanding) : '…';
  const checkouts = formatPeople(checkoutPeople, activity?.missingCheckout);
  return <section aria-label="Meta Ads" id="meta-ads" tabIndex={-1} className="dashboard-card scroll-mt-24 space-y-4 p-5 sm:p-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Meta Ads</h2>
        <p className="text-sm text-muted-foreground">Todo el historial {scope ? 'de la campaña' : 'del mercado'} · USD</p>
      </div>
      {labels.size > 0 && <Field label="Campaña de Meta Ads" className="min-w-0 max-w-full">{props =>
        <NativeSelect {...props} value={scope} onChange={e => setScope(e.target.value)}>
          <option value="">Todo el mercado</option>
          {[...labels].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </NativeSelect>}
      </Field>}
    </header>
    {ads.loading ? <PageSkeleton label="Cargando los datos guardados de Meta Ads" /> : <>
      {scope && balance && <BalanceSummary row={balance} market pending={imported ? imported.pending : undefined} />}
      {scope && imported && <SpendSources imported={imported} />}
      <div className={`grid gap-4 sm:grid-cols-2 ${imported || scope ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
        {imported ? <ImportedFigures imported={imported} /> : <>
          {scope && <SpendField key={scope} form={form} busy={busy} label="Gasto publicitario" />}
          {adFields.map(([field, label]) => <Field key={field} label={label} hint={invalid.includes(field) ? 'Usá un número entero, sin signos ni separadores.' : undefined}>
            {props => <Input {...props} inputMode="numeric" disabled={busy} value={draft[field]} aria-invalid={invalid.includes(field)} onChange={e => edit({ ...draft, [field]: e.target.value })} />}
          </Field>)}
        </>}
        <div className="space-y-2">
          <p className="text-sm font-medium">Personas en la página de destino</p>
          <p className="flex h-9 items-center text-base font-semibold tabular-nums">{visits}</p>
          <p className="text-xs text-muted-foreground">Personas únicas que vieron la landing o el quiz.</p>
        </div>
      </div>
      {!imported && <SaveActions ads={ads} saved={saved} />}
      {history.error && <div><ErrorAlert>{history.error}</ErrorAlert><Button variant="outline" onClick={history.retry}>Volver a intentar</Button></div>}
      {!history.error && !history.data && <p role="status">Cargando las personas y compras históricas…</p>}
      <dl className="grid gap-x-5 sm:grid-cols-2 lg:grid-cols-3">
        <Metric label="CTR del enlace" value={formatRate(m.ctr)} formula="Clics en el enlace ÷ impresiones × 100">Clics en el enlace por cada 100 impresiones. Cargá ambos totales de Meta para calcularlo.</Metric>
        <Metric label="Costo por clic (CPC)" value={formatUsd(m.cpc)} formula="Gasto ÷ clics en el enlace">Cuánto pagaste por cada clic en el enlace. Una persona puede hacer varios clics.</Metric>
        <Metric label="Costo por mil (CPM)" value={formatUsd(m.cpm)} formula="Gasto × 1.000 ÷ impresiones">Cuánto pagaste por cada mil impresiones del anuncio.</Metric>
        {m.costPerPerson != null && <Metric label="Costo por persona en la landing" value={formatUsd(m.costPerPerson)} formula={`Gasto (${formatUsd(spend)}) ÷ personas en la landing (${visits})`}>Cuánto gastaste en publicidad por cada persona que llegó. Comparalo con el ingreso por persona para ver si cubre su costo.</Metric>}
        {m.checkoutCost != null && <Metric label="Costo por persona en el checkout" value={formatUsd(m.checkoutCost)} formula={`Gasto (${formatUsd(spend)}) ÷ personas en el checkout (${checkouts})`}>Cuánto gastaste por cada persona que llegó a la página de pago. Usalo para comparar cuánto le cuesta a cada campaña llevar gente hasta allí.</Metric>}
        {history.data && m.landingRate != null && <Metric label="Personas por clic" value={formatRate(m.landingRate)} formula={`Personas en la página de destino (${visits}, landing y quiz) ÷ clics en el enlace × 100`}>Compara las personas que se midieron en el mercado con los clics que informa Meta. Una persona que hace clic varias veces cuenta una sola vez. Si hay muchos clics y pocas personas, comprobá el enlace, la carga en móvil y la medición de la página. Incluye personas que no vienen de anuncios, así que puede superar el 100 %.</Metric>}
      </dl>
      {ticket != null && <details className="group border-t">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold">Punto de equilibrio <ChevronDown size={16} className="group-open:rotate-180" aria-hidden="true" /></summary>
        <dl className="grid gap-x-5 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="CPA máximo" value={formatUsd(ticket)} formula="Ingresos netos ÷ compras principales">Es el ingreso medio por pedido, incluidas las ofertas post-compra. Si el CPA supera este importe, el ingreso neto no alcanza para cubrir publicidad.</Metric>
          {targetConversion != null && <Metric label="Conversión necesaria" value={formatRate(targetConversion)} formula="Costo por persona ÷ ingreso medio por pedido">Porcentaje de personas que tendrían que comprar si mantenés el costo por persona y el ingreso por pedido actuales.</Metric>}
          {requiredSales != null && <Metric label="Ventas necesarias" value={formatDecimal(requiredSales)} formula="Gasto ÷ ingreso medio por pedido">Cantidad total de pedidos para cubrir el gasto del período al ingreso medio actual. Se redondea hacia arriba a una venta entera.</Metric>}
          {maxPersonCost != null && <Metric label="Costo máximo por persona" value={formatUsd(maxPersonCost)} formula="Conversión actual × ingreso medio por pedido">Si la conversión y el ingreso por pedido se mantienen, este es el máximo que podés gastar por cada persona que llega a la landing.</Metric>}
        </dl>
      </details>}
      {(activity?.missingLanding || activity?.missingCheckout) && <p className="text-sm text-muted-foreground">Hay visitas sin identificador. Solo se calculan tasas y costos con recuentos completos.</p>}
      {history.data && spend != null && !activity?.missingLanding && landingPeople === 0 && <p className="text-sm text-muted-foreground">El costo por persona aparece con la primera visita registrada a la landing.</p>}
    </>}
  </section>;
}
