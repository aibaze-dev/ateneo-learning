import { httpRouter } from 'convex/server';
import { ConvexError } from 'convex/values';
import Stripe from 'stripe';
import { Webhook } from 'standardwebhooks';
import { suppressionEvent } from './lib/resend';
import { registerStaticRoutes } from '@convex-dev/static-hosting';
import { components, internal } from './_generated/api';
import { authComponent, createAuth } from './auth';
import { httpAction } from './lib/functions';
import { paymentDeclined } from '../shared/checkout-session.js';
import { timingSafeEqual } from './lib/stripe';
import { issuePass } from './app_checkout';
import { FILE_ROUTE, MEDIA_ROUTE, storageUrl } from './lib/email_media';
import { MEDIA } from '../shared/media.js';
import { UNSUBSCRIBE_API_PATH } from './lib/email_templates';
import { CUSTOM_MAX_BYTES, CUSTOM_STORE_VIEW, CUSTOM_TOO_BIG, CUSTOM_UPLOAD_PATH, cleanCustomHtml, customPriceValues, customStorePage, validateCustomHtml } from '../shared/custom-landing.js';
import { CHECKOUT_COLOR_ERROR, CHECKOUT_COLOR_PATH, cleanCheckoutColor } from '../shared/checkout-content.js';
import { PRODUCT_IMPORT_PATH, PRODUCT_UPLOAD_URL_PATH, readImport } from '../shared/product-import.js';

const http = httpRouter();
authComponent.registerRoutes(http, createAuth, { cors: true });

http.route({
  path: '/api/landings/assets',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!uploadAllowed(request)) return json({ error: 'unauthorized' }, 401);
    const file = await request.blob();
    if (!file.size) return json({ error: 'empty_file' }, 400);
    const storageId = await ctx.storage.store(file);
    const url = await ctx.storage.getUrl(storageId);
    if (!url) return json({ error: 'url_unavailable' }, 500);
    return json({ storageId, url });
  }),
});

// The custom landing itself, sent as a file by the agent that built it (same token as its assets),
// so the HTML reaches the store byte for byte instead of being retyped in a chat. The store id is
// the last part of the path. It saves the draft only: an admin reviews and publishes it in the panel.
http.route({
  pathPrefix: CUSTOM_UPLOAD_PATH,
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!uploadAllowed(request)) return json({ error: 'unauthorized' }, 401);
    const storeId = lastSegment(request, CUSTOM_UPLOAD_PATH);
    if (!storeId) return json({ error: 'store_not_found' }, 404);
    const file = await request.arrayBuffer();
    if (file.byteLength > CUSTOM_MAX_BYTES) return json({ error: 'invalid_html', errors: [CUSTOM_TOO_BIG] }, 413);
    let text: string;
    // Bytes that are not UTF-8 would be stored as something else than the file.
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(file); } catch { return json({ error: 'invalid_html', errors: ['El archivo no está en UTF-8.'] }, 422); }
    const html = cleanCustomHtml(text);
    const errors = validateCustomHtml(html);
    if (errors.length) return json({ error: 'invalid_html', errors }, 422);
    const saved = await ctx.runMutation(internal.custom_landings.upload, { storeId, html });
    if (!saved) return json({ error: 'store_not_found' }, 404);
    // What was stored, for the sender to compare with its file.
    const stored = new TextEncoder().encode(html);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', stored));
    const sha256 = [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return json({ ok: true, status: 'draft', bytes: stored.length, sha256, ...saved });
  }),
});

// The same address read back, with the same token. As it is, the draft's file byte for byte: the
// next round of changes starts from what the store has, with no new export and no asset uploaded
// twice. With ?view=store, the page the buyer would see (prices, discount, sandboxed frame), to
// compare with the original. Sent as a download: it is the seller's HTML, never a page of this site.
http.route({
  pathPrefix: CUSTOM_UPLOAD_PATH,
  method: 'GET',
  handler: httpAction(async (ctx, request) => {
    if (!uploadAllowed(request)) return json({ error: 'unauthorized' }, 401);
    const storeId = lastSegment(request, CUSTOM_UPLOAD_PATH);
    const draft = storeId ? await ctx.runQuery(internal.custom_landings.draft, { storeId }) : null;
    if (!draft) return json({ error: 'store_not_found' }, 404);
    if (draft.html === null) return json({ error: 'no_draft' }, 404);
    const { html, language, title, ...prices } = draft;
    const asStore = new URL(request.url).searchParams.get('view') === CUSTOM_STORE_VIEW;
    return new Response(asStore ? customStorePage({ html, language, title, values: customPriceValues(prices) }) : html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' },
    });
  }),
});

