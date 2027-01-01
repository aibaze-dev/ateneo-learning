// Minimal Stripe REST client. It relies only on fetch and Web Crypto, both available in
// the Convex runtime, and pins the API version these parameters were written against.
import type { PAYMENT_LOCALES } from '../../shared/languages.js';

import { paymentDeclined, sessionEnded } from '../../shared/checkout-session.js';
import { stripeAmount } from '../../shared/currencies.js';

const API = 'https://api.stripe.com/v1';
export const API_VERSION = '2026-10-28.endive';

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

// Saving a card must never cost the sale. These answers are definitive: Stripe created nothing
// (a refused parameter, a key without the permission, a missing customer), so one plain request
// may follow. Anything else stays ambiguous and never opens a second session.
const SAVE_REFUSED = [400, 403, 404];
export const CARD_SAVE_REJECTED = Symbol('card_save_rejected');

export async function createEmbeddedCheckoutSession(secretKey: string, input: {
  orderId: string; currency: string; lineItems: LineItem[]; returnUrl: string; elements?: boolean;
  // Defaults to one key per order; a retry after a cached Stripe failure passes a new one.
  idempotencyKey?: string;
  locale: (typeof PAYMENT_LOCALES)[number];
  // Name collection is independent of passing an existing buyer's email.
  collectName: boolean; customerEmail?: string; saveCard?: boolean; customer?: string;
  // Campaign of the order (utm_source, ad_id…), shown on the session and on the payment.
  metadata?: Record<string, string>;
  // Unix seconds. Stripe accepts 30 minutes to 24 hours after creation.
  expiresAt: number;
  // Only what confirms at once: cards (their wallets included) and Link, which Stripe shows
  // when it sees fit. Nothing that confirms days later.
  instantOnly?: boolean;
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
  if (input.saveCard || input.customer) {
    if (!input.elements) throw new Error('Elements session required');
    if (input.customer) {
      body.set('customer', input.customer);
    } else {
      body.set('customer_creation', 'always');
      body.set('saved_payment_method_options[payment_method_save]', 'enabled');
    }
  }
  if (input.customer || input.instantOnly) body.set('allowed_payment_method_types[0]', 'card');
  if (input.instantOnly && !input.customer) body.set('allowed_payment_method_types[1]', 'link');
  if (!input.customer && input.customerEmail) body.set('customer_email', input.customerEmail);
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
    const { status } = response;
    if (input.saveCard && SAVE_REFUSED.includes(status) && session?.error?.type !== 'idempotency_error') {
      console.error('Stripe rejected card saving', status, session?.error?.param);
      return CARD_SAVE_REJECTED;
    }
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

type OrderCart = SessionCart & { orderId: string };
async function readSession(key: string, sessionId: string, expand: string) {
  const response = await fetch(sessionUrl(sessionId) + '?expand[]=' + expand, {
    headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': API_VERSION },
  });
  // The status tells a missing key permission (403) from an outage in the logs.
  if (!response.ok) throw new Error(`Payment status unavailable (${response.status})`);
  return response.json();
}

async function matchingSession(key: string, cart: OrderCart, expand: string) {
  const session = await readSession(key, cart.sessionId, expand);
  if (session?.id !== cart.sessionId || session.mode !== 'payment' ||
      session.ui_mode !== 'elements' || session.client_reference_id !== cart.orderId ||
      session.metadata?.cartRevision !== cart.revision || session.currency !== cart.currency.toLowerCase() ||
      session.amount_total !== stripeAmount(cart.total, cart.currency)) return null;
  return session;
}

// For charging: only the method used by this exact payment, never the customer's first/default card.
export async function savedCard(key: string, cart: OrderCart & { intentId: string }) {
  const session = await matchingSession(key, cart, 'payment_intent.payment_method');
  const intent = session?.payment_intent;
  const method = intent?.payment_method;
  if (!session || session.status !== 'complete' || session.payment_status !== 'paid' ||
      !session.customer?.startsWith('cus_') || session.saved_payment_method_options?.payment_method_save !== 'enabled' ||
      intent?.id !== cart.intentId || intent.status !== 'succeeded' ||
      intent.metadata?.orderId !== cart.orderId || intent.customer !== session.customer ||
      intent.amount_received !== session.amount_total || intent.currency !== session.currency ||
      method?.type !== 'card' || method.customer !== session.customer ||
      !method.id?.startsWith('pm_') || !method.card?.brand || method.card.wallet || !/^\d{4}$/.test(method.card.last4)) return null;
  return { customer: session.customer as string, method: method.id as string,
    brand: method.card.brand as string, last4: method.card.last4 as string };
}

// For the cleanup alone: is the card of this exact payment still attached to a customer?
// «Not attached» and «could not tell» are different answers. The second one throws, so the
// cleanup retries and alerts instead of forgetting a card that may still be saved.
export async function attachedCard(key: string, cart: { sessionId: string; intentId: string }) {
  const session = await readSession(key, cart.sessionId, 'payment_intent.payment_method');
  const intent = session?.payment_intent;
  const method = intent?.payment_method;
  if (session?.id !== cart.sessionId || intent?.id !== cart.intentId ||
      !method?.id?.startsWith('pm_') || typeof method.type !== 'string' || !method.type) {
    throw new Error('Saved card could not be verified');
  }
  if (method.type !== 'card' || method.customer === null) return null;
  if (!session.customer?.startsWith('cus_') || intent.customer !== session.customer || method.customer !== session.customer) {
    throw new Error('Saved card customer could not be verified');
  }
  return method.id as string;
}

export async function detachCard(key: string, method: string) {
  const response = await fetch(`${API}/payment_methods/${encodeURIComponent(method)}/detach`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': API_VERSION,
      'Idempotency-Key': 'detach-' + method },
  });
  if (!response.ok) throw new Error(`Temporary card cleanup failed (${response.status})`);
}

// An ambiguous confirmation can only return to the form once the previous
// session is definitively unpaid. An open challenge remains with Stripe.
export async function sessionOutcome(key: string, cart: OrderCart, retireEmpty = true) {
  const session = await matchingSession(key, cart, 'payment_intent');
  if (!session) return 'pending';
  if (session.payment_status === 'paid') return 'paid';
  if (session.payment_status !== 'unpaid') return 'pending';
  const intent = session.payment_intent;
  if (intent && (intent.amount_received !== 0 || intent.metadata?.orderId !== cart.orderId ||
      !['requires_payment_method', 'canceled'].includes(intent.status))) return 'pending';
  if (session.status === 'expired') return 'retry';
  if (!intent && !retireEmpty) return 'pending';
  return session.status === 'open' && await expireLegacyCheckout(key, session.id) ? 'retry' : 'pending';
}
