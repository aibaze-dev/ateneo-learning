import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useConvex, useConvexAuth } from 'convex/react';
import { RefreshCw, ShoppingCart, Sparkles } from 'lucide-react';
import { api } from '@/lib/api.js';
import { QUERY } from '@/lib/panel-routes.js';
import { formatDate, formatDay, formatNumber } from '@/lib/format.js';
import business from '@/config/businessData.json';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { dateKey, shiftDate, startOfDate, validRange } from '../../../shared/analytics.js';
import { recoveryReport } from '../../../shared/recovery-report.js';
import { usePanelContext } from '../PanelContext.jsx';
import { FLOW_NAMES } from './recovery-status.js';
import RecoveryDashboard from './RecoveryDashboard.jsx';

const PERIODS = { 1: 'Hoy', 7: 'Últimos 7 días', 30: 'Últimos 30 días', all: 'Todo el historial', custom: 'Personalizado' };
const FLOW_ICONS = { cart: ShoppingCart, post: Sparkles };
const { timeZone } = business;

// Keep a single inclusive interval through every cursor, including past the
// end of a business day. A changed scope unmounts this report and its detail.
function Report({ markets, flow, from, through, errorsOnly, retry, showUpcoming }) {
  const client = useConvex();
  const [data, setData] = useState();
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const report = recoveryReport(flow);
      const series = ['sequence', 'email', 'click', 'payment'];
      if (flow === 'cart') series.unshift('checkout');
      async function readMarket(market) {
        let result;
        for (const name of series) {
          let cursor = null;
          do {
            result = await client.query(api.recovery.page, { storeId: market.storeId, flow, from, through, series: name, cursor });
            if (cancelled) return;
            report.addPage(result.page, market);
            cursor = result.isDone ? null : result.continueCursor;
          } while (cursor !== null);
        }
        return result;
      }
      // Limit concurrent reads. All markets feed one set of unique recipients.
      let settings;
      for (let i = 0; i < markets.length; i += 3) {
        const batch = await Promise.all(markets.slice(i, i + 3).map(readMarket));
        if (cancelled) return;
        settings = batch[0];
      }
      setData({ ...report.finish(), configured: settings.configured, paused: settings.paused });
    }
    load().catch(() => {
      if (!cancelled) setData(null);
      cancelled = true;
    });
    return () => { cancelled = true; };
  }, [client, markets, flow, from, through]);
  if (data === undefined) return <PageSkeleton label="Cargando recuperación de ventas" />;
  if (!data) return <ErrorAlert>
    <p>No se pudo cargar el informe completo. Revisá la conexión y volvé a intentar.</p>
    <Button type="button" variant="outline" onClick={retry}>Volver a intentar</Button>
  </ErrorAlert>;
  return <RecoveryDashboard data={data} flow={flow} errorsOnly={errorsOnly} showUpcoming={showUpcoming} />;
}

