import { useRef, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, Clock3, LoaderCircle, Ban, Mail, MousePointerClick, ChartNoAxesColumn, ArrowUpRight, ShoppingBag } from 'lucide-react';
import { formatDate, formatNumber, formatRate } from '@/lib/format.js';
import { EmptyState, ErrorAlert } from '@/components/Field.jsx';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { emailStep } from '../../../shared/email-calendar.js';
import UpcomingEmails from './UpcomingEmails.jsx';
import { EMAIL_STATES } from './recovery-status.js';
import { CREDIT_DAYS, CREDIT_LABELS, creditAmount, Paginated, PersonDetail, Revenue } from './RecoveryDetail.jsx';

const count = (value, noun) => `${formatNumber(value)} ${noun}${value === 1 ? '' : 's'}`;
const ratio = stats => stats.recipients ? `${formatNumber(stats.converted)} de ${formatNumber(stats.recipients)}` : 'Sin destinatarios';

const creditColors = { attributed: 'bg-chart-1', assisted: 'bg-chart-2' };

function RevenueSummary({ total, flow }) {
  const amount = total.attributed + total.assisted;
  return <section className="dashboard-card flex flex-col p-4 sm:p-5">
    <h2 className="text-lg font-semibold tracking-tight">Ingresos vinculados a emails</h2>
    <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
      <strong className="text-2xl font-semibold tracking-tight text-chart-1 tabular-nums [overflow-wrap:anywhere] sm:text-3xl">
        {creditAmount(amount, total.payments)}
      </strong>
      <span className="text-xs text-muted-foreground">Netos de devoluciones</span>
    </div>
    <div aria-hidden="true" className="mt-4 mb-2 flex h-2 overflow-hidden rounded-full bg-muted">
      {amount > 0 && Object.keys(CREDIT_LABELS).map(kind =>
        <span key={kind} className={creditColors[kind]} style={{ width: total[kind] / amount * 100 + '%' }} />)}
    </div>
    <dl className="mb-3">
      {Object.entries(CREDIT_LABELS).map(([kind, label]) => {
        const Icon = kind === 'attributed' ? MousePointerClick : Mail;
        return <div key={kind} className="flex flex-wrap items-center justify-between gap-x-2 py-1">
          <dt className="flex items-center gap-2 text-sm font-medium">
            <span className={'grid size-7 shrink-0 place-items-center rounded-lg ' + (kind === 'attributed' ? 'bg-chart-1/10 text-chart-1' : 'bg-chart-2/10 text-chart-2')}>
              <Icon aria-hidden="true" size={15} />
            </span>
            <span>{label}<span className="block text-xs leading-5 font-normal text-muted-foreground">
              {kind === 'attributed' ? 'Clic en los últimos ' + CREDIT_DAYS + ' días' : 'Envío sin clic atribuible'}
            </span></span>
          </dt>
          <dd className="max-w-full text-base font-semibold tabular-nums [overflow-wrap:anywhere]">
            <Revenue kind={kind} stats={total} flow={flow} />
          </dd>
        </div>;
      })}
    </dl>
    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      <div className="text-sm font-medium">Conversión
        <p className="text-xs leading-5 font-normal text-muted-foreground">{total.recipients ? `${formatNumber(total.converted)} de ${count(total.recipients, 'destinatario')}` : ratio(total)}</p>
      </div>
      <strong className="text-xl font-semibold tabular-nums">{formatRate(total.conversion)}</strong>
    </div>
  </section>;
}

