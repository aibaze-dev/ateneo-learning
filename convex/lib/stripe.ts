// Minimal Stripe REST client. It relies only on fetch and Web Crypto, both available in
// the Convex runtime, and pins the API version these parameters were written against.
import type { PAYMENT_LOCALES } from '../../shared/languages.js';

import { paymentDeclined, sessionEnded } from '../../shared/checkout-session.js';
import { stripeAmount } from '../../shared/currencies.js';

const API = 'https://api.stripe.com/v1';
const API_VERSION = '2026-10-28.endive';

export type LineItem = { name: string; amount: number };

function setLineItems(body: URLSearchParams, items: LineItem[], currency: string) {
  items.forEach((item, index) => {
    body.set(`line_items[${index}][quantity]`, '1');
    body.set(`line_items[${index}][price_data][currency]`, currency.toLowerCase());
    body.set(`line_items[${index}][price_data][unit_amount]`, String(stripeAmount(item.amount, currency)));
    body.set(`line_items[${index}][price_data][product_data][name]`, item.name);
  });
}

type SessionCart = { sessionId: string; revision?: string; currency: string; total: number };
const sessionUrl = (id: string) => `${API}/checkout/sessions/${encodeURIComponent(id)}`;

async function verifiedCart(response: Response, cart: SessionCart) {
  const session = await response.json().catch(() => null);
  if (!response.ok || session?.id !== cart.sessionId || session.status !== 'open' ||
      session.metadata?.cartRevision !== cart.revision || session.currency !== cart.currency.toLowerCase() ||
      session.amount_total !== stripeAmount(cart.total, cart.currency)) return null;
  return session;
}

// A decline does not close Checkout. Recheck both the open session and the
// failed intent before offering another payment, even on a Resend retry.
export async function stillDeclined(orderId: string, sessionId: string, intentId: string) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const read = async (url: string) => {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': API_VERSION } });
    if (!response.ok) throw new Error('Stripe status unavailable');
    return response.json();
  };
  try {
    const [session, intent] = await Promise.all([
      read(sessionUrl(sessionId)), read(`${API}/payment_intents/${encodeURIComponent(intentId)}`),
    ]);
    return session.id === sessionId && session.client_reference_id === orderId &&
      session.status === 'open' && session.payment_status === 'unpaid' &&
      (!session.payment_intent || session.payment_intent === intentId) &&
      intent.id === intentId && intent.metadata?.orderId === orderId &&
      intent.status === 'requires_payment_method' && paymentDeclined(intent.last_payment_error);
  } catch {
    return null;
  }
}

// Retrieve linked sessions by ID. Prices or creation metadata may have changed since the original POST.
export async function readCheckoutCart(secretKey: string, cart: SessionCart) {
  const response = await fetch(sessionUrl(cart.sessionId), {
    method: 'GET', headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': API_VERSION },
  });
  return verifiedCart(response, cart);
}

export function requiresIndividualName(session: { name_collection?: { individual?: { enabled: boolean; optional?: boolean } } }) {
  const individual = session.name_collection?.individual;
  return individual?.enabled === true && !individual.optional;
}

// A restored cart from an older browser may still require a name. Retire that
// exact session first: if confirmation raced us, a replacement must not open.
export async function expireLegacyCheckout(secretKey: string, sessionId: string) {
  const response = await fetch(sessionUrl(sessionId) + '/expire', {
    method: 'POST', headers: {
      Authorization: `Bearer ${secretKey}`, 'Stripe-Version': API_VERSION,
      'Idempotency-Key': `expire-${sessionId}`,
    },
  });
  const session = await response.json().catch(() => null);
  return response.ok && session?.id === sessionId && session.status === 'expired' && session.payment_status === 'unpaid';
}

