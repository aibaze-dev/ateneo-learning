import { useRef, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, Clock3, LoaderCircle, Ban, Mail, MousePointerClick, Users, ShoppingBag } from 'lucide-react';
import { formatDate, formatNumber, formatRate } from '@/lib/format.js';
import { EmptyState, ErrorAlert } from '@/components/Field.jsx';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { emailStep } from '../../../shared/email-calendar.js';
import { EMAIL_STATES } from './recovery-status.js';
import { CREDIT_DAYS, CREDIT_LABELS, Paginated, PersonDetail, Revenue } from './RecoveryDetail.jsx';

const count = (value, noun) => `${formatNumber(value)} ${noun}${value === 1 ? '' : 's'}`;
const conversion = stats => stats.conversion === null ? '—' : formatRate(stats.conversion);
const ratio = stats => stats.recipients ? `${formatNumber(stats.converted)} de ${formatNumber(stats.recipients)}` : 'Sin destinatarios';

function Metric({ label, icon: Icon, value, note }) {
  return <div className="min-w-0 bg-card p-4 sm:p-5">
    <dt className="flex items-center gap-2 text-sm font-medium">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />{label}
    </dt>
    <dd className="flex min-h-11 items-center text-xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-2xl">{value}</dd>
    <dd className="text-xs leading-5 text-muted-foreground">{note}</dd>
  </div>;
}

function Summary({ flow, total, funnel }) {
  const cart = flow === 'cart';
  const journey = cart
    ? [['Iniciaron con email', funnel.started], ['Abandonaron', funnel.abandoned], ['Carrito recuperable', funnel.eligible]]
    : [['Vieron la oferta', funnel.viewed], ['Giraron la ruleta', funnel.spun], ['Iniciaron el pago', funnel.paymentStarted]];
  journey.push(['Hicieron clic', total.clicks], [cart ? 'Compraron' : 'Compraron el adicional', funnel.paid], ['Sin crédito de email', funnel.direct]);
  return <section aria-label="Resumen del período" className="rounded-xl border bg-card">
    <dl className="grid gap-px overflow-hidden rounded-t-xl bg-border min-[400px]:grid-cols-2 xl:grid-cols-4">
      <Metric label="Atribuidos" icon={MousePointerClick} value={<Revenue kind="attributed" stats={total} flow={flow} />} note={`Netos · Clic en los últimos ${CREDIT_DAYS} días`} />
      <Metric label="Asistidos" icon={Mail} value={<Revenue kind="assisted" stats={total} flow={flow} />} note="Netos · Envío sin clic atribuible" />
      <Metric label={cart ? 'Recuperables' : 'Elegibles'} icon={Users} value={formatNumber(funnel.eligible)} note={cart ? 'Personas que iniciaron una secuencia' : 'Compradores con secuencia'} />
      <Metric label="Conversión" icon={ShoppingBag} value={conversion(total)} note={total.recipients ? `${formatNumber(total.converted)} de ${count(total.recipients, 'destinatario')}` : ratio(total)} />
    </dl>
    <div className="border-t p-4 sm:p-5">
      <h2 className="text-lg font-semibold">Recorrido de compra</h2>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {journey.map(([label, value]) => <div className="flex flex-col-reverse justify-end gap-1" key={label}>
          <dt className="text-xs leading-5 text-muted-foreground">{label}</dt>
          <dd className="text-xl font-semibold tabular-nums">{formatNumber(value)}</dd>
        </div>)}
      </dl>
      <p className="mt-4 border-t pt-3 text-xs leading-5 text-muted-foreground">
        Personas únicas por etapa. {cart ? `${count(funnel.anonymous, 'inicio')} sin contacto fuera del recuento.` : 'Los hitos previos al pago corresponden a las secuencias iniciadas en el período.'}
        {' '}Cobros excluidos · {formatNumber(funnel.test)} de prueba y {formatNumber(funnel.review)} en revisión.
      </p>
    </div>
  </section>;
}

