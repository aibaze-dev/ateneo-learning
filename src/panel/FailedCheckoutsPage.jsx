import { useEffect, useState } from 'react';
import { useQuery } from 'convex/react';
import { Ban, CircleAlert, CircleCheck, Clock3, LoaderCircle, ShoppingBag } from 'lucide-react';
import { api } from '@/lib/api.js';
import { formatDate, formatMoney } from '@/lib/format.js';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import { useStoreWorkspace } from './StoreWorkspace.jsx';
import { EMAIL_STATES, emailState, hasError, summarize } from './recovery-status.js';
import { RECOVERY_PAUSE_MS } from '../../shared/recovery.js';
import { cn } from '@/lib/utils.js';

const DAY_MS = 86_400_000;
const PERIODS = { 7: '7 días', 30: '30 días', all: 'Todo' };
const STATE_ICONS = { sent: CircleCheck, scheduled: Clock3, sending: LoaderCircle, bought: ShoppingBag, omitted: Ban, error: CircleAlert };
// One per email of shared/recovery.js's RECOVERY_DELAYS_MS.
const EMAIL_TITLES = [['Primer email', 'A los 40 minutos'], ['Segundo email', 'A las 24 horas, si no compró'], ['Tercer email', 'A los 7 días, si no compró']];

// Campaign and ad of the link that brought the person, when the order has them.
const campaignLabel = attribution => attribution ? [attribution.campaign || attribution.campaignId, attribution.content || attribution.adId].filter(Boolean).join(' › ') || attribution.source || '' : '';
const people = count => `${count} ${count === 1 ? 'persona' : 'personas'}`;

function useNow(every) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), every); return () => window.clearInterval(timer); }, [every]);
  return now;
}

