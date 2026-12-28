import { EMAIL_MAX, EMAIL_PATTERN, emailKey } from '../../shared/limits.js';
import type { Doc } from './functions';

// Minimal Resend REST client over fetch, like the Stripe one: no SDK in the Convex runtime.
const SEND_TIMEOUT_MS = 2 * 60_000;
const API = 'https://api.resend.com/emails';

export type EmailMessage = { from: string; to: string[]; subject: string; html: string; text: string; replyTo?: string; headers?: Record<string, string> };
export type SendResult = { ok: true; id: string } | { ok: false; retryable: boolean; error: string };

// Called only after signature verification. A message with multiple recipients
// doesn't identify which address bounced. The suppression events do.
export function suppressionEvent(payload: unknown) {
  const event = payload as { type?: string; created_at?: string; data?: {
    email?: unknown; origin?: string; to?: unknown; bounce?: { type?: string }; suppressed?: { type?: string };
  } };
  if (typeof event?.type !== 'string') throw new Error('Missing event type');
  const { type, data } = event;
  let state: Doc<'resendSuppressions'>['state'];
  let address: unknown;
  if (type === 'suppression.added' || type === 'suppression.removed') {
    address = data?.email;
    state = type === 'suppression.removed' ? 'removed'
      : data?.origin === 'bounce' ? 'resend_bounce'
      : data?.origin === 'complaint' ? 'resend_complaint' : 'resend_suppressed';
  } else {
    if (type === 'email.bounced' && data?.bounce?.type === 'Permanent') state = 'resend_bounce';
    else if (type === 'email.complained') state = 'resend_complaint';
    else if (type === 'email.suppressed' && data?.suppressed?.type === 'OnAccountSuppressionList') state = 'resend_suppressed';
    else return null;
    if (Array.isArray(data?.to) && data.to.length > 1) return null;
    address = Array.isArray(data?.to) ? data.to[0] : undefined;
  }
  const changedAt = Date.parse(event.created_at ?? '');
  if (!Number.isFinite(changedAt) || typeof address !== 'string' || address.length > EMAIL_MAX || !EMAIL_PATTERN.test(address.trim())) {
    throw new Error('Invalid suppression event');
  }
  return { emailKey: emailKey(address), state, changedAt };
}

export function resendSettings() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) return null;
  const marketingFrom = process.env.EMAIL_MARKETING_FROM?.trim() || from;
  return { apiKey, from, marketingFrom, replyTo: process.env.EMAIL_REPLY_TO || undefined };
}

// Only the public From header belongs on the receipt, never the transport settings.
export function purchaseSender() {
  return resendSettings()?.from.trim() || '';
}

// The idempotency key makes a retry of the same email a no-op on Resend's side (24 h).
export async function sendEmail(apiKey: string, message: EmailMessage, idempotencyKey: string): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  let response: Response;
  let body;
  try {
    response = await fetch(API, {
      method: 'POST', signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        from: message.from, to: message.to, subject: message.subject, html: message.html, text: message.text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.headers ? { headers: message.headers } : {}),
      }),
    });
    body = await response.json().catch(() => null);
    if (controller.signal.aborted) return { ok: false, retryable: true, error: 'network' };
  } catch {
    return { ok: false, retryable: true, error: 'network' };
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) {
    // A truncated acknowledgment leaves acceptance uncertain. Retrying the
    // same key lets Resend return its existing result without a second send.
    if (typeof body?.id !== 'string' || !body.id.trim()) return { ok: false, retryable: true, error: 'network' };
    return { ok: true, id: body.id };
  }
  const error = typeof body?.name === 'string' ? body.name : `http_${response.status}`;
  return { ok: false, retryable: response.status === 429 || response.status >= 500, error };
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ESCAPES[char]);
export const safeUrl = (value: string) => (/^https?:\/\//i.test(value) ? value : '');
