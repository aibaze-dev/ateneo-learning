import { useState } from 'react';
import { useMutation } from 'convex/react';
import { CheckCircle2, CircleAlert, LoaderCircle } from 'lucide-react';
import { api } from '@/lib/api.js';
import { EMAIL_ERRORS, errorText, formatDate } from '@/lib/format.js';

const ACTION = 'inline-flex min-h-11 items-center gap-1 font-medium underline underline-offset-4 disabled:opacity-50';

// Sends the delivery email of a paid order again. It asks first: one click emails a real buyer.
// What happened to the last one comes from the server (`order.redelivery`).
export function Redelivery({ order }) {
  const request = useMutation(api.redelivery.request);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = order.redelivery;
  const sending = busy || last?.status === 'pending';
  const failed = last?.status === 'failed' || last?.status === 'skipped';

  async function send() {
    setBusy(true); setError('');
    try { await request({ orderId: order._id }); setConfirming(false); }
    catch (failure) { setError(errorText(failure, 'No se pudo reenviar el email. Volvé a intentar.')); }
    finally { setBusy(false); }
  }

  return <div className="text-xs">
    {confirming
      ? <div className="flex flex-wrap items-center gap-x-3">
        <span className="break-all">¿Reenviar a {order.buyer.email}?</span>
        <button type="button" autoFocus className={`${ACTION} text-primary`} onClick={send} disabled={busy}>
          {busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}Sí, reenviar</button>
        <button type="button" className={`${ACTION} text-muted-foreground`} onClick={() => { setConfirming(false); setError(''); }} disabled={busy}>Cancelar</button>
      </div>
      : <button type="button" className={`${ACTION} text-primary`} onClick={() => setConfirming(true)} disabled={sending}>Reenviar email de entrega</button>}
    {error && <p className="flex items-start gap-1 pb-1 text-destructive" role="alert"><CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{error}</p>}
    {!error && last && <p className={`flex items-start gap-1 pb-1 ${failed ? 'text-destructive' : 'text-muted-foreground'}`} role="status">
      {last.status === 'pending' && <><LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin" aria-hidden="true" />Reenviando el email…</>}
      {last.status === 'sent' && <><CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />Reenviado el {formatDate(last.at)}</>}
      {failed && <><CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />El reenvío no salió{EMAIL_ERRORS[last.error] ? `: ${EMAIL_ERRORS[last.error]}` : ''}. Podés volver a intentar.</>}
    </p>}
  </div>;
}