function Segmented({ label, options, value, onChange }) {
  return <div className="catalog-segmented" role="group" aria-label={label}>
    {Object.entries(options).map(([id, text]) => <button type="button" key={id} aria-pressed={value === id} className={value === id ? 'is-active' : ''} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}

// One email's column of the summary: how many went out of the total, and where the rest are.
function EmailSummary({ title, when, counts, total }) {
  // Sent and errors always show, so a zero is an answer; the rest only when there is something.
  const states = Object.keys(EMAIL_STATES).filter(id => id === 'sent' || id === 'error' || counts[id] > 0);
  return <section className="min-w-0 rounded-xl border bg-card p-5" aria-label={title}>
    <h2 className="text-sm font-medium">{title}</h2>
    <p className="text-xs leading-5 text-muted-foreground">{when}</p>
    <p className="mt-2 text-3xl font-semibold tracking-tight">{counts.sent} <span className="text-base font-normal text-muted-foreground">de {total} {counts.sent === 1 ? 'enviado' : 'enviados'}</span></p>
    <dl className="mt-4 space-y-2 border-t pt-4 text-sm">
      {states.map(id => {
        const Icon = STATE_ICONS[id];
        const failing = id === 'error' && counts.error > 0;
        return <div key={id} className="flex items-center gap-2">
          <Icon className="order-status size-4 shrink-0 text-(--order-color)" data-order-status={id === 'error' && !failing ? 'expired' : EMAIL_STATES[id].status} aria-hidden="true" />
          <dt className={cn('min-w-0 flex-1', failing ? 'font-medium text-destructive' : 'text-muted-foreground')}>{EMAIL_STATES[id].many}</dt>
          <dd className={cn('font-medium tabular-nums', failing && 'text-destructive')}>{counts[id]}</dd>
        </div>;
      })}
    </dl>
  </section>;
}

function EmailCell({ email, row, now }) {
  const { id, detail } = emailState(email, row, now);
  const Icon = STATE_ICONS[id];
  const at = id === 'sent' ? email.updatedAt : id === 'scheduled' ? email.dueAt : null;
  return <div className="space-y-1 text-xs leading-5 whitespace-normal">
    <Badge variant="outline" className="order-status order-status-badge" data-order-status={EMAIL_STATES[id].status}><Icon className={cn(id === 'sending' && 'animate-spin')} aria-hidden="true" />{EMAIL_STATES[id].label}</Badge>
    {at && <p className="text-muted-foreground"><time dateTime={new Date(at).toISOString()}>{formatDate(at)}</time></p>}
    {id === 'sent' && email.personalized && <p className="text-muted-foreground">Escrito con IA</p>}
    {detail && <p className={id === 'error' ? 'text-destructive' : 'text-muted-foreground'}>{detail[0].toUpperCase() + detail.slice(1)}</p>}
  </div>;
}

// Read-only: the emails go out on their own (convex/recovery.ts) and this says whether they do.
// `data` undefined while loading.
export function FailedCheckouts({ data, now }) {
  const [period, setPeriod] = useState('7');
  const [filter, setFilter] = useState('all');
  const rows = (data?.rows || []).filter(row => period === 'all' || row.startedAt >= now - Number(period) * DAY_MS);
  const summary = summarize(rows, now);
  const failing = rows.filter(row => hasError(row, now));
  const visible = filter === 'error' ? failing : rows;
  return <div className="space-y-6">
    <div className="space-y-1">
      <h1 className="text-3xl font-semibold tracking-tight">Checkouts fallidos</h1>
      <p className="max-w-3xl text-sm leading-6 text-muted-foreground">Quien deja su email en el checkout y no paga recibe hasta tres emails automáticos: uno a los 40 minutos de que vence, otro a las 24 horas y el último a los 7 días, mientras no haya comprado. Acá ves si están saliendo.</p>
    </div>

    {data === undefined && <PageSkeleton label="Cargando checkouts fallidos" />}
    {data && <>
      {!data.configured && <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>Los emails no están saliendo</AlertTitle><AlertDescription><p>Falta configurar <code>RESEND_API_KEY</code> y <code>EMAIL_FROM</code> en Convex.</p></AlertDescription></Alert>}
      {data.rows.length === 0 && <EmptyState title="Todavía no hay emails para enviar"><p>Cuando alguien deje su email en el checkout y el pago venza, aparece acá con sus tres envíos.</p></EmptyState>}
      {data.rows.length > 0 && <>
        <Segmented label="Período" options={PERIODS} value={period} onChange={setPeriod} />
        {summary.total > 0 && <>
          {summary.errors > 0
            ? <Alert variant="destructive"><CircleAlert aria-hidden="true" /><AlertTitle>{summary.errors === 1 ? '1 email no salió' : `${summary.errors} emails no salieron`}</AlertTitle><AlertDescription><p>{summary.errors === 1 ? 'El motivo está' : 'Los motivos están'} en la lista de abajo, en «Con error».</p></AlertDescription></Alert>
            : data.configured && <Alert role="status"><CircleCheck className="order-status text-(--order-color)!" data-order-status="paid" aria-hidden="true" /><AlertTitle>Todo en orden</AlertTitle><AlertDescription><p>Ningún email falló en este período.</p></AlertDescription></Alert>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <section className="min-w-0 rounded-xl border bg-card p-5" aria-label="Deberían recibir emails">
              <h2 className="text-sm font-medium">Deberían recibir emails</h2>
              <p className="text-xs leading-5 text-muted-foreground">Checkouts vencidos con email</p>
              <p className="mt-2 text-3xl font-semibold tracking-tight">{summary.total} <span className="text-base font-normal text-muted-foreground">{summary.total === 1 ? 'persona' : 'personas'}</span></p>
              <p className="mt-4 border-t pt-4 text-xs leading-5 text-muted-foreground">Incluye pagos rechazados. Quien abandona varias veces en {RECOVERY_PAUSE_MS / DAY_MS} días cuenta una sola vez.</p>
            </section>
            {EMAIL_TITLES.map(([title, when], index) => <EmailSummary key={title} title={title} when={when} counts={summary.emails[index]} total={summary.total} />)}
          </div>
          <Segmented label="Filtrar la lista" options={{ all: `Todos (${rows.length})`, error: `Con error (${failing.length})` }} value={filter} onChange={setFilter} />
        </>}
        {summary.total === 0 && <EmptyState title="Nada en este período"><p>Ningún checkout con email venció en estos días. Probá con un período más largo.</p></EmptyState>}
        {summary.total > 0 && visible.length === 0 && <EmptyState title="Sin errores"><p>Ningún email falló en este período.</p></EmptyState>}
        {data.rows.length >= data.limit && <p className="text-sm text-muted-foreground">Se cuentan los {data.limit} checkouts más recientes.</p>}
      </>}
      {visible.length > 0 && <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader><TableRow><TableHead>Venció</TableHead><TableHead>Persona</TableHead><TableHead>Qué iba a comprar</TableHead>{EMAIL_TITLES.map(([title]) => <TableHead key={title}>{title}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{visible.map(row => <TableRow key={row._id}>
            <TableCell className="space-y-1.5 whitespace-nowrap"><span className="block">{formatDate(row.startedAt)}</span><OrderStatusBadge status={row.status} /></TableCell>
            <TableCell className="min-w-44 whitespace-normal">{row.name && <span className="block">{row.name}</span>}
              <span className="block text-xs break-all text-muted-foreground">{row.email}</span>
              {campaignLabel(row.attribution) && <span className="mt-1 block text-xs break-words text-muted-foreground">Campaña: {campaignLabel(row.attribution)}</span>}
              {row.bought && <Badge variant="outline" className="order-status order-status-badge mt-1.5" data-order-status="paid"><ShoppingBag aria-hidden="true" />Compró</Badge>}</TableCell>
            <TableCell className="min-w-56 whitespace-normal"><ul className="space-y-0.5">{row.items.map((item, index) => <li key={index}>{item.name}</li>)}</ul><span className="text-xs text-muted-foreground">{formatMoney(row.total, row.currency)}</span></TableCell>
            {row.emails.map((email, index) => <TableCell key={index} className="min-w-40"><EmailCell email={email} row={row} now={now} /></TableCell>)}
          </TableRow>)}</TableBody>
        </Table>
      </div>}
      {data.untracked > 0 && <p className="text-sm leading-6 text-muted-foreground">Además hay {data.untracked > data.untrackedLimit ? `más de ${data.untrackedLimit} personas` : people(data.untracked)} con checkouts fallidos de antes de que los emails fueran automáticos. No reciben emails y no entran en estos números.</p>}
    </>}
  </div>;
}

export default function FailedCheckoutsPage() {
  const { store } = useStoreWorkspace();
  const data = useQuery(api.recovery.automation, store ? { storeId: store._id } : 'skip');
  // "Programado" turns into an error when its time passes, also with the page left open.
  return <FailedCheckouts key={store?._id} data={data} now={useNow(60_000)} />;
}
