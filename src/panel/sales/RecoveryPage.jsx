import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useConvex, useConvexAuth } from 'convex/react';
import { CalendarDays, RefreshCw, ShoppingCart, Sparkles } from 'lucide-react';
import { api } from '@/lib/api.js';
import { QUERY } from '@/lib/panel-routes.js';
import { formatDate, formatDay } from '@/lib/format.js';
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
function Report({ storeId, flow, from, through, errorsOnly, retry }) {
  const client = useConvex();
  const [data, setData] = useState();
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const report = recoveryReport(flow);
      const series = ['sequence', 'email', 'click', 'payment'];
      if (flow === 'cart') series.unshift('checkout');
      let result;
      for (const name of series) {
        let cursor = null;
        do {
          result = await client.query(api.recovery.page, { storeId, flow, from, through, series: name, cursor });
          if (cancelled) return;
          report.addPage(result.page);
          cursor = result.isDone ? null : result.continueCursor;
        } while (cursor !== null);
      }
      setData({ ...report.finish(), configured: result.configured, paused: result.paused });
    }
    load().catch(() => { if (!cancelled) setData(null); });
    return () => { cancelled = true; };
  }, [client, storeId, flow, from, through]);
  if (data === undefined) return <PageSkeleton label="Cargando recuperación de ventas" />;
  if (!data) return <ErrorAlert>
    <p>No se pudo cargar el informe completo. Revisá la conexión y volvé a intentar.</p>
    <Button type="button" variant="outline" onClick={retry}>Volver a intentar</Button>
  </ErrorAlert>;
  return <RecoveryDashboard data={data} flow={flow} storeId={storeId} errorsOnly={errorsOnly} />;
}

function Recovery({ storeId, alertFlow }) {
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
  return <div className="mx-auto max-w-7xl space-y-6">
    <header className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Recuperación de ventas</h1>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="flex items-center gap-2 text-sm font-medium" htmlFor="recovery-period"><CalendarDays aria-hidden="true" className="size-4" /><span className="sr-only sm:not-sr-only">Período</span></label>
          <NativeSelect id="recovery-period" value={preset} onChange={e => { setPreset(e.target.value); refresh(); }}>
            {Object.entries(PERIODS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </NativeSelect>
          <Button variant="outline" size="icon" onClick={refresh} aria-label="Actualizar informe" title="Actualizar informe"><RefreshCw aria-hidden="true" /></Button>
        </div>
      </div>
      {customDates && <div className="grid gap-3 sm:grid-cols-2">
        {['from','to'].map(field => <Field key={field} label={field === 'from' ? 'Desde' : 'Hasta'}>{props =>
          <Input {...props} type="date" min="1970-01-01" max={today} required value={custom[field]} onChange={e => { setCustom({ ...custom, [field]: e.target.value }); refresh(); }} />}
        </Field>)}
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b">
        <div role="group" aria-label="Flujo de recuperación" className="flex gap-4 sm:gap-6">
          {Object.entries(FLOW_NAMES).map(([id, label]) => {
            const Icon = FLOW_ICONS[id];
            return <button key={id} type="button" aria-pressed={flow === id} onClick={() => setFlow(id)}
              className="flex min-h-11 items-center gap-2 border-b-2 border-transparent text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground">
              <Icon aria-hidden="true" className="size-4" />{label}
            </button>;
          })}
        </div>
        {valid && <p className="py-2 text-xs leading-5 text-muted-foreground">{first ? formatDay(first) : 'Inicio'} — {formatDate(through)} · {timeZone}</p>}
      </div>
    </header>
    {valid ? <Report key={[storeId, flow, from, through, cutoff].join('/')} storeId={storeId} flow={flow} from={from} through={through} retry={refresh} errorsOnly={alertFlow === flow} />
      : <ErrorAlert>Elegí fechas válidas hasta hoy, en orden y con un máximo de 366 días.</ErrorAlert>}
  </div>;
}

export default function RecoveryPage() {
  const { store } = usePanelContext();
  const { isAuthenticated } = useConvexAuth();
  const location = useLocation();
  const alert = new URLSearchParams(location.search).get(QUERY.recoveryErrors);
  if (!isAuthenticated) return <PageSkeleton label="Verificando acceso" />;
  if (!store) return <EmptyState title="Seleccioná un mercado para ver la recuperación de ventas" />;
  return <Recovery key={store._id + location.key} storeId={store._id} alertFlow={Object.hasOwn(FLOW_NAMES, alert) ? alert : null} />;
}