// A redirect can return while authorization is still outstanding. Inspect the
// intent attached to this exact session, never one supplied by the browser.
export async function retryableCheckout(secretKey: string, cart: SessionCart & { orderId: string }) {
  const response = await fetch(sessionUrl(cart.sessionId) + '?expand[]=payment_intent', {
    method: 'GET', headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': API_VERSION },
  });
  const session = await verifiedCart(response, cart);
  const intent = session?.payment_intent;
  if (!session?.client_secret || session.mode !== 'payment' || session.ui_mode !== 'elements' ||
      session.client_reference_id !== cart.orderId || session.payment_status !== 'unpaid' ||
      !Number.isFinite(session.expires_at) || sessionEnded(session.expires_at * 1000) ||
      !intent?.id || intent.status !== 'requires_payment_method' || intent.amount_received !== 0 ||
      intent.metadata?.orderId !== cart.orderId || intent.currency !== session.currency ||
      intent.amount !== session.amount_total) return null;
  return { clientSecret: session.client_secret as string, intentId: intent.id as string, requireName: requiresIndividualName(session) };
}

// Replace the entire cart on the open Elements session, keeping its Payment Element mounted.
export async function updateCheckoutItems(secretKey: string, cart: Required<SessionCart>, items: LineItem[]) {
  const body = new URLSearchParams({ 'metadata[cartRevision]': cart.revision });
  setLineItems(body, items, cart.currency);
  const response = await fetch(sessionUrl(cart.sessionId), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`, 'Stripe-Version': API_VERSION,
      'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `extras-${cart.revision}`,
    },
    body,
  }).catch(() => null);
  // A lost response does not mean the update was lost. Only trust the exact revision.
  if (!response || response.status >= 500) return Boolean(await readCheckoutCart(secretKey, cart));
  return Boolean(await verifiedCart(response, cart));
}

export async function createEmbeddedCheckoutSession(secretKey: string, input: {
  orderId: string; currency: string; lineItems: LineItem[]; returnUrl: string; elements?: boolean;
  // Defaults to one key per order; a retry after a cached Stripe failure passes a new one.
  idempotencyKey?: string;
  locale: (typeof PAYMENT_LOCALES)[number];
  // Name collection is independent of passing an existing buyer's email.
  collectName: boolean; customerEmail?: string;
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
    'payment_intent_data[metadata][orderId]': input.orderId,
    expires_at: String(input.expiresAt),
    // The order already is in the buyer's currency, at the store's own price: Stripe converts nothing.
    'adaptive_pricing[enabled]': 'false',
  });
  if (input.elements && input.collectName) {
    body.set('name_collection[individual][enabled]', 'true');
  }
  if (input.customerEmail) body.set('customer_email', input.customerEmail);
  for (const [name, value] of Object.entries(input.metadata ?? {})) {
    body.set(`metadata[${name}]`, value);
    // The Payments list and its exports read the payment's own metadata.
    body.set(`payment_intent_data[metadata][${name}]`, value);
  }
  setLineItems(body, input.lineItems, input.currency);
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
  return { id: session.id as string, clientSecret: session.client_secret as string, expiresAt, requireName: requiresIndividualName(session) };
}

// The currencies Stripe charges this account's customers in (its country's presentment
// currencies), uppercase. Two read-only requests; only the codes are returned, never the account.
export async function readChargeableCurrencies(secretKey: string): Promise<string[]> {
  const read = async (path: string) => {
    const response = await fetch(API + path, { headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': API_VERSION } });
    if (!response.ok) throw new Error(`Stripe answered ${response.status}`);
    return response.json();
  };
  const { country } = await read('/account');
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country)) throw new Error('Stripe sent no account country');
  const spec = await read(`/country_specs/${country}`);
  if (spec?.id !== country || !Array.isArray(spec.supported_payment_currencies)) throw new Error('Stripe sent no currency list');
  return [...new Set<string>(spec.supported_payment_currencies.filter((code: unknown): code is string => typeof code === 'string' && /^[a-zA-Z]{3}$/.test(code)).map((code: string) => code.toUpperCase()))];
}

export function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
