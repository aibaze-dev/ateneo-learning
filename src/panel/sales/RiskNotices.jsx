import { useState } from 'react';
import { useMutation } from 'convex/react';
import { useNavigate } from 'react-router-dom';
import { DropdownMenu } from 'radix-ui';
import { api } from '@/lib/api.js';
import { FROM_APP_LABEL, formatDate, formatMoney } from '@/lib/format.js';
import { orderPath } from '@/lib/panel-routes.js';
import { needsReview, riskNotice } from './risk-notice.js';

export function RiskNotices({ data }) {
  const navigate = useNavigate();
  const markRead = useMutation(api.disputes.read);
  const resume = useMutation(api.disputes.resume);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data?.usage || (!data.items.length && !data.usage.paused)) return null;
  const { usage, items } = data;
  async function restart(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await resume({}); }
    catch { setError('No se pudo reactivar. Volvé a intentar.'); }
    finally { setBusy(false); }
  }
  function open(item, id) {
    markRead({ caseId: item._id }).catch(() => setError('No se pudo marcar como leído.'));
    if (id && item.storeId) navigate(orderPath(item.storeId, id));
  }
  return <DropdownMenu.Group>
    <DropdownMenu.Separator className="my-2 h-px bg-border" />
    <DropdownMenu.Label className="space-y-1 px-3 py-2 text-xs leading-5">
      <span className="block text-sm font-semibold">Novedades de Stripe</span>
      <span className="block text-muted-foreground">Devoluciones por consultas · {usage.used}/{usage.limit} en 24 h</span>
      {usage.used > usage.completed && <span className="block">{usage.used - usage.completed} en verificación</span>}
      {usage.paused && <span className="block font-semibold text-destructive">En pausa hasta que reactives</span>}
      {usage.nextAt && <span className="block">Próximo cupo · {formatDate(usage.nextAt)}</span>}
      {usage.paused && <span className="block text-muted-foreground">Solo para casos nuevos. Se mantiene el límite de 24 h.</span>}
      {error && <span role="alert" className="block text-destructive">{error}</span>}
    </DropdownMenu.Label>
    {usage.paused && <DropdownMenu.Item className="workspace-store-item font-semibold text-primary" disabled={busy} onSelect={restart}>
      {busy ? 'Reactivando…' : 'Reactivar devoluciones preventivas'}
    </DropdownMenu.Item>}
    {items.map(item => {
      const { title, text, detail } = riskNotice(item);
      const review = needsReview(item);
      return <div key={item._id} className="border-t border-border">
        <DropdownMenu.Item className="workspace-store-item" onSelect={() => open(item, item.orderId)}>
          <span className="min-w-0 flex-1 space-y-1 leading-5">
            <span className="block font-semibold">
              {item.unread && <span className="text-muted-foreground" aria-label="Sin leer">● </span>}
              {title}
              {item.amount != null && ' · ' + formatMoney(item.amount, item.currency)}
            </span>
            {review && <span className="block font-semibold text-destructive">Requiere revisión</span>}
            <span className="block">{text}</span>
            {detail && <span className="block font-medium">{detail}</span>}
            {review && item.dueAt && <span className="block">Responder antes del {formatDate(item.dueAt)}</span>}
            <span className="block text-xs text-muted-foreground">
              {(review || !item.orderId) && <span className="block break-all">{item.objectId}</span>}
              {formatDate(item.updatedAt)}
            </span>
            {item.orderId && <span className="block text-primary">{item.fromApp ? `Ver pedido · ${FROM_APP_LABEL}` : item.parentOrderId ? 'Ver poscompra' : 'Ver pedido'} · …{item.orderId.slice(-8)}</span>}
          </span>
        </DropdownMenu.Item>
        {item.parentOrderId && <DropdownMenu.Item className="workspace-store-item text-primary" onSelect={() => open(item, item.parentOrderId)}>
          Ver pedido principal · …{item.parentOrderId.slice(-8)}
        </DropdownMenu.Item>}
      </div>;
    })}
  </DropdownMenu.Group>;
}
