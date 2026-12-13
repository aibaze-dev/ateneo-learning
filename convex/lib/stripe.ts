// Minimal Stripe REST client. It relies only on fetch and Web Crypto, both available in
// the Convex runtime, and pins the API version these parameters were written against.
import type { PAYMENT_LOCALES } from '../../shared/languages.js';

import { stripeAmount } from '../../shared/currencies.js';

const API = 'https://api.stripe.com/v1';
const API_VERSION = '2026-10-28.endive';

export type LineItem = { name: string; amount: number };

export async function createEmbeddedCheckoutSession(secretKey: string, input: {
  orderId: string; currency: string; lineItems: LineItem[]; returnUrl: string; elements?: boolean;
  // Defaults to one key per order; a retry after a cached Stripe failure passes a new one.
  idempotencyKey?: string;
  locale: (typeof PAYMENT_LOCALES)[number];
  // Elements only: ask for the name (new buyers) or reuse a known buyer's email.
  collectContact?: boolean; customerEmail?: string;
  // Campaign of the order (utm_source, ad_id…), shown on the session and on the payment.
  metadata?: Record<string, string>;
  // Unix seconds. Stripe accepts 30 minutes to 24 hours after creation.
  expiresAt: number;
}) {
  const body = new URLSearchParams({
    mode: 'payment',
    ui_mode: input.elements ? 'elements' : 'embedded_page',
    locale: input.locale,
    return_url: input.returnUrl,
    client_reference_id: input.orderId,
    'metadata[orderId]': input.orderId,
    expires_at: String(input.expiresAt),
  });
  if (input.elements && input.collectContact !== false) {
    body.set('name_collection[individual][enabled]', 'true');
  }
  if (input.customerEmail) body.set('customer_email', input.customerEmail);
  for (const [name, value] of Object.entries(input.metadata ?? {})) {
    body.set(`metadata[${name}]`, value);
    // The Payments list and its exports read the payment's own metadata.
    body.set(`payment_intent_data[metadata][${name}]`, value);
  }
  input.lineItems.forEach((item, index) => {
    body.set(`line_items[${index}][quantity]`, '1');
    body.set(`line_items[${index}][price_data][currency]`, input.currency.toLowerCase());
    body.set(`line_items[${index}][price_data][unit_amount]`, String(stripeAmount(item.amount, input.currency)));
    body.set(`line_items[${index}][price_data][product_data][name]`, item.name);
  });
  const response = await fetch(`${API}/checkout/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Stripe-Version': API_VERSION,
      // A retry of the same order returns the same session instead of a new charge.
      'Idempotency-Key': input.idempotencyKey ?? `order-${input.orderId}`,
    },
    body,
  });
  const session = await response.json().catch(() => null);
  if (!response.ok || !session?.id || !session?.client_secret) {
    console.error('Stripe checkout session failed', response.status, session?.error?.type, session?.error?.code);
    return null;
  }
  // A replayed idempotency key returns the original session, with its original expiry.
  const expiresAt = (typeof session.expires_at === 'number' ? session.expires_at : input.expiresAt) * 1000;
  return { id: session.id as string, clientSecret: session.client_secret as string, expiresAt };
}

// What the store charged and what the buyer paid, read from the Checkout Session of a webhook.
// Stripe keeps the session in the currency it was created in and reports a buyer's own currency
// (Adaptive Pricing) under `presentment_details`. An endpoint on an API version before
// 2025-03-31 gets it the other way round: the session carries the buyer's currency, and the
// store's amounts come under `currency_conversion`.
export function sessionAmounts(session: any) {
  const amount = (value: unknown) => (typeof value === 'number' ? value : undefined);
  const code = (value: unknown) => (typeof value === 'string' ? value : undefined);
  const converted = session?.currency_conversion;
  if (code(converted?.source_currency)) {
    return { amountTotal: amount(converted.amount_total), currency: code(converted.source_currency), presentmentAmount: amount(session.amount_total), presentmentCurrency: code(session.currency) };
  }
  const local = session?.presentment_details;
  return { amountTotal: amount(session?.amount_total), currency: code(session?.currency), presentmentAmount: amount(local?.presentment_amount), presentmentCurrency: code(local?.presentment_currency) };
}

export function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