// The color of an offer's checkout, sent by the agent that built its landing: { "color":
// "#rrggbb" }, or "" to go back to the default one. Same token as the uploads; the offer id is the
// last part of the path. It is saved in the checkout's draft: an admin publishes it in the panel.
http.route({
  pathPrefix: CHECKOUT_COLOR_PATH,
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!uploadAllowed(request)) return json({ error: 'unauthorized' }, 401);
    const offerId = lastSegment(request, CHECKOUT_COLOR_PATH);
    if (!offerId) return json({ error: 'offer_not_found' }, 404);
    let body: unknown = null;
    try { body = await request.json(); } catch { /* not JSON: refused below */ }
    const color = cleanCheckoutColor((body as { color?: unknown } | null)?.color);
    if (color === null) return json({ error: 'invalid_color', errors: [CHECKOUT_COLOR_ERROR] }, 422);
    const saved = await ctx.runMutation(internal.offer_checkout.uploadColor, { offerId, color });
    if (!saved) return json({ error: 'offer_not_found' }, 404);
    return json({ ok: true, status: 'draft', ...saved });
  }),
});

// The first load of an offer's products, by the seller's agent (shared/product-import.js). Each
// file goes straight to storage, like an upload of the panel: an HTTP action takes far less than
// the 100 MB a PDF may weigh. This only hands out the address for one file.
http.route({
  path: PRODUCT_UPLOAD_URL_PATH,
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!uploadAllowed(request)) return json({ error: 'unauthorized' }, 401);
    return json({ uploadUrl: await ctx.storage.generateUploadUrl() });
  }),
});

// The sheet with every product, each with the ids of its cover and its PDF. Same token; the
// store id is the last part of the path, and its market decides what the sheet does: the original
// one creates the products, any other adds its language to them. Unlike the landing and the
// color, there is no draft: all of it is saved or none (products.importMarket).
http.route({
  pathPrefix: PRODUCT_IMPORT_PATH,
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    if (!uploadAllowed(request)) return json({ error: 'unauthorized' }, 401);
    const storeId = lastSegment(request, PRODUCT_IMPORT_PATH);
    if (!storeId) return json({ error: 'store_not_found' }, 404);
    let body: unknown = null;
    try { body = await request.json(); } catch { /* not JSON: refused below */ }
    const sheet = readImport(body);
    if (sheet.errors) return json({ error: 'invalid_import', errors: sheet.errors }, 422);
    let result;
    try { result = await ctx.runMutation(internal.products.importMarket, { storeId, products: sheet.products }); }
    catch (error) {
      // A rule of the offer refused the products (a market that is selling, for instance).
      if (error instanceof ConvexError) return json({ error: 'invalid_import', errors: [String(error.data)] }, 422);
      throw error;
    }
    if (result.error) return json({ error: result.error }, 404);
    if (result.errors) return json({ error: 'invalid_import', errors: result.errors }, 422);
    return json({ ok: true, ...result });
  }),
});

// The «unsubscribe» button of mail clients (List-Unsubscribe-Post, RFC 8058): one POST, no page.
// The link a person opens is the store's /baja, which asks before doing it.
http.route({
  path: UNSUBSCRIBE_API_PATH,
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const done = await ctx.runMutation(internal.post_purchase_emails.oneClick, { id: new URL(request.url).searchParams.get('id') ?? '' });
    return json({ ok: done }, done ? 200 : 404);
  }),
});

http.route({
  path: '/api/resend/webhook',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    if (!secret) return new Response('Webhook not configured', { status: 503 });
    let event;
    try {
      const payload = new Webhook(secret).verify(new Uint8Array(await request.arrayBuffer()), {
        'webhook-id': request.headers.get('svix-id') ?? '',
        'webhook-timestamp': request.headers.get('svix-timestamp') ?? '',
        'webhook-signature': request.headers.get('svix-signature') ?? '',
      });
      event = suppressionEvent(payload);
    } catch {
      return new Response('Invalid signature or payload', { status: 400 });
    }
    if (event) await ctx.runMutation(internal.emails.recordSuppression, event);
    return new Response(null, { status: 200 });
  }),
});

