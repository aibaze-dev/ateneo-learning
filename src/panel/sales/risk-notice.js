import { formatMoney } from '@/lib/format.js';

// Older unlinked Radar warnings can still have the manual flag. Keep them
// readable without treating the warning itself as a pending dispute.
export const needsReview = item => item.manual && !item.radar;

export function stripeBell(data) {
  if (data?.usage?.paused || data?.items?.some(needsReview)) return { attention: true, label: 'Stripe requiere revisión' };
  if (data?.unread) return { attention: false, label: 'novedades de Stripe sin leer' };
  return { attention: false, label: data?.items?.length ? 'historial de Stripe' : '' };
}

export function riskNotice(item) {
  const { status, outcome } = item;
  if (item.radar) {
    return {
      title: 'Aviso de Radar',
      text: 'El banco marcó este pago para seguimiento. Es solo un aviso y no genera una devolución.',
      detail: item.manual || !item.orderId ? outcome : '',
    };
  }
  if (status.startsWith('warning_')) {
    const closed = status === 'warning_closed';
    const refund = item.refundedByAteneo > 0 ? 'Ateneo devolvió ' + formatMoney(item.refundedByAteneo, item.currency) + '.' : '';
    const text = closed
      ? 'El banco pidió información sobre el cobro y cerró la consulta sin abrir una disputa.'
      : 'El banco pidió información sobre el cobro. Todavía no hay una disputa formal.';
    let detail = [refund, outcome].filter(Boolean).join(' ');
    if (closed && !item.manual) detail = refund;
    if (refund && status === 'warning_needs_response' && !item.manual) detail = refund + ' Falta que el banco cierre la consulta.';
    return { title: 'Consulta bancaria', text, detail };
  }
  if (status === 'new' || status === 'prevented') return { title: 'Aviso de Stripe', text: outcome };
  const title = 'Disputa formal';
  if (!item.manual && status === 'lost') {
    return {
      title,
      text: item.acceptedByAteneoAt
        ? 'Se abrió una disputa formal. Ateneo aceptó el reclamo y Stripe cerró el caso a favor del comprador.'
        : 'Stripe cerró la disputa a favor del comprador.',
      detail: item.acceptedByAteneoAt ? 'Ya está resuelta. No tenés que hacer nada.' : 'Se descontó el importe disputado de tus ingresos.',
    };
  }
  if (!item.manual && status === 'won') return { title, text: 'La disputa se cerró a tu favor.' };
  return { title, text: 'El banco abrió una disputa por este cobro.', detail: outcome };
}
