import { useId, useState } from 'react';
import { Banknote, ListFilter, ShoppingBag, TrendingUp } from 'lucide-react';
import { Area, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { incomeSubtotal } from '../../../shared/profitability.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { formatClock, formatNumber, formatPeople, formatRate, formatUsd } from '@/lib/format.js';
import DeviceBreakdown from './DeviceBreakdown.jsx';
import ConversionSummary from './ConversionSummary.jsx';

const axis = { axisLine: false, tickLine: false, tick: { fill: 'var(--muted-foreground)', fontSize: 11 } };
// Unique people of each hour or day. The figure next to the label is the period's own count:
// someone who comes back on another day is one person, so the points do not add up to it.
const visits = { key: 'uniques', label: 'Personas', color: 'var(--chart-2)' };
const sales = { key: 'purchases', label: 'Compras pagadas', color: 'var(--order-paid)' };

const countDomain = [0, max => Math.max(1, max)];
const tooltipStyle = { background: 'var(--popover)', color: 'var(--popover-foreground)', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12 };
const activitySeries = [visits, sales];

function ActivityChart({ points, total, unit, syncId }) {
  const [solo, setSolo] = useState(null);
  const fillId = useId();
  const title = 'Personas y compras ' + unit.toLowerCase();
  return <section className="dashboard-card overflow-hidden" aria-label={title}>
    <div className="flex flex-wrap items-center justify-between gap-4 border-b px-4 py-4 sm:px-6">
      <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight sm:text-xl"><TrendingUp size={20} aria-hidden="true" />{title}</h2>
      <div className="flex max-w-full flex-wrap gap-2" role="group" aria-label="Series del gráfico">
        {activitySeries.map(s => {
          const visible = !solo || solo === s.key;
          const other = s.key === visits.key ? sales.key : visits.key;
          const onlyVisible = solo === s.key;
          return <Button key={s.key} variant="outline" aria-pressed={visible} aria-label={s.label} disabled={onlyVisible}
            title={onlyVisible ? 'Serie visible' : (visible ? 'Ocultar ' : 'Mostrar ') + s.label.toLowerCase()}
            onClick={() => setSolo(visible ? other : null)}
            className="h-auto min-h-11 gap-2 rounded-xl px-3 py-2 shadow-none aria-pressed:bg-muted/50 aria-pressed:border-foreground/25 disabled:opacity-100">
            <span aria-hidden="true" className={s.key === visits.key ? 'h-0.5 w-3' : 'h-3 w-2 rounded-t-sm'} style={{ backgroundColor: visible ? s.color : 'var(--muted-foreground)' }} />
            <span className={visible ? 'text-xs' : 'text-xs text-muted-foreground line-through'}>{s.label}</span>
            <strong className="text-base tabular-nums">{formatNumber(total[s.key])}</strong>
          </Button>;
        })}
      </div>
    </div>
    <div className="h-60 px-1 py-3 sm:h-80 sm:px-4">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart syncId={syncId} data={points} margin={{ top: 12, right: 18, left: 0, bottom: 2 }} accessibilityLayer>
          <defs><linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={visits.color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={visits.color} stopOpacity={0.02} />
          </linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
          <XAxis {...axis} dataKey="label" minTickGap={26} tickMargin={8} />
          <YAxis {...axis} allowDecimals={false} domain={countDomain} width="auto" tickMargin={6} />
          <Tooltip labelFormatter={(label, payload) => payload?.[0]?.payload.interval ?? label} formatter={(n, name) => [formatNumber(n), name]}
            cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 4' }} contentStyle={tooltipStyle} />
          {solo !== sales.key && <Area type="monotoneX" dataKey={visits.key} name={visits.label} color={visits.color} stroke={visits.color} fill={`url(#${fillId})`} fillOpacity={1} strokeWidth={2.5}
            dot={points.length <= 12 ? { r: 3, fill: 'var(--card)' } : false} activeDot={{ r: 5 }} isAnimationActive={false} />}
          {solo !== visits.key && <Bar dataKey={sales.key} name={sales.label} fill={sales.color} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  </section>;
}

function Trend({ title, icon: Icon, value, series, points, format = formatNumber, unit, syncId }) {
  return <section className="dashboard-card min-w-0 overflow-hidden" aria-label={title}>
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6">
      <div><h2 className="flex items-center gap-2 text-sm font-semibold"><Icon size={16} aria-hidden="true" />{title}</h2>
        <p className="mt-2 break-words text-3xl font-semibold tracking-tight tabular-nums">{format(value)}</p>
      </div>
      <small className="text-xs text-muted-foreground">{unit}</small>
    </div>
    <div className="px-2 pb-3 pt-4 sm:px-3">
      <ResponsiveContainer width="100%" height={150} minWidth={0}>
        <ComposedChart syncId={syncId} data={points} margin={{ top: 10, right: 16, left: 0, bottom: 4 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
          <XAxis {...axis} dataKey="label" minTickGap={26} tickMargin={8} />
          <YAxis {...axis} allowDecimals={false} domain={countDomain} width="auto" tickFormatter={format} />
          <Tooltip filterNull={false} labelFormatter={(label, payload) => payload?.[0]?.payload.interval ?? label}
            formatter={(n, name, item) => [n == null ? 'Falta valor en USD' : format(n), name + (series.key === 'amount' && item.payload.partialIncome ? ' · Parcial' : '')]}
            contentStyle={tooltipStyle} />
          {series.key === sales.key
            ? <Bar dataKey={series.key} name={series.label} fill={series.color} radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            : <Area type="monotoneX" dataKey={series.key} name={series.label} color={series.color} stroke={series.color} fill={series.color} fillOpacity={0.12} strokeWidth={2}
                dot={points.length <= 12 ? { r: 2 } : false} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  </section>;
}

function Funnel({ total }) {
  const { conversion, checkoutRate, purchaseRate } = funnelMetrics(total);
  const stages = [
    { label: 'Vieron la landing', value: total.landingUniques, partial: total.missingLanding, color: 'var(--chart-2)' },
    { label: 'Llegaron al checkout', value: total.checkoutUniques, partial: total.missingCheckout, rate: checkoutRate, color: 'var(--chart-4)' },
    { label: 'Compras pagas', value: total.checkoutPurchases, rate: purchaseRate, color: 'var(--order-paid)' },
  ];
  const max = Math.max(1, ...stages.map(stage => stage.value));
  return <section className="dashboard-card p-5 sm:p-6" aria-labelledby="funnel-heading">
    <h2 id="funnel-heading" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><ListFilter size={19} aria-hidden="true" />Embudo de compra</h2>
    <ol className="my-5 grid gap-4">{stages.map(stage => <li key={stage.label} className="grid items-center gap-x-4 gap-y-1.5 sm:grid-cols-[10rem_1fr_5rem]">
      <span className="text-sm font-medium">{stage.label}</span>
      <span className="order-last col-span-2 h-3 overflow-hidden rounded-full bg-muted sm:order-none sm:col-span-1" aria-hidden="true"><span className="block h-full rounded-full" style={{ background: stage.color, width: stage.value / max * 100 + '%' }} /></span>
      <strong className="text-right text-lg tabular-nums">{formatPeople(stage.value, stage.partial)}</strong>
      {stage.rate != null && <small className="order-last col-span-2 text-xs text-muted-foreground sm:col-span-2 sm:col-start-2">{formatRate(stage.rate)} de la etapa anterior</small>}
    </li>)}</ol>
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-xl bg-muted/50 px-4 py-3">
      <span className="text-sm font-medium">Conversión a compra</span>
      <strong className="text-2xl tabular-nums">{formatRate(conversion)}</strong>
      <small className="w-full text-xs text-muted-foreground">Compras pagas ({formatNumber(total.checkoutPurchases)}) ÷ personas que vieron la landing ({formatPeople(total.landingUniques, total.missingLanding)})</small>
    </div>
    <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">La landing incluye el quiz. Las dos primeras etapas cuentan personas únicas del período, incluidos los accesos directos al checkout. La última cuenta pedidos principales pagados.</p>
  </section>;
}

export default function PeriodAnalytics({ data }) {
  const syncId = useId();
  const { total } = data;
  const hourly = Boolean(data.hours);
  const unit = hourly ? 'Por hora' : 'Por día';
  const points = (data.hours ?? data.days).map(row => {
    if (hourly) return { ...row, label: formatClock(row.end), interval: formatClock(row.start) + ' – ' + formatClock(row.end) };
    return { ...row, label: row.day.slice(8) + '/' + row.day.slice(5, 7), interval: row.day };
  });
  return <>
    <ActivityChart points={points} total={total} unit={unit} syncId={syncId} />
    <div className="grid gap-4 lg:grid-cols-2">
      <Trend title="Ventas pagas" icon={ShoppingBag} value={total.purchases} series={sales} points={points} unit={unit} syncId={syncId} />
      <Trend title={'Ingresos netos · USD' + (total.partialIncome ? ' · Parcial' : '')} icon={Banknote} value={incomeSubtotal(total)}
        series={{ key: 'amount', label: 'Ingresos netos', color: 'var(--chart-4)' }} format={formatUsd}
        points={points.map(row => ({ ...row, amount: incomeSubtotal(row) }))} unit={unit} syncId={syncId} />
    </div>
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Funnel total={total} />
      {data.devices && <DeviceBreakdown devices={data.devices} total={total} />}
    </div>
    <ConversionSummary total={total} sources={data.sources} />
  </>;
}