function Journey({ flow, total, funnel }) {
  const cart = flow === 'cart';
  const stages = cart
    ? [['Iniciaron con email', funnel.started], ['Abandonaron', funnel.abandoned], ['Recuperables', funnel.eligible]]
    : [['Elegibles', funnel.eligible], ['Vieron la oferta', funnel.viewed], ['Giraron la ruleta', funnel.spun], ['Iniciaron el pago', funnel.paymentStarted]];
  stages.push(['Hicieron clic', total.clicks], [cart ? 'Compraron' : 'Compraron el adicional', funnel.paid]);
  const max = Math.max(1, ...stages.map(([, people]) => people));
  return <section className="dashboard-card flex flex-col p-4 sm:p-5">
    <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
      <ChartNoAxesColumn size={19} aria-hidden="true" />Recorrido de compra
    </h2>
    <p className="mt-1 text-xs leading-5 text-muted-foreground">Personas únicas por email en cada etapa.</p>
    <dl className="my-4 flex flex-1 flex-col justify-evenly gap-2.5">
      {stages.map(([label, value], i) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm @[30rem]:grid-cols-[10rem_1fr_auto]">
        <dt>{label}</dt>
        <dd className="contents">
          <span aria-hidden="true" className="order-last col-span-2 h-2 overflow-hidden rounded-full bg-muted @[30rem]:order-none @[30rem]:col-span-1">
            <span className={'block h-full rounded-full ' + (i === stages.length - 1 ? 'bg-chart-1' : 'bg-chart-2')} style={{ width: value / max * 100 + '%' }} />
          </span>
          <span className="min-w-10 text-right font-semibold tabular-nums">{formatNumber(value)}</span>
        </dd>
      </div>)}
    </dl>
    <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">
      Sin crédito de email · <strong className="text-foreground">{formatNumber(funnel.direct)}</strong>
      {cart && funnel.anonymous > 0 && ' · ' + count(funnel.anonymous, 'inicio') + ' sin contacto fuera del recuento.'}
      {!cart && ' · Los hitos previos al pago corresponden a las secuencias iniciadas en el período.'}
      {(funnel.test > 0 || funnel.review > 0) && <> Cobros excluidos · {formatNumber(funnel.test)} de prueba y {formatNumber(funnel.review)} en revisión.</>}
    </p>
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
          <TableCell className="text-right align-middle whitespace-nowrap">{formatRate(stats.conversion)}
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
    <ol className="grid grid-cols-1 gap-3 @[20rem]:grid-cols-2 @[34rem]:grid-cols-3 @[56rem]:grid-cols-5">
      {steps.map(({ step, label, conditional, states, omissions }, i) => {
        const pending = remaining(states);
        return <li key={step} className="dashboard-card p-3 @[40rem]:p-4">
          <div className="text-xs font-medium text-muted-foreground">{conditional ? 'Condicional' : 'Email ' + (i + 1)}</div>
          <h3 className="mt-1 font-semibold">{label}</h3>
          <button type="button" disabled={!pending} onClick={() => showPeople(step)}
            aria-label={'Ver pendientes de ' + label + ' (' + pending + ')'}
            className="my-2 flex min-h-11 w-full flex-wrap items-center gap-x-1.5 rounded-lg text-left tabular-nums enabled:bg-chart-2/10 enabled:px-2 enabled:hover:bg-chart-2/20 disabled:text-muted-foreground">
            <strong className="text-2xl font-semibold">{formatNumber(pending)}</strong>
            <span className="text-xs font-medium">{pending === 1 ? 'pendiente' : 'pendientes'}</span>
            {pending > 0 && <ArrowUpRight size={14} className="ml-auto" aria-hidden="true" />}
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

function PendingSummary({ jobs, flow }) {
  const next = jobs[0];
  return <span className="mt-2 block text-xs leading-5 font-medium">
    <Clock3 aria-hidden="true" className="mr-1 inline size-3.5" />
    {count(jobs.length, 'pendiente')} · {emailStep(flow, next.step)?.label}
    {next.state === 'sending' ? ' · Enviando ahora' : next.dueAt != null && ' · Próximo ' + formatDate(next.dueAt)}
    {next.market?.label && <span className="block text-muted-foreground">{next.market.label}</span>}
  </span>;
}

function People({ rows, flow, failing, filter, setFilter, heading }) {
  const pending = rows.filter(row => row.pending.length);
  const step = typeof filter === 'number' ? emailStep(flow, filter) : null;
  const visible = step ? pending.flatMap(row => {
    const jobs = row.pending.filter(job => job.step === step.step);
    return jobs.length ? [{ ...row, pending: jobs }] : [];
  }) : filter === 'errors' ? failing : filter === 'pending' ? pending : rows;
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 ref={heading} tabIndex={-1} className="scroll-mt-28 text-xl font-semibold tracking-tight">Personas</h2>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar personas">
        {[['all', 'Todas', rows], ['pending', 'Pendientes', pending], ['errors', 'Con error', failing]].map(([id, label, group]) =>
          <Button key={id} className="min-h-11 px-3" variant={filter === id ? 'secondary' : 'ghost'} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label} ({formatNumber(group.length)})
          </Button>)}
      </div>
    </div>
    {step && <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl bg-muted px-4 py-1 text-sm">
      <span role="status" className="font-medium">Pendientes de {step.label} · {count(visible.length, 'persona')}</span>
      <Button variant="ghost" className="h-11 text-xs underline underline-offset-4" onClick={() => setFilter('pending')}>Quitar filtro de paso</Button>
    </div>}
    {!visible.length ? <EmptyState title={filter === 'errors' ? 'Sin errores' : 'Sin pendientes'}><p>Elegí «Todas» para ver las demás secuencias.</p></EmptyState>
      : <div className="rounded-xl border bg-card">
        <Paginated key={String(filter)} items={visible}>{page => <ul className="divide-y">
          {page.map(row => <li key={row.key}>
            <PersonDetail row={row} flow={flow}>
              <button type="button" className="flex w-full items-center gap-3 rounded-lg p-4 text-left text-sm hover:bg-muted/60">
                <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {row.name && <span className="block font-semibold">{row.name}</span>}
                    {row.key}
                    {row.pending.length ? <PendingSummary jobs={row.pending} flow={flow} />
                      : row.orders[0]?.market?.label && <span className="mt-1 block text-xs text-muted-foreground">
                        {[...new Set(row.orders.map(order => order.market.label))].join(' / ')}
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

export default function RecoveryDashboard({ data, flow, showUpcoming, errorsOnly = false }) {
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
      {showUpcoming && <UpcomingEmails rows={rows} steps={steps} flow={flow} paused={data.paused} configured={data.configured} />}
      <div aria-label="Resumen del período" role="group" className="grid gap-4 @[48rem]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <RevenueSummary total={total} flow={flow} />
        <Journey flow={flow} total={total} funnel={funnel} />
      </div>
      {rows.length > 0 && <SequenceCards steps={steps} total={total} showPeople={showPeople} />}
      <Performance flow={flow} total={total} steps={steps} />
      {rows.length > 0 && <People rows={rows} flow={flow} failing={failing} filter={filter} setFilter={setFilter} heading={heading} />}
    </> : <EmptyState title="Sin actividad en este período"><p>Probá con otras fechas o seleccioná «Todo el historial».</p></EmptyState>}
  </>;
}
