import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Clock3 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import business from '@/config/businessData.json';
import { formatClock, formatDate, formatNumber, formatWeekday } from '@/lib/format.js';
import { dateKey, shiftDate } from '../../../shared/analytics.js';
import { Paginated, PersonDetail } from './RecoveryDetail.jsx';

function timing(job, now, paused, configured) {
  if (paused) return 'En pausa';
  if (!configured) return 'Sin configurar';
  if (job.state === 'sending') return 'Enviando ahora';
  const minutes = Math.ceil((job.dueAt - now) / 60_000);
  if (minutes <= 0) return 'Por confirmar';
  if (minutes < 60) return `En ${minutes} min`;
  if (minutes >= 24 * 60) return 'Programado';
  return `En ${Math.floor(minutes / 60)} h` + (minutes % 60 ? ` ${minutes % 60} min` : '');
}

function ScheduleTime({ dueAt, today }) {
  if (dueAt == null) return <span className="text-xs text-muted-foreground">Sin horario</span>;
  const day = dateKey(dueAt, business.timeZone);
  const label = day === today ? 'Hoy' : day === shiftDate(today, 1) ? 'Mañana' : formatWeekday(day);
  return <time dateTime={new Date(dueAt).toISOString()} title={formatDate(dueAt)} className="flex flex-wrap items-baseline gap-x-2 tabular-nums @[42rem]:block">
    <strong className="block text-lg font-semibold">{formatClock(dueAt)}</strong>
    <span className="text-xs font-medium">{label}</span>
  </time>;
}

export default function UpcomingEmails({ rows, steps, flow, paused, configured }) {
  // A single recipient can have several pending steps, even in different markets.
  const jobs = useMemo(() => rows.flatMap(row => row.pending.map(job => ({ row, job })))
    .sort((a, b) => Number(b.job.state === 'sending') - Number(a.job.state === 'sending')
      || a.job.dueAt - b.job.dueAt || a.job.orderId.localeCompare(b.job.orderId)), [rows]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!jobs.length) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [jobs]);

  const today = dateKey(now, business.timeZone);
  const next = configured && !paused && jobs.find(({ job }) => job.state === 'scheduled' && job.dueAt > now);
  return <section aria-labelledby="upcoming-title" className="dashboard-card">
    <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
      <h2 id="upcoming-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <Clock3 size={19} aria-hidden="true" />Próximos envíos
        <Badge variant="secondary">{formatNumber(jobs.length)}</Badge>
      </h2>
      <span className="text-xs text-muted-foreground">Secuencias iniciadas en el período</span>
    </header>
    {!jobs.length ? <p className="border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">No hay envíos pendientes con estos filtros.</p>
      : <Paginated items={jobs} pageSize={5}>{page => <ol className="divide-y border-t">
        {page.map(entry => {
          const { row, job } = entry;
          const index = steps.findIndex(item => item.step === job.step);
          const step = steps[index];
          return <li key={job.orderId + '/' + job.step}>
            <PersonDetail row={row} flow={flow} nextId={job.orderId}>
              <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/60 sm:px-5">
                <span className="grid min-w-0 flex-1 items-center gap-x-3 gap-y-1 [overflow-wrap:anywhere] @[42rem]:grid-cols-[6rem_9rem_minmax(0,1fr)_minmax(0,1fr)]">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 @[42rem]:contents">
                    <ScheduleTime dueAt={job.dueAt} today={today} />
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 @[42rem]:flex-col @[42rem]:items-start">
                      {entry === next && <span className="text-xs font-semibold">Siguiente</span>}
                      <Badge variant={entry === next ? 'default' : 'secondary'} className="tabular-nums">{timing(job, now, paused, configured)}</Badge>
                    </span>
                  </span>
                  <span>
                    {row.name && <span className="block font-semibold">{row.name}</span>}
                    <span className={row.name ? 'text-xs text-muted-foreground' : 'font-medium'}>{row.key}</span>
                  </span>
                  <span className="flex flex-wrap gap-x-2 @[42rem]:block">
                    <span className="block font-medium">{!step.conditional && `Email ${index + 1} · `}{step.label}</span>
                    <span className="text-xs text-muted-foreground">{job.market.label}</span>
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </PersonDetail>
          </li>;
        })}
      </ol>}</Paginated>}
    {configured && !paused && jobs.some(({ job }) => job.state === 'scheduled' && job.dueAt <= now) &&
      <p className="border-t px-4 py-3 text-xs text-muted-foreground">Actualizá el informe para revisar los envíos que figuran por confirmar.</p>}
  </section>;
}
