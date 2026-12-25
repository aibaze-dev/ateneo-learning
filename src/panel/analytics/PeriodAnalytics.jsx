import { useId, useMemo, useState } from 'react';
import { Banknote, Megaphone, ShoppingBag, TrendingUp } from 'lucide-react';
import { Area, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { incomeSubtotal } from '../../../shared/profitability.js';
import { formatClock, formatNumber, formatPeople, formatUsd } from '@/lib/format.js';
import CampaignAnalytics from './CampaignAnalytics.jsx';
import { campaignAliases } from '../../../shared/attribution.js';

const axis = { axisLine: false, tickLine: false, tick: { fill: 'var(--muted-foreground)', fontSize: 11 } };
// Unique people of each hour or day. The figure next to the label is the period's own count:
// someone who comes back on another day is one person, so the points do not add up to it.
const visits = { key: 'uniques', label: 'Personas', color: 'var(--chart-2)' };
const sales = { key: 'purchases', label: 'Pagos', color: 'var(--order-paid)' };

const countDomain = [0, max => Math.max(1, max)];
const NO_CAMPAIGNS = [];
const tooltipStyle = { background: 'var(--popover)', color: 'var(--popover-foreground)', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12 };
const activitySeries = [visits, sales];

function ActivityChart({ points, total, unit, syncId }) {
  const [solo, setSolo] = useState(null);
  const fillId = useId();
  const title = 'Personas y pagos ' + unit.toLowerCase();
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
            <strong className="text-base tabular-nums">{s === visits ? formatPeople(total.uniques, total.unknownIpViews) : formatNumber(total.purchases)}</strong>
          </Button>;
        })}
      </div>
    </div>
    <div className="h-60 px-1 py-3 sm:h-72 sm:px-4">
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
    <p className="px-4 pb-4 text-xs text-muted-foreground sm:px-6">Los pagos incluyen las postcompras.</p>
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

// `aside` sits next to the chart: the market's latest orders.
export default function PeriodAnalytics({ data, intervals, aside }) {
  const syncId = useId();
  const { total } = data;
  const campaigns = data.ads?.campaigns ?? NO_CAMPAIGNS;
  const aliases = useMemo(() => campaignAliases(campaigns), [campaigns]);
  const hourly = Boolean(data.hours);
  const unit = hourly ? 'Por hora' : 'Por día';
  const points = intervals.map(row => {
    if (hourly) return { ...row, label: formatClock(row.end), interval: formatClock(row.start) + ' – ' + formatClock(row.end) };
    return { ...row, label: row.day.slice(8) + '/' + row.day.slice(5, 7), interval: row.day };
  });
  return <>
    <div className="grid gap-4 @[58rem]:grid-cols-[minmax(0,1.5fr)_minmax(22rem,1fr)]">
      <ActivityChart points={points} total={total} unit={unit} syncId={syncId} />
      {aside}
    </div>
    <CampaignAnalytics sources={data.sources} total={total} aliases={aliases} />
    <details className="dashboard-card px-5 py-2">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Ver evolución de pagos, ingresos netos{campaigns.length > 0 && ' y gasto publicitario'}</summary>
      <div className={'grid gap-4 py-3 @[44rem]:grid-cols-2' + (campaigns.length ? ' @[70rem]:grid-cols-3' : '')}>
        <Trend title="Pagos" icon={ShoppingBag} value={total.purchases} series={sales} points={points} unit={unit} syncId={syncId} />
        <Trend title={'Ingresos netos · USD' + (total.partialIncome ? ' · Parcial' : '')} icon={Banknote} value={incomeSubtotal(total)}
          series={{ key: 'amount', label: 'Ingresos netos', color: 'var(--chart-4)' }} format={formatUsd}
          points={points.map(row => ({ ...row, amount: incomeSubtotal(row) }))} unit={unit} syncId={syncId} />
        {campaigns.length > 0 && <Trend title="Gasto publicitario · USD" icon={Megaphone} value={total.adSpend}
          series={{ key: 'adSpend', label: 'Gasto publicitario', color: 'var(--chart-1)' }} format={formatUsd} points={points} unit={unit} syncId={syncId} />}
      </div>
    </details>
  </>;
}