function Recovery({ storeId, offers, stores, alertFlow }) {
  const [selected, setSelected] = useState('');
  const offerId = offers?.some(offer => offer._id === selected) ? selected : '';
  const markets = useMemo(() => stores
    ? stores.filter(store => !offerId || store.offerId === offerId).map(({ _id, label }) => ({ storeId: _id, label }))
    : [{ storeId }], [stores, offerId, storeId]);
  const [flow, setFlow] = useState(alertFlow ?? 'cart');
  // Alerts span seven full days, which can include an eighth calendar date.
  const [preset, setPreset] = useState(alertFlow ? '30' : '7');
  const [cutoff, setCutoff] = useState(Date.now);
  const today = dateKey(cutoff, timeZone);
  const [custom, setCustom] = useState(() => ({ from: shiftDate(today, -6), to: today }));
  const customDates = preset === 'custom';
  const valid = !customDates || (validRange(custom.from, custom.to) && custom.from >= '1970-01-01' && custom.to <= today);
  const first = customDates ? custom.from : preset === 'all' ? null : shiftDate(today, 1 - Number(preset));
  const from = valid && first ? Math.max(0, startOfDate(first, timeZone)) : 0;
  const through = valid && customDates && custom.to < today ? startOfDate(shiftDate(custom.to, 1), timeZone) - 1 : cutoff;
  const refresh = () => setCutoff(Date.now());
  const reportKey = [offerId, ...markets.map(market => market.storeId), flow, from, through, cutoff].join('/');
  return <div className="@container mx-auto max-w-7xl space-y-6">
    <header className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Recuperación de ventas</h1>
        <div role="group" aria-label="Flujo de recuperación" className="inline-flex w-full gap-1 rounded-xl bg-muted p-1 @[42rem]:w-auto">
          {Object.entries(FLOW_NAMES).map(([id, label]) => {
            const Icon = FLOW_ICONS[id];
            return <button key={id} type="button" aria-pressed={flow === id} onClick={() => setFlow(id)}
              className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm sm:px-4">
              <Icon aria-hidden="true" className="size-4" />{label}
            </button>;
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {offers && <Field label="Oferta" className="min-w-0 grow basis-64 @[44rem]:max-w-md">{props =>
          <NativeSelect {...props} className="bg-card" value={offerId} onChange={e => { setSelected(e.target.value); refresh(); }}>
            <option value="">Todo Ateneo</option>
            {offers.map(offer => <option key={offer._id} value={offer._id}>{offer.name}</option>)}
          </NativeSelect>}
        </Field>}
        <div className="min-w-0 grow basis-56 space-y-2.5 @[36rem]:max-w-60">
          <label className="block text-sm leading-none font-medium" htmlFor="recovery-period">Período</label>
          <NativeSelect id="recovery-period" className="bg-card" value={preset} onChange={e => { setPreset(e.target.value); refresh(); }}>
            {Object.entries(PERIODS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </NativeSelect>
        </div>
        <Button variant="outline" className="size-11 shrink-0 @[45rem]:w-auto @[45rem]:px-4" onClick={refresh} aria-label="Actualizar informe" title="Actualizar informe">
          <RefreshCw aria-hidden="true" /><span className="hidden @[45rem]:inline">Actualizar</span>
        </Button>
      </div>
      {customDates && <div className="grid gap-3 sm:grid-cols-2">
        {['from','to'].map(field => <Field key={field} label={field === 'from' ? 'Desde' : 'Hasta'}>{props =>
          <Input {...props} type="date" min="1970-01-01" max={today} required value={custom[field]} onChange={e => { setCustom({ ...custom, [field]: e.target.value }); refresh(); }} />}
        </Field>)}
      </div>}
      {valid && <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-muted-foreground">
        {offers && <span className="rounded-md bg-muted px-2 py-0.5 font-medium text-foreground">{formatNumber(markets.length)} {markets.length === 1 ? 'mercado' : 'mercados'}</span>}
        <span>{first ? formatDay(first) : 'Inicio'} — {formatDate(through)} · {timeZone}</span>
      </p>}
    </header>
    {!markets.length ? <EmptyState title="Sin mercados para consultar" />
      : valid ? <Report key={reportKey} markets={markets} flow={flow} from={from} through={through} retry={refresh} showUpcoming={Boolean(offers)} errorsOnly={alertFlow === flow} />
      : <ErrorAlert>Elegí fechas válidas hasta hoy, en orden y con un máximo de 366 días.</ErrorAlert>}
  </div>;
}

export default function RecoveryPage({ offers, stores }) {
  const { store } = usePanelContext();
  const { isAuthenticated } = useConvexAuth();
  const location = useLocation();
  const alert = new URLSearchParams(location.search).get(QUERY.recoveryErrors);
  if (!isAuthenticated) return <PageSkeleton label="Verificando acceso" />;
  if (offers) return <Recovery offers={offers} stores={stores} />;
  if (!store) return <EmptyState title="Seleccioná un mercado para ver la recuperación de ventas" />;
  return <Recovery key={store._id + location.key} storeId={store._id} alertFlow={Object.hasOwn(FLOW_NAMES, alert) ? alert : null} />;
}