// Verify the original body before processing payments or accepting a dispute.
http.route({
  path: '/api/stripe/webhook',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) return new Response('Webhook not configured', { status: 503 });
    const payload = await request.text();
    const signature = request.headers.get('stripe-signature');
    if (!signature) return new Response('Missing signature', { status: 400 });
    let event: Stripe.Event;
    try {
      // Convex uses asynchronous Web Crypto for HMAC.
      event = await Stripe.webhooks.constructEventAsync(payload, signature, secret, undefined, Stripe.createSubtleCryptoProvider());
    } catch {
      return new Response('Invalid signature or payload', { status: 400 });
    }
    if (typeof event?.id !== 'string' || typeof event?.type !== 'string' || !event.data?.object) {
      return new Response('Invalid payload', { status: 400 });
    }
    if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.updated' ||
        event.type === 'charge.dispute.closed' || event.type === 'radar.early_fraud_warning.created') {
      const objectId = event.data.object.id;
      if (!objectId || typeof event.livemode !== 'boolean') return new Response('Invalid risk event', { status: 400 });
      await ctx.runMutation(internal.disputes.receive, {
        objectId, type: event.type, eventId: event.id, live: event.livemode, foreign: !!event.account,
      });
      return new Response(null, { status: 200 });
    }
    if (event.type === 'charge.refunded' && event.account) return new Response(null, { status: 200 });
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const session = event.type.startsWith('checkout.session.') ? event.data.object as Stripe.Checkout.Session : undefined;
    const charge = event.type === 'charge.refunded' ? event.data.object : undefined;
    const failed = event.type === 'payment_intent.payment_failed' ? event.data.object : undefined;
    const attempt = failed?.status === 'requires_payment_method' ? failed : undefined;
    const error = attempt?.last_payment_error;
    const card = error?.code === 'card_declined' || error?.payment_method?.type === 'card';
    const intent = session?.payment_intent ?? charge?.payment_intent ?? attempt;
    await ctx.runMutation(internal.checkout.handleStripeEvent, {
      eventId: event.id,
      type: event.type,
      livemode: typeof event.livemode === 'boolean' ? event.livemode : undefined,
      sessionId: text(session?.id),
      orderId: text(session?.client_reference_id ?? attempt?.metadata?.orderId),
      failure: attempt ? (paymentDeclined(error) ? (card ? 'card_declined' : 'declined') : 'failed') : undefined,
      failedAt: attempt && typeof event.created === 'number' ? event.created * 1000 : undefined,
      paidEventAt: session?.payment_status === 'paid' && Number.isSafeInteger(event.created) ? event.created * 1000 : undefined,
      cartRevision: text(session?.metadata?.cartRevision),
      paymentStatus: text(session?.payment_status),
      paymentIntentId: typeof intent === 'string' ? intent : text(intent?.id),
      amountTotal: typeof session?.amount_total === 'number' ? session.amount_total : attempt?.amount,
      currency: text(session?.currency ?? charge?.currency ?? attempt?.currency),
      email: text(session?.customer_details?.email),
      name: text(session?.customer_details?.name),
      chargeId: text(charge?.id),
      refunded: charge ? charge.refunded === true : undefined,
      refundedAmount: typeof charge?.amount_refunded === 'number' ? charge.amount_refunded : undefined,
    });
    return new Response(null, { status: 200 });
  }),
});

// Server-to-server check: does this offer have a paid order for this buyer email, in any store? Answers only
// { exists: boolean }. It reveals whether an address is a customer, so it needs a key as a bearer
// token (keyRefusal); the email travels in the body, never in the URL.
http.route({
  path: '/api/orders/paid-exists',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const refusal = keyRefusal(request);
    if (refusal) return refusal;
    const body = await jsonBody(request);
    const buyer = lookupArgs(body);
    const { productId } = body;
    if (!buyer || (productId !== undefined && typeof productId !== 'string')) return json({ error: 'invalid_request' }, 400);
    return json({ exists: await ctx.runQuery(internal.orders.hasPaidOrder, { ...buyer, ...(productId !== undefined ? { productId } : {}) }) });
  }),
});

// The same question for the whole offer in one request, for an app that sells its sections apart:
// every product that buyer has access to, and the ones they can buy from the app today with what
// each would cost them (app_checkout.ts). Same key, same body and same refusals. Only product
// ids and those prices leave: no order or buyer data.
http.route({
  path: '/api/orders/owned-products',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const refusal = keyRefusal(request);
    if (refusal) return refusal;
    const body = await jsonBody(request);
    const buyer = lookupArgs(body);
    if (!buyer) return json({ error: 'invalid_request' }, 400);
    return json(await ctx.runQuery(internal.app_checkout.buyerProducts, buyer));
  }),
});

