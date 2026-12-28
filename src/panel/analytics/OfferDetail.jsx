import DeviceBreakdown from './DeviceBreakdown.jsx';
import { useState } from 'react';
import { useAction } from 'convex/react';
import { ChevronDown, Funnel } from 'lucide-react';
import ConversionFunnel from './ConversionFunnel.jsx';
import { Button } from '@/components/ui/button';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { ratio } from '../../../shared/profitability.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { errorText, formatDay, formatUsd, formatNumber, formatRate } from '@/lib/format.js';

function Breakdown({ detail }) {
  const lines = [
    ['Producto principal', detail.mainUsd, detail.partialMain],
    ['Extras del checkout', detail.extraUsd, detail.partialExtras, detail.withExtras],
    ['Postcompras', detail.postUsd, detail.partialPost, detail.withPost],
  ];
  const colors = ['bg-chart-1', 'bg-chart-2', 'bg-chart-4'];
  const total = detail.mainUsd + detail.extraUsd + detail.postUsd;
  return <section className="min-w-0 space-y-3">
    <h3 className="text-base font-semibold">Ingresos y aceptación</h3>
    {total > 0 && <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-sm">
      {lines.map(([label, amount], i) => <span key={label} className={colors[i]} style={{ width: amount / total * 100 + '%' }} />)}
    </div>}
    <dl className="divide-y">
      {lines.map(([label, amount, partial, count], i) => <div key={label} className="flex flex-wrap items-baseline justify-between gap-1 py-2">
        <dt className="flex items-center gap-2"><i aria-hidden="true" className={'size-2.5 rounded-sm ' + colors[i]} />{label}</dt>
        <dd className="font-semibold">{formatUsd(amount)}{partial && ' (parcial)'}</dd>
        {count != null && <dd className="basis-full text-xs text-muted-foreground">
          {formatNumber(count)} de {formatNumber(detail.purchases)} compras · {formatRate(ratio(count, detail.purchases))} de aceptación
        </dd>}
      </div>)}
    </dl>
    <p className="text-xs leading-5 text-muted-foreground">Principal y extras se estiman según su peso en el pedido neto. Las postcompras tienen cobros propios. Cada compra cuenta una vez por tipo de adicional.</p>
  </section>;
}

function Detail({ row, detail }) {
  if (detail.purchases !== row.purchases || detail.mainUsd + detail.extraUsd + detail.postUsd !== (row.income ?? 0)) {
    return <ErrorAlert>Los pagos cambiaron. Actualizá el balance para ver el detalle correspondiente.</ErrorAlert>;
  }
  const metrics = funnelMetrics({
    landingPeople: detail.landing, checkoutPeople: detail.checkout, purchases: row.purchases,
    missingLanding: detail.missingLanding, missingCheckout: detail.missingCheckout,
  }, { balance: row, clicks: row.clicks, impressions: row.impressions });
  const stats = [
    ['Margen', formatRate(row.margin)],
    ['Ticket medio', formatUsd(row.ticket)],
    ['CPA máximo', formatUsd(row.ticket)],
    ['CTR del enlace', formatRate(metrics.ctr)],
    ['CPM', formatUsd(metrics.cpm)],
  ];
  return <div className="space-y-5 rounded-xl border bg-card p-3 text-sm tabular-nums sm:p-5">
    <dl className="grid grid-cols-2 gap-3 border-b pb-4 sm:grid-cols-5">
      {stats.map(([label, value]) => <div key={label}>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1 font-semibold [overflow-wrap:anywhere]">{value}</dd>
      </div>)}
    </dl>
    {(row.impressions == null || row.clicks == null) && <p className="text-xs text-muted-foreground">
      Faltan {row.impressions == null && row.clicks == null ? 'impresiones y clics' : row.impressions == null ? 'impresiones' : 'clics'} de Meta {row.storeId ? 'en este mercado' : 'en uno o más mercados'}.
    </p>}
    <div className="grid gap-6 @[50rem]:grid-cols-[1.25fr_1fr] @[50rem]:gap-10">
      <ConversionFunnel history={row} metrics={metrics} missingLanding={detail.missingLanding} missingCheckout={detail.missingCheckout} />
      <Breakdown detail={detail} />
    </div>
    {detail.systems && <DeviceBreakdown data={detail} aggregate />}
  </div>;
}

// The parent unmounts on refresh, offer change or period change. Collapse retains its result
// and any in-flight request, without loading the hidden rows. `day`: the business day the
// balance was narrowed to, if any.
export function useOfferDetail(offerId, asOf, row, day) {
  const report = useAction(api.analytics.offerDetail);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState(null);
  async function load() {
    setState({ loading: true });
    try {
      const detail = await report({ offerId, asOf, ...(day ? { day } : {}), ...(row.storeId ? { storeId: row.storeId } : {}) });
      setState({ detail });
    } catch (error) {
      setState({ error: errorText(error, 'No se pudo cargar el detalle.') });
    }
  }
  function toggle() {
    if (!state) load();
    setExpanded(!expanded);
  }
  const content = expanded && (state.loading ? <PageSkeleton label={day ? 'Calculando el detalle del día' : 'Calculando el detalle histórico'} />
    : state.error ? <div className="space-y-2"><ErrorAlert>{state.error}</ErrorAlert><Button variant="outline" onClick={load}>Reintentar detalle</Button></div>
      : <Detail row={row} detail={state.detail} />);
  return { expanded, toggle, content };
}

export function BalanceDetails({ offerId, asOf, row, rateDate, day }) {
  const { expanded, toggle, content } = useOfferDetail(offerId, asOf, row, day);
  return <>
    <Button variant="outline" className={row.storeId ? undefined : 'w-full @[32rem]:w-auto'} aria-expanded={expanded} onClick={toggle}>
      <Funnel aria-hidden="true" />{expanded ? 'Ocultar embudo y extras' : 'Ver embudo y extras'}
      <ChevronDown aria-hidden="true" className={expanded ? 'rotate-180' : ''} />
    </Button>
    <details className="group ml-auto text-xs text-muted-foreground open:basis-full">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1">Cómo se calcula el balance <ChevronDown size={15} className="group-open:rotate-180" aria-hidden="true" /></summary>
      <p className="max-w-3xl leading-5">Los ingresos incluyen postcompras y descuentan devoluciones al valor original en USD.
        {' '}{row.storeId ? 'El balance' : 'La ganancia'} descuenta publicidad, antes de comisiones y otros costos.
        {' '}El ROAS divide los ingresos netos por el gasto. El CPA divide el gasto por las compras principales y el CPA máximo equivale al ticket medio.
        {rateDate && ' Cotización para gastos históricos del ' + formatDay(rateDate) + '.'}
      </p>
    </details>
    {expanded && <div className="min-w-0 basis-full">{content}</div>}
  </>;
}
