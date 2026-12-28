import { EMAIL_ERRORS } from '@/lib/format.js';
import { deliveryState } from '../../../shared/recovery.js';

export const FLOW_NAMES = { cart: 'Carritos', post: 'Post-compra' };

// Keep the acquisition campaign separate from email credit.
export const campaignLabel = attribution => attribution ? [attribution.campaign || attribution.campaignId, attribution.content || attribution.adId].filter(Boolean).join(' › ') || attribution.source || '' : '';

// In the order the summary lists them. `status`: the color of the order badges (panel.css).
export const EMAIL_STATES = {
  sent: { label: 'Enviado', many: 'Enviados', status: 'paid' },
  scheduled: { label: 'Programado', many: 'Programados', status: 'pending' },
  sending: { label: 'Enviando', many: 'Enviando ahora', status: 'pending' },
  bought: { label: 'Ya compró', many: 'Ya compraron', status: 'expired' },
  omitted: { label: 'Omitido', many: 'Omitidos', status: 'expired' },
  error: { label: 'Error', many: 'Con error', status: 'failed' },
};

const REASONS = {
  ...EMAIL_ERRORS,
  store_inactive: 'el mercado no estaba activo',
  offer_inactive: 'la oferta post-compra o sus emails estaban apagados',
  promotions_paused: 'los emails promocionales estaban en pausa',
  not_triggered: 'no hubo un pago abandonado que requiriera ayuda',
  combining: 'la ayuda está prevista en el mismo envío que el email comercial',
  combined: 'la ayuda coincidió con un email comercial y se combinó en un solo mensaje',
  active_checkout: 'hay un pago en curso',
  superseded: 'ya correspondía el siguiente mensaje',
  content_changed: 'cambió el pedido o la promoción',
  refunded: 'la compra se reembolsó',
  opted_out: 'pidió no recibir más promociones',
  emailit_invalid: 'Emailit detectó que la casilla no existe',
  emailit_disabled: 'Emailit detectó que la casilla está deshabilitada',
  resend_bounce: 'Resend registró un rebote permanente',
  resend_complaint: 'el destinatario marcó un email como spam',
  resend_suppressed: 'Resend bloqueó los envíos a esta dirección',
  recent_email: 'ya le había llegado otro email hacía poco',
  not_planned: 'este paso no existía en la secuencia original',
  late: 'pasó la hora y no salió',
  stuck: 'quedó a medio enviar',
  delivery_interrupted: 'se interrumpió el envío después de verificar la casilla',
  network: 'no se pudo conectar con Resend',
  stripe_unavailable: 'no se pudo verificar el estado del pago en Stripe',
  validation_error: 'Resend rechazó los datos del email',
  invalid_to_address: 'la dirección de email no es válida',
  invalid_api_key: 'la clave de Resend no es válida',
  invalid_from_address: 'el remitente configurado no es válido',
  rate_limit_exceeded: 'Resend frenó el envío por exceso de emails',
  daily_quota_exceeded: 'se alcanzó el límite diario de Resend',
  monthly_quota_exceeded: 'se alcanzó el límite mensual de Resend',
};
const reason = code => REASONS[code] || `Resend respondió «${code || 'sin detalle'}»`;

export function emailState(email, row, now) {
  const state = deliveryState(email, row.bought, now);
  return state.reason ? { id: state.id, detail: reason(state.reason) } : { id: state.id };
}