function Performance({ flow, total, steps }) {
  return <section className="space-y-3">
    <div>
      <h2 className="text-xl font-semibold tracking-tight">Rendimiento por email</h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{flow === 'cart'
        ? 'Los plazos corren desde el inicio del checkout. Solo se envía después de confirmar el abandono.'
        : 'Los plazos corren desde la compra principal. La ayuda se activa si el pago adicional vence o falla y puede combinarse con otro email.'}</p>
    </div>
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table aria-label="Rendimiento por email" className="tabular-nums">
        <TableHeader><TableRow className="bg-muted/50">
          {['Paso', 'Enviados', 'Destinatarios', 'Clics únicos', 'Compradores', 'Conversión', ...Object.values(CREDIT_LABELS)].map(label =>
            <TableHead key={label} className="text-right first:sticky first:left-0 first:bg-muted first:text-left">{label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>{[...steps, total].map(stats => <TableRow key={stats.step ?? 'all'} className="last:bg-muted/50 last:font-semibold">
          <th scope="row" className="sticky left-0 bg-card px-3 py-2 text-left text-sm font-semibold whitespace-nowrap">{stats.label ?? 'Total'}</th>
          {[stats.sent, stats.recipients, stats.clicks, stats.buyers].map((value, i) =>
            <TableCell key={i} className="text-right align-middle">{formatNumber(value)}</TableCell>)}
          <TableCell className="text-right align-middle whitespace-nowrap">{conversion(stats)}
            <span className="block text-xs font-normal text-muted-foreground">{ratio(stats)}</span>
          </TableCell>
          {Object.keys(CREDIT_LABELS).map(kind => <TableCell key={kind} className="py-1 text-right align-middle whitespace-nowrap">
            <Revenue stats={stats} kind={kind} flow={flow} />
          </TableCell>)}
        </TableRow>)}</TableBody>
      </Table>
      <div className="space-y-1 border-t p-4 text-xs leading-5 text-muted-foreground">
        <p>Enviado significa que Resend aceptó el mensaje. La conversión cuenta a los destinatarios del período que compraron en esas fechas por ese mismo envío.</p>
        <p>Los compradores y los ingresos se cuentan al confirmarse el pago, aunque el email sea anterior. Los importes descuentan los reembolsos.</p>
        <p>El último clic de los {CREDIT_DAYS} días previos recibe el crédito. Sin clic válido, el último envío de esos días figura como asistencia. La coincidencia de fechas no demuestra que el email haya causado la compra.</p>
      </div>
    </div>
    {total.missingUsd > 0 && <ErrorAlert>Hay cobros sin equivalente en USD ({formatNumber(total.missingUsd)}). Solo figuran en su moneda original y quedan fuera de las sumas.</ErrorAlert>}
  </section>;
}

const stateIcons = { sent: CircleCheck, scheduled: Clock3, sending: LoaderCircle, bought: ShoppingBag, omitted: Ban, error: CircleAlert };
const remaining = states => states.scheduled + states.sending;

function SequenceCards({ steps, total, showPeople }) {
  return <section className="space-y-3" aria-label="Estado de envíos por paso">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Estado de las secuencias</h2>
        <p className="mt-1 text-sm text-muted-foreground">Secuencias iniciadas en el período. Los pendientes incluyen los envíos en curso.</p>
      </div>
      <Button variant="outline" disabled={!remaining(total.states)} onClick={() => showPeople('pending')}>
        <Clock3 aria-hidden="true" />Ver pendientes ({formatNumber(remaining(total.states))})
      </Button>
    </div>
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {steps.map(({ step, label, conditional, states, omissions }, i) => {
        const pending = remaining(states);
        return <li key={step} className="min-w-0 rounded-xl border bg-card p-3 sm:p-4">
          <div className="text-xs font-medium text-muted-foreground">{conditional ? 'Condicional' : 'Email ' + (i + 1)}</div>
          <h3 className="mt-1 font-semibold">{label}</h3>
          <button type="button" disabled={!pending} onClick={() => showPeople(step)}
            aria-label={'Ver pendientes de ' + label + ' (' + pending + ')'}
            className="my-2 flex min-h-11 w-full flex-wrap items-baseline gap-x-1.5 text-left text-primary tabular-nums enabled:hover:underline disabled:text-muted-foreground">
            <strong className="text-2xl font-semibold">{formatNumber(pending)}</strong>
            <span className="text-xs font-medium">{pending === 1 ? 'pendiente' : 'pendientes'}</span>
          </button>
          <dl className="space-y-2 border-t pt-3 text-xs">
            {Object.entries(EMAIL_STATES).map(([id, state]) => {
              const amount = id === 'omitted' ? states.omitted - omissions.combined - omissions.not_triggered : states[id];
              if (!amount && !['sent','scheduled','error'].includes(id)) return null;
              const Icon = stateIcons[id];
              return <div key={id} className={'flex items-center justify-between gap-1 ' + (id === 'error' && states.error ? 'text-destructive' : '')}>
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <Icon aria-hidden="true" className="order-status size-3.5 shrink-0 text-(--order-color)" data-order-status={amount ? state.status : 'expired'} />
                  {state.many}
                </dt>
                <dd className="font-medium tabular-nums">{formatNumber(amount)}</dd>
              </div>;
            })}
            {omissions.combined > 0 && <div className="flex flex-wrap justify-between gap-1"><dt className="text-muted-foreground">Combinados</dt><dd>{formatNumber(omissions.combined)}</dd></div>}
            {omissions.not_triggered > 0 && <div className="flex flex-wrap justify-between gap-1"><dt className="text-muted-foreground">Sin activar</dt><dd>{formatNumber(omissions.not_triggered)}</dd></div>}
          </dl>
        </li>;
      })}
    </ol>
  </section>;
}

function People({ rows, flow, storeId, failing, filter, setFilter, heading }) {
  const pending = rows.filter(row => row.pending.length);
  const step = typeof filter === 'number' ? emailStep(flow, filter) : null;
  const visible = step ? pending.filter(row => row.pending.some(job => job.step === step.step))
    : filter === 'errors' ? failing : filter === 'pending' ? pending : rows;
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 ref={heading} tabIndex={-1} className="scroll-mt-28 text-xl font-semibold tracking-tight">Personas</h2>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar personas">
        {[['all', 'Todas', rows], ['pending', 'Pendientes', pending], ['errors', 'Con error', failing]].map(([id, label, group]) =>
          <Button key={id} variant={filter === id ? 'secondary' : 'ghost'} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label} ({formatNumber(group.length)})
          </Button>)}
      </div>
    </div>
    {step && <p className="text-sm font-medium">Pendientes de {step.label} · {count(visible.length, 'persona')}</p>}
    {!visible.length ? <EmptyState title={filter === 'errors' ? 'Sin errores' : 'Sin pendientes'}><p>Elegí «Todas» para ver las demás secuencias.</p></EmptyState>
      : <div className="rounded-xl border bg-card">
        <Paginated key={String(filter)} items={visible}>{page => <ul className="divide-y">
          {page.map(row => <li key={row.key}>
            <PersonDetail row={row} flow={flow} storeId={storeId}>
              <button type="button" className="flex w-full items-center gap-3 rounded-lg p-4 text-left text-sm hover:bg-muted/60">
                <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {row.name && <span className="block font-semibold">{row.name}</span>}
                    {row.key}
                    {row.pending.length > 0 && <span className="mt-1 block text-xs font-medium text-primary">
                      <Clock3 aria-hidden="true" className="mr-1 inline size-3.5" />{count(row.pending.length, 'pendiente')}
                      {row.pending[0].state === 'sending' ? ' · Enviando ahora' : row.pending[0].dueAt != null && ' · Próximo ' + formatDate(row.pending[0].dueAt)}
                    </span>}
                    {row.error && <span className="mt-1 flex items-center gap-1 text-xs font-medium text-destructive"><CircleAlert aria-hidden="true" className="size-4" />Error de envío</span>}
                  </span>
                  <span className="text-xs leading-5 text-muted-foreground sm:text-right">
                    <span className="block">{formatDate(row.at)}</span>
                    {count(row.sent, 'envío')} · {count(row.clicks.length, 'clic')} · {count(row.payments.length, 'cobro')}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </PersonDetail>
          </li>)}
        </ul>}</Paginated>
      </div>}
  </section>;
}

export default function RecoveryDashboard({ data, flow, storeId, errorsOnly = false }) {
  const { rows, total, steps, funnel } = data;
  const heading = useRef(null);
  const [filter, setFilter] = useState(errorsOnly ? 'errors' : 'all');
  const failing = rows.filter(row => row.error);
  function showPeople(next) {
    setFilter(next);
    heading.current.focus();
    heading.current.scrollIntoView({ block: 'start' });
  }
  const activity = rows.length || Object.values(funnel).some(Boolean);
  return <>
    {!data.configured && <ErrorAlert>Los emails no están saliendo. Falta configurar <code>RESEND_API_KEY</code> y <code>EMAIL_FROM</code> en Convex.</ErrorAlert>}
    {data.paused && <ErrorAlert>Los emails promocionales de este flujo están en pausa. Los pagos y las entregas siguen activos.</ErrorAlert>}
    {failing.length > 0 && <ErrorAlert>
      <p>Hay errores de envío para {count(failing.length, 'persona')}.</p>
      <Button variant="outline" onClick={() => showPeople('errors')}>Ver errores de envío</Button>
    </ErrorAlert>}
    {activity ? <>
      <Summary flow={flow} total={total} funnel={funnel} />
      {rows.length > 0 && <SequenceCards steps={steps} total={total} showPeople={showPeople} />}
      <Performance flow={flow} total={total} steps={steps} />
      {rows.length > 0 && <People rows={rows} flow={flow} storeId={storeId} failing={failing} filter={filter} setFilter={setFilter} heading={heading} />}
    </> : <EmptyState title="Sin actividad en este período"><p>Probá con otras fechas o seleccioná «Todo el historial».</p></EmptyState>}
  </>;
}