// A pass for that buyer to pay one more product of the offer: the address of the payment page,
// for the app to send them to. It opens an order and a Stripe session. Someone who already has
// the product is told so instead.
const REFUSAL_STATUS = { not_configured: 503, not_eligible: 403, not_available: 409, pending_review: 409, currency_unavailable: 409 };
http.route({
  path: '/api/apps/checkout',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const refusal = keyRefusal(request);
    if (refusal) return refusal;
    const body = await jsonBody(request);
    const buyer = lookupArgs(body);
    const { productId } = body;
    if (!buyer || typeof productId !== 'string' || !productId) return json({ error: 'invalid_request' }, 400);
    try {
      const issued = await issuePass(ctx, { ...buyer, productId });
      return 'refusal' in issued ? json({ error: issued.refusal }, REFUSAL_STATUS[issued.refusal]) : json(issued);
    } catch (error) {
      // Only the kind of failure is logged: an error can carry the arguments, and with them the pass.
      console.error('App checkout pass failed', error instanceof Error ? error.name : 'unknown');
      return json({ error: 'unavailable' }, 500);
    }
  }),
});

// Stored images under the site's own domain, for emails (lib/email_media.ts). Only images: any
// other stored file answers 404, so nothing uploaded can run as a page on this origin.
http.route({
  pathPrefix: MEDIA_ROUTE,
  method: 'GET',
  handler: httpAction(async (_ctx, request) => {
    const source = storageUrl(new URL(request.url).pathname.slice(MEDIA_ROUTE.length));
    if (!source) return new Response(null, { status: 404 });
    let file: Response;
    try { file = await fetch(source); } catch { return new Response(null, { status: 502 }); }
    const type = (file.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!file.ok || !MEDIA.image.types.includes(type)) return new Response(null, { status: 404 });
    // A stored file never changes, so mail proxies and browsers can keep it.
    return new Response(await file.blob(), {
      headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  }),
});

// Download links of the delivery email under the site's own domain. The file itself stays on
// the Convex host: only this deployment's stored files are reachable, so it is not an open redirect.
http.route({
  pathPrefix: FILE_ROUTE,
  method: 'GET',
  handler: httpAction(async (_ctx, request) => {
    const source = storageUrl(new URL(request.url).pathname.slice(FILE_ROUTE.length));
    if (!source) return new Response(null, { status: 404 });
    return new Response(null, { status: 302, headers: { Location: source, 'Cache-Control': 'no-store' } });
  }),
});

// The deployment's upload token as a bearer; without one configured, nothing is accepted.
// The id an upload's address ends with: a store's (custom landing, product import) or an offer's
// (checkout color).
function lastSegment(request: Request, prefix: string) {
  const id = new URL(request.url).pathname.slice(prefix.length);
  return id && !id.includes('/') ? id : null;
}

function uploadAllowed(request: Request) {
  const expected = process.env.UPLOAD_TOKEN;
  const token = /^Bearer (.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  return Boolean(expected && token && timingSafeEqual(token, expected));
}

// The one check of every route an app's backend calls: the deployment's key
// (ORDER_LOOKUP_API_KEY) as a bearer token, good for any offer. Answers the refusal, or null for
// the good key: 503 without a key configured, 401 for any other token.
function keyRefusal(request: Request) {
  const key = process.env.ORDER_LOOKUP_API_KEY;
  if (!key) return json({ error: 'not_configured' }, 503);
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  return timingSafeEqual(token, key) ? null : json({ error: 'unauthorized' }, 401);
}

// The body of those routes, read once the key is good. Anything that is not a JSON object reads
// as an empty one, which no route takes as a valid request.
async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown = null;
  try { body = await request.json(); } catch { /* not JSON: refused by the route */ }
  return body && typeof body === 'object' ? body as Record<string, unknown> : {};
}

// The offer and the buyer's email a lookup names, or null when the body lacks either.
function lookupArgs({ offerId, email }: Record<string, unknown>) {
  return typeof offerId === 'string' && typeof email === 'string' && offerId && email && email.length <= 320 ? { offerId, email } : null;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// Register additional HTTP actions explicitly under /api before this catch-all.
registerStaticRoutes(http, components.staticHosting);
export default http;
