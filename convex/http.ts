import { httpRouter } from 'convex/server';
import Stripe from 'stripe';
import { registerStaticRoutes } from '@convex-dev/static-hosting';
import { components, internal } from './_generated/api';
import { authComponent, createAuth } from './auth';
import { httpAction } from './lib/functions';
import { timingSafeEqual } from './lib/stripe';
import { FILE_ROUTE, MEDIA_ROUTE, storageUrl } from './lib/email_media';
import { MEDIA } from '../shared/media.js';

const http = httpRouter();
authComponent.registerRoutes(http, createAuth, { cors: true });

http.route({
  path: '/api/landings/assets',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const expected = process.env.UPLOAD_TOKEN;
    const token = /^Bearer (.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!expected || !token || !timingSafeEqual(token, expected)) {
      return json({ error: 'unauthorized' }, 401);
    }
    const file = await request.blob();
    if (!file.size) return json({ error: 'empty_file' }, 400);
    const storageId = await ctx.storage.store(file);
    const url = await ctx.storage.getUrl(storageId);
    if (!url) return json({ error: 'url_unavailable' }, 500);
    return json({ storageId, url });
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
    if (event.type === 'charge.dispute.created') {
      const { id: disputeId, status } = event.data.object;
      if (!disputeId || !status) return new Response('Invalid dispute', { status: 400 });
      if (status !== 'needs_response') {
        console.info('Skipping Stripe dispute', { eventId: event.id, disputeId, status });
        return new Response(null, { status: 200 });
      }
      const key = process.env.STRIPE_SECRET_KEY;
      if (!key) {
        console.error('Missing STRIPE_SECRET_KEY for dispute', { eventId: event.id, disputeId });
        return new Response('Dispute handling not configured', { status: 503 });
      }
      try {
        const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });
        // Stripe may redeliver this snapshot days after the dispute was resolved.
        const current = await stripe.disputes.retrieve(disputeId);
        if (current.status === 'needs_response') {
          const closed = await stripe.disputes.close(disputeId, {}, { idempotencyKey: `accept-dispute-${disputeId}` });
          console.info('Accepted Stripe dispute', { eventId: event.id, disputeId, status: closed.status });
        } else {
          console.info('Stripe dispute already handled', { eventId: event.id, disputeId, status: current.status });
        }
      } catch (error) {
        console.error('Failed to accept Stripe dispute', {
          eventId: event.id, disputeId, message: error instanceof Error ? error.message : String(error),
        });
        return new Response('Dispute processing failed', { status: 502 });
      }
      return new Response(null, { status: 200 });
    }
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const session = event.type.startsWith('checkout.session.') ? event.data.object as Stripe.Checkout.Session : undefined;
    const charge = event.type === 'charge.refunded' ? event.data.object : undefined;
    await ctx.runMutation(internal.checkout.handleStripeEvent, {
      eventId: event.id,
      type: event.type,
      sessionId: text(session?.id),
      orderId: text(session?.client_reference_id),
      paymentStatus: text(session?.payment_status),
      paymentIntentId: text(session?.payment_intent ?? charge?.payment_intent),
      amountTotal: typeof session?.amount_total === 'number' ? session.amount_total : undefined,
      currency: text(session?.currency ?? charge?.currency),
      email: text(session?.customer_details?.email),
      name: text(session?.customer_details?.name),
      refunded: charge ? charge.refunded === true : undefined,
    });
    return new Response(null, { status: 200 });
  }),
});

// Server-to-server check: does this offer have a paid order for this buyer email, in any store? Answers only
// { exists: boolean }. It reveals whether an address is a customer, so it needs the shared key
// (ORDER_LOOKUP_API_KEY) as a bearer token; the email travels in the body, never in the URL.
http.route({
  path: '/api/orders/paid-exists',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const key = process.env.ORDER_LOOKUP_API_KEY;
    if (!key) return json({ error: 'not_configured' }, 503);
    const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
    if (!timingSafeEqual(token, key)) return json({ error: 'unauthorized' }, 401);
    let body: { offerId?: unknown; email?: unknown; productId?: unknown } | null;
    try { body = await request.json(); } catch { body = null; }
    const { offerId, email, productId } = body ?? {};
    if (typeof offerId !== 'string' || typeof email !== 'string' || !offerId || !email || email.length > 320 || (productId !== undefined && typeof productId !== 'string')) {
      return json({ error: 'invalid_request' }, 400);
    }
    return json({ exists: await ctx.runQuery(internal.orders.hasPaidOrder, { offerId, email, ...(productId !== undefined ? { productId } : {}) }) });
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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// Register additional HTTP actions explicitly under /api before this catch-all.
registerStaticRoutes(http, components.staticHosting);
export default http;
