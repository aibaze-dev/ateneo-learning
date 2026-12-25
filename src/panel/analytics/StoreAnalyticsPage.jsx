import { useEffect, useMemo, useRef, useState } from 'react';
import { Line, LineChart } from 'recharts';
import { useAction, useConvexAuth, useQuery } from 'convex/react';
import { BadgeCheck, CalendarDays, Clock3, Megaphone, PanelsTopLeft, RefreshCw, ShoppingBag, Store, Users } from 'lucide-react';
import { Tabs } from 'radix-ui';
import OfferBalance from './OfferBalance.jsx';
import LiveAnalytics from './LiveAnalytics.jsx';
import PeriodAnalytics from './PeriodAnalytics.jsx';
import PeriodProfit from './PeriodProfit.jsx';
import MarketCampaigns from './MarketCampaigns.jsx';
import AnalyticsCharts from './AnalyticsCharts.jsx';
import DeviceBreakdown from './DeviceBreakdown.jsx';
import RecentActivity from '../sales/RecentActivity.jsx';
import MetaAdsSection, { MarketAdSummary, useMetaAds } from './MetaAdsSection.jsx';
import { chartCounts } from '@/lib/funnel-metrics.js';
import { api } from '@/lib/api.js';
import { errorText, formatDate, formatDay, formatNumber, formatPeople } from '@/lib/format.js';
import business from '@/config/businessData.json';
import { dateKey, shiftDate, validRange } from '../../../shared/analytics.js';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { MarketLabel, usePanelContext } from '../PanelContext.jsx';

function presetRange(days) {
  const to = dateKey(Date.now(), business.timeZone);
  return { from: shiftDate(to, 1 - days), to };
}

const rollingHours = { '3h': 3, '12h': 12 };

// One line under the buttons so each period says exactly which dates it covers.
function periodNote(preset, custom, valid) {
  if (rollingHours[preset]) return 'Personas y pagos por hora. Se actualiza cada minuto.';
  if (preset === '1') return `${formatDay(presetRange(1).to)}, desde las 00:00. Se actualiza cada minuto.`;
  if (preset === 'all') return 'Desde el día en que se creó el mercado hasta hoy.';
  if (preset === 'custom') return valid ? `Del ${formatDay(custom.from)} al ${formatDay(custom.to)}, ambos incluidos.` : '';
  const { from, to } = presetRange(Number(preset));
  return `Del ${formatDay(from)} al ${formatDay(to)}, hoy incluido.`;
}

