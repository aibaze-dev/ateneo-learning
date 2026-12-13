import { useState } from 'react';
import { Eye, ShoppingBag, TrendingUp } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import business from '@/config/businessData.json';
import { MAX_COMPARED_STORES, compareStores, defaultComparedStores, storeDailyPoints, toggleComparedStore } from '@/lib/store-comparison.js';

const number = new Intl.NumberFormat(business.locale);
const compact = value => new Intl.NumberFormat(business.locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
const shortDate = day => `${day.slice(8)}/${day.slice(5, 7)}`;
// Panel copy is in Spanish, like the daily charts of each store.
const fullDate = new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const axis = { axisLine: false, tickLine: false, tick: { fill: 'var(--muted-foreground)', fontSize: 11 }, tickMargin: 8 };
const color = slot => `var(--store-series-${slot + 1})`;
const OTHERS = { id: 'others', name: 'Otras tiendas', color: 'var(--muted-foreground)', dash: '4 4' };

// Values of the hovered day, largest first, so the leader of that day is on top.
function DayTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const items = [...payload].sort((a, b) => b.value - a.value);
  return <div className="min-w-48 max-w-72 rounded-xl border bg-popover px-4 py-3 text-popover-foreground shadow-lg">
    <p className="mb-2 text-xs font-medium text-muted-foreground first-letter:uppercase">{fullDate.format(new Date(`${label}T12:00:00Z`))}</p>
    <ul className="space-y-1.5">{items.map(item => <li key={item.dataKey} className="flex items-center justify-between gap-4 text-xs">
      <span className="flex min-w-0 items-center gap-2"><i aria-hidden="true" className="w-3 shrink-0 border-t-2" style={{ borderColor: item.color, borderStyle: item.strokeDasharray ? 'dashed' : 'solid' }} /><span className="truncate">{item.name}</span></span>
      <strong className="font-semibold tabular-nums">{number.format(item.value)}</strong>
    </li>)}</ul>
  </div>;
}

function DailyChart({ title, icon: Icon, points, series }) {
  const dots = points.length <= 14;
  return <section className="min-w-0 space-y-3" aria-label={title}>
    <h3 className="flex items-center gap-2 text-sm font-semibold"><Icon size={16} aria-hidden="true" />{title}</h3>
    <ResponsiveContainer width="100%" height={240} minWidth={0}>
      <LineChart data={points} margin={{ top: 8, right: 12, bottom: 4, left: 0 }} accessibilityLayer>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
        <XAxis {...axis} dataKey="day" tickFormatter={shortDate} minTickGap={24} padding={{ left: 6, right: 6 }} />
        <YAxis {...axis} width={36} allowDecimals={false} tickFormatter={compact} domain={[0, max => Math.max(1, max)]} />
        <Tooltip content={<DayTooltip />} cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 4' }} />
        {series.map(s => <Line type="monotoneX" key={s.id} dataKey={s.id} name={s.name} color={s.color} stroke={s.color} strokeWidth={2} strokeDasharray={s.dash}
          dot={dots ? { r: 3, strokeWidth: 0, fill: s.color } : false} activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={false} />)}
      </LineChart>
    </ResponsiveContainer>
  </section>;
}

export default function StoreTrends({ stores, data }) {
  const ranked = compareStores(stores, data.stores);
  const active = ranked.filter(row => row.views || row.purchases);
  const [slots, setSlots] = useState(() => new Map(defaultComparedStores(ranked).map((id, slot) => [id, slot])));
  // An older backend sends no daily rows per store; the table above still compares totals.
  if (active.length < 2 || data.stores.some(row => !row.daily)) return null;

  const compared = active.filter(row => slots.has(row.store._id));
  const ids = compared.map(row => row.store._id);
  const rest = active.length - compared.length;
  const series = [
    ...compared.map(row => ({ id: row.store._id, name: row.store.label ?? row.store.name, color: color(slots.get(row.store._id)) })),
    ...(rest > 0 ? [OTHERS] : []),
  ];
  const full = slots.size >= MAX_COMPARED_STORES;

  return <section className="dashboard-card space-y-5 p-5 sm:p-6" aria-labelledby="store-trends-heading">
    <div className="space-y-1">
      <h2 id="store-trends-heading" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><TrendingUp size={19} aria-hidden="true" />Tiendas día a día</h2>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Elegí hasta {MAX_COMPARED_STORES} tiendas para seguir cuántas personas llegaron y sus compras pagas por día.{rest > 0 && ' El resto se suma en «Otras tiendas».'}{full && ' Para sumar otra, quitá una de las elegidas.'}</p>
    </div>
    <div role="group" aria-label="Tiendas en los gráficos" className="flex flex-wrap gap-2">
      {active.map(({ store }) => {
        const slot = slots.get(store._id);
        const on = slot !== undefined;
        return <button key={store._id} type="button" aria-pressed={on} disabled={!on && full}
          title={!on && full ? `Podés comparar hasta ${MAX_COMPARED_STORES} tiendas. Quitá una para sumar esta.` : undefined}
          onClick={() => setSlots(current => toggleComparedStore(current, store._id))}
          className={`flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 ${on ? 'border-foreground/30 bg-card font-medium' : 'border-dashed text-muted-foreground hover:bg-muted/50'}`}>
          {on ? <span aria-hidden="true" className="size-4 shrink-0 rounded-full" style={{ background: color(slot) }} />
            : <span aria-hidden="true" className="size-4 shrink-0 rounded-full border-2 border-dashed border-muted-foreground/60" />}
          <span className="truncate">{store.name}</span>
        </button>;
      })}
      {rest > 0 && <span className="flex min-h-11 items-center gap-2 px-2 text-xs text-muted-foreground"><i aria-hidden="true" className="w-4 border-t-2 border-dashed" style={{ borderColor: OTHERS.color }} />Otras tiendas ({rest})</span>}
    </div>
    <div className="grid gap-6 lg:grid-cols-2">
      <DailyChart title="Personas por día" icon={Eye} series={series} points={storeDailyPoints(data.days, data.stores, ids, 'people')} />
      <DailyChart title="Compras pagas por día" icon={ShoppingBag} series={series} points={storeDailyPoints(data.days, data.stores, ids, 'purchases')} />
    </div>
    <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">Las personas son únicas por tienda y por día, entre landing, quiz y checkout. Las compras se cuentan por fecha de pago e incluyen las ofertas post-compra. Tocá un día o pasá el mouse para ver el valor de cada tienda; los totales del período están en «Comparar tiendas».</p>
  </section>;
}
