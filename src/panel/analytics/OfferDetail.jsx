import { useId, useState } from 'react';
import { useAction } from 'convex/react';
import { Button } from '@/components/ui/button';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { ratio } from '../../../shared/profitability.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { errorText, formatUsd, formatNumber, formatRate } from '@/lib/format.js';

function Funnel({ row, detail, metrics }) {
  const [selected, setSelected] = useState(3);
  const gradient = useId();
  const steps = [
    ['Clics', row.clicks, false, 'Clics en el enlace informados por Meta.'],
    ['Landing', detail.landing, detail.missingLanding, 'Personas únicas que vieron la landing o el quiz.'],
    ['Checkout', detail.checkout, detail.missingCheckout, 'Personas únicas que llegaron al checkout.'],
    ['Compras', row.purchases, false, 'Pedidos principales con pago aprobado.'],
  ];
  const max = Math.max(1, ...steps.map(([, count]) => count ?? 0));
  const heights = steps.map(([, count]) => count == null ? null : 48 * count / max);
  const rates = [null, metrics.landingRate, metrics.checkoutRate, metrics.purchaseRate];
  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="text-base font-semibold">Embudo de conversión</h3>
      {metrics.conversion != null && <span className="rounded-md bg-chart-1/10 px-2 py-1 text-xs font-semibold text-chart-1">
        {formatRate(metrics.conversion)} de landing a compra
      </span>}
    </div>
    <div className="relative isolate grid grid-cols-4" role="group" aria-label="Etapas del embudo">
      <svg viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-x-0 top-16 -z-10 h-24 w-full">
        <defs><linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="400">
          <stop stopColor="var(--primary)" /><stop offset="1" stopColor="var(--destructive)" />
        </linearGradient></defs>
        {heights.map((h, i) => {
          if (h == null) return null;
          const next = heights[i + 1] ?? h;
          const x = i * 100 + 50;
          const end = heights[i + 1] == null ? x + 49 : x + 100;
          const start = heights[i - 1] == null ? x - 49 : x;
          return <path key={i} fill={'url(#' + gradient + ')'}
            d={`M${start} ${50-h} H${x} C${x+50} ${50-h} ${end-50} ${50-next} ${end} ${50-next} V${50+next} C${end-50} ${50+next} ${x+50} ${50+h} ${x} ${50+h} H${start} Z`} />;
        })}
      </svg>
      {steps.map(([label, count, partial], i) => <button key={label} type="button" aria-pressed={selected === i}
        onClick={() => setSelected(i)} className="min-w-0 rounded-md border border-transparent text-center hover:bg-foreground/5 aria-pressed:border-input aria-pressed:bg-foreground/5">
        <span className="flex h-16 flex-col justify-center text-[11px] font-medium @[26rem]:text-xs">{label}
          <strong className="mt-1 text-sm font-semibold [overflow-wrap:anywhere] @[26rem]:text-base">
            {count == null || (partial && !count) ? '—' : formatNumber(count)}{partial && count > 0 && '*'}
          </strong>
        </span>
        <span className="mt-24 block py-2 [overflow-wrap:anywhere] text-[11px] font-semibold @[26rem]:text-xs">{!i ? 'Inicio' : formatRate(rates[i])}</span>
      </button>)}
    </div>
    <p aria-live="polite" className="text-sm">{steps[selected][3]}</p>
    <p className="text-xs leading-5 text-muted-foreground">
      Cada porcentaje compara con el paso anterior. Los accesos directos pueden superar el 100 %. Contamos personas por IP en cada mercado.
      {!row.storeId && ' La oferta suma los recuentos de sus mercados.'}
      {(detail.missingLanding || detail.missingCheckout) && ' * Recuento parcial por visitas sin identificador.'}
    </p>
  </section>;
}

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
      <Funnel row={row} detail={detail} metrics={metrics} />
      <Breakdown detail={detail} />
    </div>
  </div>;
}

// The parent unmounts on refresh or offer change. Collapse retains its result
// and any in-flight request, without loading the hidden rows.
export function useOfferDetail(offerId, asOf, row) {
  const report = useAction(api.analytics.offerDetail);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState(null);
  async function load() {
    setState({ loading: true });
    try {
      const detail = await report({ offerId, asOf, ...(row.storeId ? { storeId: row.storeId } : {}) });
      setState({ detail });
    } catch (error) {
      setState({ error: errorText(error, 'No se pudo cargar el detalle.') });
    }
  }
  function toggle() {
    if (!state) load();
    setExpanded(!expanded);
  }
  const content = expanded && (state.loading ? <PageSkeleton label="Calculando el detalle histórico" />
    : state.error ? <div className="space-y-2"><ErrorAlert>{state.error}</ErrorAlert><Button variant="outline" onClick={load}>Reintentar detalle</Button></div>
      : <Detail row={row} detail={state.detail} />);
  return { expanded, toggle, content };
}
