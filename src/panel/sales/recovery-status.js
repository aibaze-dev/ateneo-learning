import { EMAIL_ERRORS } from '@/lib/format.js';
import { isRecoveryError, RECOVERY_DELAYS_MS } from '../../../shared/recovery.js';

// An email still without a result this long after its time did not go out, and one still being
// sent this long is stuck (the server's retries end within 20 minutes).
const LATE_MS = 15 * 60_000;
const STUCK_MS = 60 * 60_000;

// In the order the summary lists them. `status`: the color of the order badges (panel.css).
export const EMAIL_STATES = {
  sent: { label: 'Enviado', many: 'Enviados', status: 'paid' },
  scheduled: { label: 'Programado', many: 'Programados', status: 'pending' },
  sending: { label: 'Enviando', many: 'Enviando ahora', status: 'pending' },
  bought: { label: 'Ya compró', many: 'No hizo falta: ya compraron', status: 'expired' },
  omitted: { label: 'Omitido', many: 'Omitidos', status: 'expired' },
  error: { label: 'Error', many: 'Con error', status: 'failed' },
};

const REASONS = {
  ...EMAIL_ERRORS,
  store_inactive: 'el mercado no estaba activo',
  offer_inactive: 'la oferta post-compra o sus emails estaban apagados',
  refunded: 'la compra se reembolsó',
  opted_out: 'pidió no recibir más promociones',
  recent_email: 'ya le había llegado otro email hacía poco',
  not_planned: 'su checkout venció antes de que existiera este email',
  late: 'pasó la hora y no salió',
  stuck: 'quedó a medio enviar',
  network: 'no se pudo conectar con Resend',
  validation_error: 'Resend rechazó los datos del email',
  invalid_to_address: 'la dirección de email no es válida',
  invalid_api_key: 'la clave de Resend no es válida',
  invalid_from_address: 'el remitente configurado no es válido',
  rate_limit_exceeded: 'Resend frenó el envío por exceso de emails',
  daily_quota_exceeded: 'se alcanzó el límite diario de Resend',
  monthly_quota_exceeded: 'se alcanzó el límite mensual de Resend',
};
const reason = code => REASONS[code] || `Resend respondió «${code || 'sin detalle'}»`;

// What happened to one email of `row` (convex/recovery.ts's `automation`): its state and, when it
// did not go out, why.
export function emailState(email, row, now) {
  if (email.status === null) {
    if (row.bought) return { id: 'bought' };
    return now - email.dueAt > LATE_MS ? { id: 'error', detail: reason('late') } : { id: 'scheduled' };
  }
  if (email.status === 'pending') return now - email.updatedAt > STUCK_MS ? { id: 'error', detail: reason('stuck') } : { id: 'sending' };
  if (email.status === 'sent') return { id: 'sent' };
  if (isRecoveryError(email.status, email.error)) return { id: 'error', detail: reason(email.error) };
  return email.error === 'status_changed' ? { id: 'bought' } : { id: 'omitted', detail: reason(email.error) };
}

export const hasError = (row, now) => row.emails.some(email => emailState(email, row, now).id === 'error');

// Every person falls in exactly one state per email, so each email's counts add up to `total`.
export function summarize(rows, now) {
  const emails = RECOVERY_DELAYS_MS.map((_, index) => {
    const counts = Object.fromEntries(Object.keys(EMAIL_STATES).map(id => [id, 0]));
    for (const row of rows) counts[emailState(row.emails[index], row, now).id] += 1;
    return counts;
  });
  return { total: rows.length, emails, errors: emails.reduce((sum, counts) => sum + counts.error, 0) };
}