// `activity`: the market's latest orders. They do not depend on the period, so they show even
// when the period has nothing to chart. `adTools`: the ad accounts and the on-demand import of
// the spend, for the profitability of the period.
export function AnalyticsResults({ data, activity, adTools }) {
  const { total } = data;
  const hasActivity = total.views > 0 || total.purchases > 0;
  const intervals = useMemo(() => (data.hours ?? data.days).map(chartCounts), [data.hours, data.days]);
  const cards = [
    { label: 'Personas únicas', key: 'uniques', partial: 'unknownIpViews', icon: Users, color: 'var(--primary)' },
    { label: 'Landing y quiz', key: 'landingUniques', partial: 'missingLanding', icon: PanelsTopLeft, color: 'var(--chart-2)' },
    { label: 'Checkout', key: 'checkoutUniques', partial: 'missingCheckout', icon: ShoppingBag, color: 'var(--chart-4)' },
    { label: 'Ventas principales', key: 'checkoutPurchases', icon: BadgeCheck, color: 'var(--order-paid)' },
  ];
  return <div className="analytics-results space-y-5">
    {data.ads && <PeriodProfit ads={data.ads} hourly={Boolean(data.hours)} accounts={adTools?.accounts} sync={adTools?.sync} />}
    <section aria-label="Visitas del período">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-xl font-semibold tracking-tight">Visitas del período</h2>
        {hasActivity && <Button variant="link" asChild className="px-0 text-xs text-foreground underline underline-offset-4 @[48rem]:order-last"><a href="#market-funnel">Ir a embudo y anuncios</a></Button>}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground @[48rem]:mr-auto"><Clock3 size={13} aria-hidden="true" />Actualizado {formatDate(data.asOf)} · {business.timeZone}</p>
      </header>
      <dl className="grid grid-cols-2 gap-2 @[44rem]:grid-cols-4 sm:gap-3">
        {cards.map(({ label, key, partial, icon: Icon, color }) => <div key={key} className="dashboard-card flex flex-wrap items-center justify-between gap-2 p-3 @[52rem]:p-4">
          <dt className="flex w-full items-center gap-2 text-xs font-medium @[52rem]:text-sm">
            <span className="hidden size-8 shrink-0 place-items-center rounded-lg @[25rem]:grid" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 12%, var(--card))` }}><Icon size={16} aria-hidden="true" /></span>{label}
          </dt>
          <dd className="text-2xl font-semibold tracking-tight tabular-nums @[52rem]:text-3xl">{partial ? formatPeople(total[key], total[partial]) : formatNumber(total[key])}</dd>
          <dd className="hidden @[25rem]:block" aria-label={`${label}, evolución por ${data.hours ? 'hora' : 'día'}`}>
            <LineChart width={64} height={30} data={intervals} margin={{ top: 4, right: 3, left: 3, bottom: 4 }} accessibilityLayer={false}>
              <Line type="monotoneX" dataKey={key} stroke={color} color={color} strokeWidth={2} dot={intervals.length === 1} isAnimationActive={false} />
            </LineChart>
          </dd>
        </div>)}
      </dl>
    </section>
    {total.unknownIpViews > 0 && total.uniques > 0 && <p className="rounded-xl border bg-card p-4 text-sm leading-6">Hay actividad que no pudimos incluir en la estimación de personas.</p>}
    {total.views === 0 ? <EmptyState title="No hay visitas registradas en este período">
      <p>El historial de visitas empieza cuando se activa esta medición. Las compras se muestran aunque no haya visitas registradas.</p>
    </EmptyState> : total.uniques === 0 ? <EmptyState title="Todavía no podemos estimar cuántas personas llegaron">
      <p>Hay actividad registrada, pero falta información para distinguir a los visitantes.</p>
    </EmptyState> : null}
    {hasActivity ? <PeriodAnalytics data={data} intervals={intervals} aside={activity} /> : activity}
    {data.days && hasActivity && <>
      <details className="dashboard-card p-5"><summary className="cursor-pointer text-sm font-medium">Ver evolución diaria de la audiencia</summary><div className="mt-4"><AnalyticsCharts days={intervals} total={total} /></div></details>
      <section className="dashboard-card p-5 sm:p-6" aria-label="Detalle diario de personas y compras">
        <details><summary className="cursor-pointer text-sm font-medium">Ver personas y compras por día</summary>
          <div className="mt-4 max-h-96 overflow-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Fecha</TableHead><TableHead>En el mercado</TableHead><TableHead>En la landing</TableHead>
                <TableHead>En el checkout</TableHead><TableHead>Compras pagadas</TableHead>
              </TableRow></TableHeader>
              <TableBody>{data.days.map(day => <TableRow key={day.day}>
                <TableCell className="whitespace-nowrap">{day.day}</TableCell>
                <TableCell>{formatPeople(day.uniques, day.unknownIpViews)}</TableCell>
                <TableCell>{formatPeople(day.landingUniques, day.missingLanding)}</TableCell>
                <TableCell>{formatPeople(day.checkoutUniques, day.missingCheckout)}</TableCell>
                <TableCell className="font-semibold text-[var(--order-paid)]">{day.purchases === undefined ? '—' : formatNumber(day.purchases)}</TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </div>
        </details>
      </section>
    </>}
    {hasActivity && data.devices && <DeviceBreakdown data={data} />}
    <div className="space-y-2 text-xs leading-6 text-muted-foreground">
      <details><summary className="w-fit cursor-pointer">Cómo estimamos las personas</summary>
        <p className="mt-2 max-w-3xl">Usamos la IP para reconocer visitantes sin contar sus recargas. Es una aproximación: varias personas pueden compartir una IP y una persona puede cambiar de conexión. El total del período cuenta cada identificador una sola vez, aunque aparezca en varios días o páginas.</p>
      </details>
      <p>Los pagos incluyen postcompras. Las ventas principales las excluyen. Los ingresos descuentan devoluciones y usan el valor original en USD de cada pago confirmado.</p>
    </div>
  </div>;
}

const periods = [
  ['3h', 'Últimas 3 horas', '3 horas'], ['12h', 'Últimas 12 horas', '12 horas'], ['1', 'Hoy'],
  ['7', 'Últimos 7 días', '7 días'], ['30', 'Últimos 30 días', '30 días'], ['all', 'Todo el historial', 'Historial'], ['custom', 'Personalizado'],
];

function useReport({ storeId, preset, from, to, enabled = true, refresh }) {
  const lifetime = preset === 'all';
  const daily = useAction(api.analytics.report);
  const rolling = useAction(api.analytics.rollingActivity);
  const [result, setResult] = useState({ data: null, error: '' });
  const [retry, setRetry] = useState(0);
  const hours = rollingHours[preset];
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let pending = false;
    async function load() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const range = preset === 'custom' ? { from, to } : hours || lifetime ? null : presetRange(Number(preset));
        const singleDay = range && range.from === range.to;
        let data;
        if (hours || singleDay) data = await rolling({ storeId, ...(singleDay ? { day: range.from } : { hours }) });
        else data = await daily({ storeId, ...range });
        if (active) setResult({ data, error: '' });
      } catch (error) {
        if (active) setResult({ data: null, error: errorText(error, 'No se pudieron cargar las analíticas del período.') });
      } finally {
        pending = false;
      }
    }
    load();
    const timer = hours || preset === '1' ? window.setInterval(load, 60_000) : undefined;
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [daily, rolling, storeId, hours, lifetime, preset, from, to, retry, enabled, refresh]);
  return { ...result, retry: () => setRetry(value => value + 1) };
}

function PeriodReport({ store, preset, from, to, history, activity, adTools }) {
  const lifetime = preset === 'all';
  const period = useReport({ storeId: store?._id, preset, from, to, enabled: !lifetime });
  const { data, error, retry } = lifetime ? history : period;
  return <>
    {error ? <div className="space-y-3"><ErrorAlert>{error}</ErrorAlert><Button variant="outline" onClick={retry}>Volver a intentar</Button></div>
      : data ? <AnalyticsResults data={data} activity={activity} adTools={adTools} /> : <PageSkeleton label="Calculando las métricas del período" />}
  </>;
}

export default function StoreAnalyticsPage({ globalView = false, offers }) {
  const { store } = usePanelContext();
  const offerTab = useRef(null);
  const [tab, setTab] = useState('offer');
  const [offerId, setOfferId] = useState('');
  function openOffer(id) {
    setOfferId(id);
    setTab('offer');
    offerTab.current.focus({ preventScroll: true });
    offerTab.current.scrollIntoView({ block: 'start' });
  }
  if (!globalView) return <AnalyticsPage key={store?._id} store={store} />;
  return <Tabs.Root value={tab} onValueChange={setTab} className="analytics-page space-y-5">
    <header className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Store size={16} aria-hidden="true" />Recursos globales</p>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Analíticas generales</h1>
    </header>
    <Tabs.List aria-label="Vista de analíticas" className="flex gap-5 border-b">
      {['Por oferta', 'Todo Ateneo'].map((label, i) => <Tabs.Trigger key={label} ref={i ? undefined : offerTab} value={i ? 'all' : 'offer'}
        className="min-h-11 scroll-mt-24 cursor-pointer border-b-2 border-transparent px-1 text-sm font-medium text-muted-foreground data-[state=active]:border-primary data-[state=active]:text-foreground">{label}</Tabs.Trigger>)}
    </Tabs.List>
    <Tabs.Content value="offer"><OfferBalance offers={offers} offerId={offerId} onSelect={setOfferId} /></Tabs.Content>
    <Tabs.Content value="all"><OfferBalance offers={offers} offerId={null} onSelect={openOffer} /></Tabs.Content>
  </Tabs.Root>;
}

function AnalyticsPage({ store }) {
  const { isAuthenticated } = useConvexAuth();
  const [preset, setPreset] = useState('3h');
  const [custom, setCustom] = useState(() => presetRange(7));
  const [refresh, setRefresh] = useState(0);
  const showAds = isAuthenticated && Boolean(store);
  const history = useReport({ storeId: store?._id, preset: 'all', enabled: showAds, refresh });
  const ads = useMetaAds(store, history, showAds);
  const orders = useQuery(api.orders.list, showAds ? { storeId: store._id } : 'skip');
  const adStatus = useQuery(api.adSpend.status, showAds ? { storeId: store._id } : 'skip');
  const importSpend = useAction(api.adSpend.refresh);
  const [syncing, setSyncing] = useState({ busy: false, error: '' });
  // Asks Meta for the latest spend, then reads every report of the page again.
  async function syncSpend() {
    setSyncing({ busy: true, error: '' });
    try {
      const { errors } = await importSpend({});
      setSyncing({ busy: false, error: errors.length ? 'Meta no respondió para todas las cuentas: ' + errors.join(' · ') : '' });
      setRefresh(value => value + 1);
    } catch (error) {
      setSyncing({ busy: false, error: errorText(error, 'No se pudo sincronizar el gasto de Meta.') });
    }
  }
  const adTools = { accounts: adStatus?.accounts, sync: adStatus?.configured ? { run: syncSpend, ...syncing } : undefined };
  const historical = preset === 'custom';
  const valid = !historical || validRange(custom.from, custom.to);
  const from = historical ? custom.from : undefined;
  const to = historical ? custom.to : undefined;
  const note = periodNote(preset, custom, valid);
  if (!store) return <EmptyState title="Seleccioná un mercado para ver sus analíticas" />;
  return <div className="analytics-page @container space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b pb-4">
      <div className="min-w-0 space-y-1.5">
        <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Store className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{store.name}</span><span className="shrink-0">· <MarketLabel store={store} /></span></p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Analíticas</h1>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><a href="#meta-ads"><Megaphone aria-hidden="true" />Meta Ads</a></Button>
        <Button variant="outline" disabled={!valid} onClick={() => setRefresh(value => value + 1)}><RefreshCw aria-hidden="true" />Actualizar</Button>
      </div>
    </header>
    {showAds && <MarketAdSummary ads={ads} history={history} store={store} />}
    {showAds && <MarketCampaigns store={store} status={adStatus} onChange={() => setRefresh(value => value + 1)} />}
    {isAuthenticated && <LiveAnalytics storeId={store._id} />}
    <section aria-label="Seleccionar período" className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex items-center gap-2 text-sm font-semibold"><CalendarDays size={16} aria-hidden="true" />Período</span>
        <div className="min-w-0 flex-1 sm:hidden"><NativeSelect aria-label="Período del informe" value={preset} onChange={e => setPreset(e.target.value)}>
          {periods.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </NativeSelect></div>
        <div role="group" aria-label="Período del informe" className="hidden max-w-full flex-wrap gap-0.5 rounded-xl border bg-muted/50 p-1 sm:flex">{periods.map(([key, label, short]) =>
          <Button key={key} variant="ghost" aria-label={label} aria-pressed={preset === key} className="h-11 rounded-lg px-3 text-xs aria-pressed:bg-foreground aria-pressed:text-background" onClick={() => setPreset(key)}>{short ?? label}</Button>
        )}</div>
      </div>
      {note && <p className="text-xs leading-5 text-muted-foreground">{note}</p>}
      {historical && <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        <Field label="Desde">{props => <Input {...props} type="date" required value={custom.from} onChange={e => setCustom({ ...custom, from: e.target.value })} />}</Field>
        <Field label="Hasta">{props => <Input {...props} type="date" required value={custom.to} onChange={e => setCustom({ ...custom, to: e.target.value })} />}</Field>
      </div>}
      {!valid && <p role="alert" className="text-sm text-destructive">Elegí fechas válidas, en orden, con un máximo de 366 días.</p>}
    </section>
    {valid && (isAuthenticated ? <PeriodReport key={[preset, from, to, refresh].join('/')} store={store} preset={preset} from={from} to={to} history={history} adTools={adTools} activity={<RecentActivity storeId={store._id} orders={orders} />} /> : <PageSkeleton label="Conectando con las analíticas" />)}
    {showAds && <MetaAdsSection ads={ads} history={history} />}
  </div>;
}
