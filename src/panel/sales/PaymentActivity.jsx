import { BadgeX, CircleCheck, ClipboardPenLine, Send, CircleHelp, RotateCcw, Wallet } from 'lucide-react';
import { formatPaymentTime } from '@/lib/format.js';
import { PAYMENT_HISTORY_LIMIT } from '../../../shared/limits.js';

const validation = (field, detail) => ({ Icon: ClipboardPenLine, label: 'Datos incompletos', field, detail });
const observations = {
  contact: validation('Nombre y correo', 'Tocó Pagar con el nombre y el correo pendientes de completar o corregir.'),
  name: validation('Nombre', 'Tocó Pagar sin completar el nombre.'),
  email: validation('Correo', 'Tocó Pagar con el correo vacío o inválido.'),
  incomplete: validation('Medio de pago', 'Al tocar Pagar, Stripe indicaba que faltaban datos de pago.'),
  payment_data: { Icon: ClipboardPenLine, label: 'Validación de pago', detail: 'Tocó Pagar y Stripe pidió completar o corregir los datos de pago.' },
  wallet_unfinished: { Icon: Wallet, label: 'Billetera sin completar', detail: 'Tocó Pagar con Google Pay o Apple Pay elegido y la billetera no devolvió un pago. Suele ser que la cerró sin pagar.' },
  confirm: { Icon: Send, label: 'Intentó pagar', detail: 'Se solicitó la confirmación a Stripe.' },
  interrupted: { Icon: CircleHelp, label: 'Envío interrumpido', detail: 'El checkout se detuvo antes de pedir la confirmación. Revisá Sentry.' },
  unconfirmed: { Icon: CircleHelp, label: 'Intento sin confirmar', detail: 'El checkout recibió un error al confirmar que no pudo clasificar. Revisá Sentry.' },
  decline_reported: { Icon: CircleHelp, label: 'Posible rechazo', detail: 'El navegador informó un rechazo. Falta la confirmación de Stripe.' },
  card_declined: { Icon: BadgeX, label: 'Tarjeta rechazada', detail: 'Stripe confirmó el rechazo en este pedido.' },
  declined: { Icon: BadgeX, label: 'Pago rechazado', detail: 'Stripe confirmó el rechazo del medio de pago.' },
  failed: { Icon: CircleHelp, label: 'Intento fallido', detail: 'Stripe confirmó el intento fallido sin indicar un rechazo.' },
};

export function hasPaymentActivity({ activity }) {
  return Boolean(activity?.attempts.length || activity?.failures.length);
}

function Signal({ item, compact = false }) {
  const { label, detail, field, Icon } = observations[item.kind];
  return <div className="space-y-1">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-1.5 font-semibold"><Icon aria-hidden="true" className="size-4 shrink-0" />{compact && field ? `Validación · ${field}` : label}</span>
      <span className="tabular-nums text-muted-foreground">{formatPaymentTime(item.at)}</span>
    </div>
    {!compact && <p className="text-muted-foreground">{detail}</p>}
  </div>;
}

// One browser submission per tap. A Stripe failure can describe the same tap.
function paidLabel(attempts, failures) {
  const submitted = attempts.filter(({ kind }) => ['confirm', 'decline_reported', 'unconfirmed'].includes(kind));
  if (attempts.length >= PAYMENT_HISTORY_LIMIT || submitted.at(-1)?.kind !== 'confirm' || failures.length >= submitted.length) {
    return failures.length ? 'Pago exitoso tras un intento fallido' : 'Pago confirmado por Stripe';
  }
  return submitted.length === 1 ? 'Pago exitoso al primer intento' : `Pago exitoso tras ${submitted.length} intentos`;
}

export function PaymentActivity({ order }) {
  const paid = order.status === 'paid';
  const refunded = order.status === 'refunded' || order.status === 'lost';
  const settled = paid || refunded;
  if (!settled && !hasPaymentActivity(order)) {
    return <span className="text-xs text-muted-foreground">Sin actividad registrada</span>;
  }
  const { attempts = [], failures = [] } = order.activity ?? {};
  const last = attempts.at(-1);
  const verified = failures.at(-1);
  // Stripe events and taps have independent clocks and no shared identifier.
  // Keep the sources distinct, even when a retry succeeds after a decline.
  const reported = last?.kind === 'decline_reported' && verified && verified.kind !== 'failed';
  const showHistory = attempts.length > 1 || failures.length > 1 ||
    (settled && (verified || (last && last.kind !== 'confirm')));
  const Icon = refunded ? RotateCcw : CircleCheck;
  return <div className="space-y-2 text-xs leading-5">
    {settled ? <div className="space-y-1">
      <p className="flex items-start gap-1.5 font-semibold">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        {order.status === 'lost' ? 'Disputa perdida' : refunded ? 'Pago reembolsado' : paidLabel(attempts, failures)}
      </p>
      {paid && order.paidAt != null && <p className="tabular-nums text-muted-foreground">Confirmado a las {formatPaymentTime(order.paidAt)}</p>}
    </div> : <>
      {verified && <Signal item={verified} />}
      {last && !reported && <Signal item={last} />}
    </>}
    {showHistory && <details>
      <summary className="cursor-pointer py-2 font-medium text-primary">Ver historial de pago</summary>
      {attempts.length > 0 && <History title="Acciones en el checkout" items={attempts} />}
      {failures.length > 0 && <History title="Fallos confirmados por Stripe" items={failures} />}
    </details>}
  </div>;
}

function History({ title, items }) {
  return <div className="mb-2 border-l pl-3">
    <p className="mb-1 text-muted-foreground">{title}</p>
    <ol className="space-y-2">{items.map((item, index) =>
      <li key={index}><Signal item={item} compact /></li>)}</ol>
  </div>;
}
