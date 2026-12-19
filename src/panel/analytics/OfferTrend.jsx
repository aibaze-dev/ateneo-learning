import { useId, useState } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartNoAxesCombined, Receipt } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { formatCompact, formatDate, formatDay, formatUsd, formatNumber } from '@/lib/format.js';
import { offerSeries } from '@/lib/offer-series.js';
import business from '@/config/businessData.json';
import { dateKey } from '../../../shared/analytics.js';
import { MarketLabel } from '../PanelContext.jsx';

const axis = { tickLine: false, axisLine: false, tick: { fill: 'var(--muted-foreground)', fontSize: 12 } };
const label = date => date.length === 7 ? date.slice(5) + '/' + date.slice(0, 4) : date.slice(8) + '/' + date.slice(5, 7);

function Point({ active, payload }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return <div className="rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-sm">
    <p className="text-xs">{point.date.length === 7 ? label(point.date) : formatDay(point.date)}</p>
    <p className="mt-1 font-semibold">{point.income == null ? 'Falta valor en USD' : formatUsd(point.income)}{point.partial && ' · Parcial'}</p>
    <p>Ventas principales · {formatNumber(point.purchases)}</p>
  </div>;
}

export function OfferTrend({ daily = [], asOf }) {
  const id = useId();
  const [sales, setSales] = useState(false);
  const [range, setRange] = useState('all');
  const { monthly, points } = offerSeries(daily, dateKey(asOf, business.timeZone), range === '30');
  const partial = points.some(point => point.partial);
  return <section className="dashboard-card min-w-0 space-y-3 p-4 sm:p-5" aria-label="Evolución de la oferta">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><ChartNoAxesCombined size={19} aria-hidden="true" />Evolución</h2>
      <div className="w-full @[28rem]:w-auto">
        <NativeSelect aria-label="Período del gráfico" className="bg-card" value={range} onChange={e => setRange(e.target.value)}>
          <option value="all">Desde la primera venta</option>
          <option value="30">Últimos 30 días</option>
        </NativeSelect>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-x-2" role="group" aria-label="Métrica del gráfico">
      {['Ingresos netos', 'Ventas principales'].map((name, i) => <Button key={name} variant={sales === Boolean(i) ? 'secondary' : 'ghost'}
        aria-pressed={sales === Boolean(i)} className="gap-2 px-2 text-xs sm:text-sm" onClick={() => setSales(Boolean(i))}>
        <span className={i ? 'size-2 rounded-sm bg-chart-2' : 'size-2 rounded-full bg-chart-1'} aria-hidden="true" />{name}
      </Button>)}
    </div>
    <div className="h-44 min-w-0">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} accessibilityLayer>
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
          </linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
          <XAxis {...axis} dataKey="date" tickFormatter={label} minTickGap={20} tickMargin={9} />
          <YAxis {...axis} allowDecimals={false} width="auto" domain={[0, max => Math.max(1, max)]}
            tickFormatter={n => formatCompact(sales ? n : n / 100)} />
          <Tooltip filterNull={false} content={<Point />} cursor={{ stroke: 'var(--input)', fill: 'var(--muted)' }} />
          {sales ? <Bar dataKey="purchases" name="Ventas principales" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
            : <Area dataKey="income" name="Ingresos netos" stroke="var(--chart-1)" fill={'url(#' + id + ')'} type="monotoneX"
              strokeWidth={2.5} dot={points.length <= 14 || partial ? { r: 3 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    <p className="text-xs leading-5 text-muted-foreground" aria-live="polite">
      {sales ? 'Compras principales' : 'Ingresos en USD con postcompras'} por {monthly ? 'mes' : 'día'}.
      {!sales && partial && ' Hay importes parciales. Faltan valores originales en USD.'}
    </p>
  </section>;
}

export function LatestSales({ recent }) {
  return (
    <section className="dashboard-card order-last flex min-w-0 flex-col @[52rem]:order-none p-4 sm:p-5" aria-label="Últimas ventas">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Receipt size={18} aria-hidden="true" />Últimas ventas</h2>
      <ul className="mt-2 max-h-52 divide-y overflow-y-auto pr-1 text-sm @[52rem]:max-h-72" aria-label="Pagos netos más recientes" tabIndex={0}>
        {recent.map((sale, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div><MarketLabel store={sale} />
            <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(sale.paidAt)}</p></div>
          <div className="text-right font-semibold tabular-nums">{sale.usd == null ? 'Falta valor en USD' : formatUsd(sale.usd)}
            {sale.postPurchase && <p className="text-xs font-medium text-muted-foreground">Postcompra</p>}
          </div>
        </li>)}
      </ul>
    </section>
  );
}
