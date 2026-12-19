import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/lib/format.js';
import { EMAIL_STATES, emailState } from './recovery-status.js';

// Orders and recovery read the actual saved schedule. The absence of a job may
// mean a historical step, a combined message or help that hasn't been triggered.
export function EmailTimeline({ sequence, now }) {
  const emails = sequence.emails.map(email => ({ email, ...emailState(email, sequence, now) }));
  const pending = emails.filter(({ id }) => id === 'scheduled' || id === 'sending').length;
  const sent = emails.filter(item => item.id === 'sent').length;
  return <>
    <p className="mt-2 text-sm font-medium">{sent} {sent === 1 ? 'enviado' : 'enviados'} · {pending} {pending === 1 ? 'pendiente' : 'pendientes'}</p>
    <ol className="divide-y text-xs leading-5 whitespace-normal" aria-label="Estado de los emails">
    {emails.map(({ email, id, detail }) => {
      const state = EMAIL_STATES[id];
      const at = id === 'sent' ? email.sentAt ?? email.updatedAt
        : id === 'scheduled' ? email.dueAt : email.updatedAt ?? (id === 'error' ? email.dueAt : null);
      return <li key={email.step} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
        <span className="font-semibold">{email.label}</span>
        <Badge variant="outline" className="order-status order-status-badge" data-order-status={state.status}>{state.label}</Badge>
        {at != null && <time className="text-muted-foreground" dateTime={new Date(at).toISOString()}>{formatDate(at)}</time>}
        {id === 'sent' && <span className="text-muted-foreground">{email.personalized ? 'Personalizado con IA' : 'Plantilla de respaldo'}</span>}
        {email.includesHelp && <span className="font-medium">Incluye ayuda de pago</span>}
        {detail && <span className={id === 'error' ? 'text-destructive' : 'text-muted-foreground'}>{detail[0].toUpperCase() + detail.slice(1)}</span>}
      </li>;
    })}
    </ol>
  </>;
}
