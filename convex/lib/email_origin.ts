import type { Doc } from './functions';
import { isRecoveryCampaign } from '../../shared/recovery.js';

// Which of the automatic emails brought this sale back, if one did: the buyer opened its link and
// paid from there. `checkout`: the emails of a failed checkout (recovery.ts), told by the campaign
// of their link. `post_purchase`: the ones of the post-purchase offer (post_purchase_emails.ts);
// that order repeats the campaign of the first purchase, so only its own mark counts.
export type EmailOrigin = 'checkout' | 'post_purchase';
export function emailOrigin(order: Pick<Doc<'orders'>, 'parentOrderId' | 'attribution' | 'fromEmail'>): EmailOrigin | null {
  if (order.parentOrderId) return order.fromEmail ? 'post_purchase' : null;
  return isRecoveryCampaign(order.attribution) ? 'checkout' : null;
}
