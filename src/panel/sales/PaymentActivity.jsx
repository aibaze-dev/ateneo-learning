import { BadgeX, ClipboardPenLine, Send, CircleHelp } from 'lucide-react';
import { formatPaymentTime } from '@/lib/format.js';

const validation = (field, detail) => ({ Icon: ClipboardPenLine, label: 'Datos incompletos', field, detail });
const observations = {
  contact: validation('Nombre y correo', 'Tocó Pagar con el nombre y el correo pendientes de completar o corregir.'),
  name: validation('Nombre', 'Tocó Pagar sin completar el nombre.'),
  email: validation('Correo', 'Tocó Pagar con el correo vacío o inválido.'),
  incomplete: validation('Medio de pago', 'Al tocar Pagar, Stripe indicaba que faltaban datos de pago.'),
  payment_data: { Icon: ClipboardPenLine, label: 'Validación de pago', detail: 'Tocó Pagar y Stripe pidió completar o corregir los datos de pago.' },
  confirm: { Icon: Send, label: 'Intentó pagar', detail: 'Se solicitó la confirmación a Stripe.' },
  interrupted: { Icon: CircleHelp, label: 'Envío interrumpido', detail: 'El checkout se detuvo antes de pedir la confirmación. Revisá Sentry.' },
  unconfirmed: { Icon: CircleHelp, label: 'Intento sin confirmar', detail: 'El checkout recibió un error al confirmar. Causa sin determinar.' },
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

export function PaymentActivity({ order }) {
  if (!hasPaymentActivity(order)) {
    return <span className="text-xs text-muted-foreground">Sin actividad registrada</span>;
  }
  const { attempts, failures } = order.activity;
  const last = attempts.at(-1);
  const verified = failures.at(-1);
  // Stripe events and taps have independent clocks and no shared identifier.
  // Keep the sources distinct, even when a retry succeeds after a decline.
  const reported = last?.kind === 'decline_reported' && verified && verified.kind !== 'failed';
  return <div className="space-y-2 text-xs leading-5">
    {verified && (order.status === 'paid' || order.status === 'refunded') &&
      <p className="font-medium">El pedido se pagó tras un intento fallido.</p>}
    {verified && <Signal item={verified} />}
    {last && !reported && <Signal item={last} />}
    {(attempts.length > 1 || failures.length > 1) && <details>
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
