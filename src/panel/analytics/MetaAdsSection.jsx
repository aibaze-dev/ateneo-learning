import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api } from '@/lib/api.js';
import { amountHint, errorText, formatDate, formatDecimal, formatNumber, formatPeople, formatRate, formatRoas, formatUsd } from '@/lib/format.js';
import { balanceWarnings, adDraftFrom, parseAdDraft, sameAsSaved } from '@/lib/ad-totals.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { campaignKey, groupSources, OTHER_SOURCES } from '../../../shared/attribution.js';
import Metric from './AnalyticsMetric.jsx';
import { adBalance } from '../../../shared/profitability.js';
import { BASE_CURRENCY } from '../../../shared/currencies.js';

const otherLinks = campaignKey(OTHER_SOURCES);
const adFields = [['impressions', 'Impresiones'], ['clicks', 'Clics en el enlace']];

export function useMetaAds(store, history, enabled) {
  const totals = useQuery(api.adTotals.list, enabled ? { storeId: store._id } : 'skip');
  const save = useMutation(api.adTotals.save);
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const campaigns = useMemo(() => groupSources(history.data?.sources ?? [], 'campaign').filter(row => row.key && row.key !== otherLinks), [history.data]);
  const labels = new Map(campaigns.map(row => [row.key, row.id && row.id !== row.name ? row.name + ' · ' + row.id : row.name]));
  for (const row of totals ?? []) {
    if (row.campaign && !labels.has(row.campaign)) labels.set(row.campaign, row.campaign);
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
    const saved = totals?.find(row => row.campaign === scope);
    const entry = drafts[scope];
    setError('');
    const parsed = parseAdDraft(nextDraft);
    setDrafts(previous => {
      const next = { ...previous };
      if (parsed.invalid.length || !sameAsSaved(parsed.values, saved)) {
        next[scope] = { draft: nextDraft, label: labels.get(scope) ?? 'Todo el mercado', base: entry ? entry.base : saved?.updatedAt ?? null };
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
        await save({ storeId: store._id, campaign, ...values, expectedUpdatedAt: item.base });
        setDrafts(({ [campaign]: _saved, ...rest }) => rest);
      }
    } catch (cause) {
      setError(errorText(cause, 'No se pudieron guardar los datos de Meta. Volvé a intentar.'));
    } finally {
      setBusy(false);
    }
  }

  function formFor(scope) {
    const campaign = campaigns.find(row => row.key === scope);
    const saved = totals?.find(row => row.campaign === scope);
    const entry = drafts[scope];
    const draft = entry?.draft ?? adDraftFrom(saved);
    const activity = scope ? campaign : history.data?.total;
    const { values, invalid } = parseAdDraft(draft);
    const spend = draft.spend === null ? saved?.spend : values.spend;
    const balance = history.data && adBalance(activity ?? {}, spend, history.data.fx);
    const m = funnelMetrics(activity, { balance, clicks: values.clicks, impressions: values.impressions });
    return { saved, draft, invalid, m, balance, activity,
      edit: draft => edit(scope, draft),
    };
  }

  function discard() {
    setDrafts({});
    setError('');
  }

  return { formFor, labels, loading: totals === undefined, busy, unsaved, canSave, pending, error, saveAll, discard };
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
      <p role="status" className="text-sm text-muted-foreground">{unsaved
        ? (canSave ? 'Cambios sin guardar' : 'Revisá los campos marcados') + ' · ' + pending.map(([, item]) => item.label).join(', ')
        : saved ? 'Guardado el ' + formatDate(saved.updatedAt) : ''}</p>
    </div>
    <ErrorAlert>{error}</ErrorAlert>
  </>;
}

function BalanceNotes({ balance }) {
  return balanceWarnings(balance).map(message => <p key={message} className="text-sm text-muted-foreground">{message}</p>);
}

export function MarketAdSummary({ ads, history }) {
  const form = ads.formFor('');
  const { m, balance } = form;
  const { purchases } = m;
  const ready = !ads.loading && history.data;
  return <section aria-label="Rentabilidad histórica del mercado" className="grid gap-3 sm:grid-cols-2">
    <div className="dashboard-card space-y-2 p-5">
      <h2 className="text-sm font-medium">Costo por compra (CPA)</h2>
      <p className="text-3xl font-semibold tabular-nums">{ready && m.cpa != null ? formatUsd(m.cpa) : '—'}</p>
      <p className="text-xs text-muted-foreground">{ready && purchases === 0
        ? 'El CPA aparece con la primera compra principal pagada.'
        : 'Gasto total dividido por las compras principales pagadas de este mercado.'}</p>
      {ready && purchases > 0 && <p className="text-sm text-muted-foreground">Compras principales en todo el historial · {formatNumber(purchases)}</p>}
    </div>
    <div className="dashboard-card space-y-3 p-5">
      <h2 className="text-sm font-medium">ROAS estimado</h2>
      <p className="text-3xl font-semibold tabular-nums">{ready && balance?.roas != null ? formatRoas(balance.roas) : '—'}</p>
      <p className="text-xs text-muted-foreground">Ingresos netos de todas las monedas al valor original en USD, divididos por el gasto en USD.</p>
      {ads.loading ? <p role="status">Cargando el gasto guardado…</p> : <>
        {ready && balance && <BalanceNotes balance={balance} />}
        <SpendField form={form} busy={ads.busy} label="Gasto total de la oferta en este mercado" />
        {balance?.spend === 0 && <p className="text-xs text-muted-foreground">El ROAS requiere un gasto mayor que cero.</p>}
        <SaveActions ads={ads} saved={form.saved} />
      </>}
      {history.error ? <><ErrorAlert>{history.error}</ErrorAlert><Button variant="outline" onClick={history.retry}>Volver a intentar</Button></>
        : !history.data && <p role="status" className="text-xs text-muted-foreground">Cargando las compras y la facturación…</p>}
    </div>
  </section>;
}

export default function MetaAdsSection({ ads, history }) {
  const [selectedScope, setScope] = useState('');
  const { labels, busy } = ads;
  const scope = labels.has(selectedScope) ? selectedScope : '';
  const form = ads.formFor(scope);
  const { saved, draft, invalid, edit, m, balance, activity } = form;
  const { landingPeople, checkoutPeople, purchases } = m;
  const spend = balance?.spend;
  const { ticket, targetConversion, requiredSales, maxPersonCost } = m;
  const visits = history.data ? formatPeople(landingPeople, activity?.missingLanding) : '…';
  const checkouts = formatPeople(checkoutPeople, activity?.missingCheckout), orders = formatNumber(purchases);
  return <section aria-label="Meta Ads" className="dashboard-card space-y-4 p-5 sm:p-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Meta Ads</h2>
        <p className="text-sm text-muted-foreground">Totales desde el inicio {scope ? 'de la campaña' : 'del mercado'}.</p>
      </div>
      {labels.size > 0 && <Field label="Campaña de Meta Ads" className="min-w-0 max-w-full">{props =>
        <NativeSelect {...props} value={scope} onChange={e => setScope(e.target.value)}>
          <option value="">Todo el mercado</option>
          {[...labels].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </NativeSelect>}
      </Field>}
    </header>
    {ads.loading ? <PageSkeleton label="Cargando los datos guardados de Meta Ads" /> : <>
      <div className={`grid gap-4 sm:grid-cols-2 ${scope ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
        {scope && <SpendField key={scope} form={form} busy={busy} label="Gasto publicitario" />}
        {adFields.map(([field, label]) => <Field key={field} label={label} hint={invalid.includes(field) ? 'Usá un número entero, sin signos ni separadores.' : undefined}>
          {props => <Input {...props} inputMode="numeric" disabled={busy} value={draft[field]} aria-invalid={invalid.includes(field)} onChange={e => edit({ ...draft, [field]: e.target.value })} />}
        </Field>)}
        <div className="space-y-2">
          <p className="text-sm font-medium">Personas en la página de destino</p>
          <p className="flex h-9 items-center text-base font-semibold tabular-nums">{visits}</p>
          <p className="text-xs text-muted-foreground">Personas únicas que vieron la landing o el quiz.</p>
        </div>
      </div>
      <SaveActions ads={ads} saved={saved} />
      {history.error && <div><ErrorAlert>{history.error}</ErrorAlert><Button variant="outline" onClick={history.retry}>Volver a intentar</Button></div>}
      {!history.error && !history.data && <p role="status">Cargando las personas y compras históricas…</p>}
      <dl className="grid gap-x-5 sm:grid-cols-2 lg:grid-cols-3">
        {m.costPerPerson != null && <Metric label="Costo por persona en la landing" value={formatUsd(m.costPerPerson)} formula={`Gasto (${formatUsd(spend)}) ÷ personas en la landing (${visits})`}>Cuánto gastaste en publicidad por cada persona que llegó. Comparalo con el ingreso por persona para ver si cubre su costo.</Metric>}
        {scope && m.cpa != null && <Metric label="Costo por compra (CPA)" value={formatUsd(m.cpa)} formula={`Gasto (${formatUsd(spend)}) ÷ compras principales (${orders})`}>Cuánto costó conseguir un pedido principal pagado. Comparalo con el CPA máximo para ver cuánto margen queda para otros costos.</Metric>}
        {scope && history.data && balance?.roas != null && <Metric label="ROAS estimado" value={formatRoas(balance.roas)} formula={`Ingresos netos (${formatUsd(balance.income)}) ÷ gasto (${formatUsd(balance.spend)})`}>Incluye todas las monedas y descuenta devoluciones. A 1× cubrís exactamente la publicidad, antes de comisiones y otros costos.</Metric>}
        {m.checkoutCost != null && <Metric label="Costo por persona en el checkout" value={formatUsd(m.checkoutCost)} formula={`Gasto (${formatUsd(spend)}) ÷ personas en el checkout (${checkouts})`}>Cuánto gastaste por cada persona que llegó a la página de pago. Usalo para comparar cuánto le cuesta a cada campaña llevar gente hasta allí.</Metric>}
        {m.ctr != null && <Metric label="CTR del enlace" value={formatRate(m.ctr)} formula="Clics en el enlace ÷ impresiones × 100">Indica cuántos clics recibió el enlace por cada 100 impresiones. Compará anuncios de la misma campaña para ver cuál invita mejor a entrar.</Metric>}
        {history.data && m.landingRate != null && <Metric label="Personas por clic" value={formatRate(m.landingRate)} formula={`Personas en la página de destino (${visits}, landing y quiz) ÷ clics en el enlace × 100`}>Compara las personas que se midieron en el mercado con los clics que informa Meta. Una persona que hace clic varias veces cuenta una sola vez. Si hay muchos clics y pocas personas, comprobá el enlace, la carga en móvil y la medición de la página. Incluye personas que no vienen de anuncios, así que puede superar el 100 %.</Metric>}
        {ticket != null && <Metric label="CPA máximo" value={formatUsd(ticket)} formula="Ingresos netos ÷ compras principales">Es el ingreso medio por pedido, incluidas las ofertas post-compra. Si el CPA supera este importe, el ingreso neto no alcanza para cubrir publicidad.</Metric>}
        {targetConversion != null && <Metric label="Conversión necesaria" value={formatRate(targetConversion)} formula="Costo por persona ÷ ingreso medio por pedido">Porcentaje de personas que tendrían que comprar si mantenés el costo por persona y el ingreso por pedido actuales.</Metric>}
        {requiredSales != null && <Metric label="Ventas necesarias" value={formatDecimal(requiredSales)} formula="Gasto ÷ ingreso medio por pedido">Cantidad total de pedidos para cubrir el gasto del período al ingreso medio actual. Se redondea hacia arriba a una venta entera.</Metric>}
        {maxPersonCost != null && <Metric label="Costo máximo por persona" value={formatUsd(maxPersonCost)} formula="Conversión actual × ingreso medio por pedido">Si la conversión y el ingreso por pedido se mantienen, este es el máximo que podés gastar por cada persona que llega a la landing.</Metric>}
      </dl>
      {scope && history.data && balance && <BalanceNotes balance={balance} />}
      {scope && spend === 0 && <p className="text-sm">El ROAS requiere un gasto mayor que cero.</p>}
      {scope && history.data && spend != null && purchases === 0 && <p className="text-sm text-muted-foreground">El costo por compra aparece con la primera compra registrada.</p>}
      {(activity?.missingLanding || activity?.missingCheckout) && <p className="text-sm text-muted-foreground">Hay visitas sin identificador. Solo se calculan tasas y costos con recuentos completos.</p>}
      {history.data && spend != null && !activity?.missingLanding && landingPeople === 0 && <p className="text-sm text-muted-foreground">El costo por persona aparece con la primera visita registrada a la landing.</p>}
    </>}
  </section>;
}
