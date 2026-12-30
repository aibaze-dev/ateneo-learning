import { v, type Infer } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalAction, internalMutation, internalQuery, type Doc, type QueryCtx } from './lib/functions';
import { postOrderStage, quickPostPurchaseQuote, type PostPurchaseStage } from './lib/post_purchase';
import { attachedCard, detachCard, savedCard, sessionOutcome, timingSafeEqual } from './lib/stripe';
import { alertCardCleanup } from './discord';

// The one switch, the same in every environment. It only gates what STARTS a quick payment
// (saving the card, handing out the visit, showing and authorizing it). Whatever finishes one
// (cleanup, a payment in flight, the guard on the ordinary form) follows the saved record instead,
// so turning the switch off never strands a card or a charge.
export const oneClickEnabled = () => process.env.POST_PURCHASE_ONE_CLICK === 'true';
// Bump it whenever the words of src/storefront/CardConsent.jsx change: a consent given to other words does not count.
export const CONSENT_VERSION = 'stripe-remember-v3';
const CONFIRM_GRACE_MS = 60_000;
const CLEANUP_ATTEMPTS = 8;
export const quote = v.object({
  productId: v.id('products'), stage: v.union(v.literal('offer'), v.literal('downsell')),
  currency: v.string(), total: v.number(),
});
const proof = { parentSessionId: v.string(), visit: v.string() };
const verification = { ...proof, displayed: v.optional(quote), childSessionId: v.optional(v.string()) };

const verificationArgs = v.object(verification);

const bySession = (ctx: QueryCtx, id: string) =>
  ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', id)).first();

function parentCart(tx: Doc<'transactions'>) {
  return { sessionId: tx.stripeCheckoutSessionId!, orderId: tx.orderId, intentId: tx.stripePaymentIntentId!,
    revision: tx.cartRevision, currency: tx.currency, total: tx.amount };
}

export async function eligible(ctx: QueryCtx, args: Infer<typeof verificationArgs>) {
  if (!oneClickEnabled()) return null;
  const tx = await bySession(ctx, args.parentSessionId);
  if (!tx?.cardVisit || !tx.cardConsent?.granted || tx.cardConsent.version !== CONSENT_VERSION ||
      !tx.stripePaymentIntentId) return null;
  const child = args.childSessionId ? await bySession(ctx, args.childSessionId) : null;
  if (args.childSessionId) {
    if (!child || !args.displayed || child.status !== 'pending' || !child.stripeSessionExpiresAt ||
        child.stripeSessionExpiresAt <= Date.now()) return null;
    const order = await ctx.db.get(child.orderId);
    if (!order?.quickCheckout || order.status !== 'pending' || order.parentOrderId !== tx.orderId ||
        order.items[0]?.productId !== args.displayed.productId || order.currency !== args.displayed.currency ||
        order.total !== args.displayed.total || postOrderStage(order) !== args.displayed.stage) return null;
  }
  const result = await quickPostPurchaseQuote(ctx, {
    orderId: tx.orderId, paymentIntentId: tx.stripePaymentIntentId,
    visit: tx.cardVisit, consentVersion: tx.cardConsent.version,
  }, args.visit, args.parentSessionId, args.displayed, child?._creationTime);
  if (!result || result.state === 'changed') return null;
  return { ...result, cart: parentCart(tx), childId: child?._id };
}

export const inspect = internalQuery({ args: verification, handler: eligible });

// What the page may show before any payment starts. The stated types also keep these actions
// out of the circle of a module that calls its own internal functions.
type CardPreview = {
  quote: { productId: Doc<'products'>['_id']; stage: PostPurchaseStage; currency: string; total: number };
  expiresAt: number; brand: string; last4: string;
};

export const preview = action({
  args: proof,
  handler: async (ctx, args): Promise<CardPreview | null> => {
    const view = await ctx.runQuery(internal.quick_checkout.inspect, args);
    if (!view) return null;
    const card = await savedCard(process.env.STRIPE_SECRET_KEY!, view.cart);
    if (!card || Date.now() >= view.expiresAt) return null;
    return { quote: view.quote, expiresAt: view.expiresAt, brand: card.brand, last4: card.last4 };
  },
});

const issued = { ...proof, displayed: quote, childSessionId: v.string() };
export const markConfirm = internalMutation({
  args: issued,
  handler: async (ctx, args) => {
    const current = await eligible(ctx, args);
    if (!current?.childId) return false;
    await ctx.db.patch(current.childId, { quickConfirmAt: Date.now() });
    return true;
  },
});

// Recheck the price AFTER Stripe.js has loaded. Never release the method on a preview.
export const authorize = action({
  args: issued,
  handler: async (ctx, args): Promise<string | null> => {
    const view = await ctx.runQuery(internal.quick_checkout.inspect, args);
    if (!view) return null;
    const card = await savedCard(process.env.STRIPE_SECRET_KEY!, view.cart);
    if (!card || !await ctx.runMutation(internal.quick_checkout.markConfirm, args)) return null;
    return card.method;
  },
});

async function children(ctx: QueryCtx, parent: Doc<'transactions'>) {
  const orders = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', parent.orderId)).collect();
  const sessions: Doc<'transactions'>[] = [];
  for (const order of orders) {
    if (!order.quickCheckout || order.status !== 'pending') continue;
    const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
    if (tx?.status === 'pending') sessions.push(tx);
  }
  return sessions;
}

// Read in the same mutation as the spin. A different tab can already be in 3DS.
export async function quickConfirmationPending(ctx: QueryCtx, parent: Doc<'transactions'>) {
  return Boolean(parent.cardVisit) && (await children(ctx, parent)).some(tx => tx.quickConfirmAt !== undefined);
}

function abandoned(tx: Doc<'transactions'>) {
  return tx.quickConfirmAt !== undefined && Date.now() - tx.quickConfirmAt >= CONFIRM_GRACE_MS;
}

export const unresolved = internalQuery({
  args: { parentSessionId: v.string() },
  handler: async (ctx, args) => {
    const parent = await bySession(ctx, args.parentSessionId);
    if (!parent?.cardVisit) return [];
    const order = await ctx.db.get(parent.orderId);
    const pending = [];
    for (const tx of await children(ctx, parent)) {
      if (!tx.stripeCheckoutSessionId) continue;
      // A spin can make an already issued full-price session obsolete. Retire
      // it before handing out a discounted checkout, even if the UI was closed.
      const child = await ctx.db.get(tx.orderId);
      const superseded = order?.postSpunAt !== undefined && !child?.downsell;
      // An authorized session that never received a payment attempt (the tab closed first)
      // must not lock the offer until it expires. A minute covers a confirmation in flight.
      if (tx.quickConfirmAt || superseded) pending.push({ cart: parentCart(tx), retireEmpty: superseded || abandoned(tx) });
    }
    return pending;
  },
});

export const resultState = internalQuery({
  args: { ...proof, childSessionId: v.string() },
  handler: async (ctx, { parentSessionId, visit, childSessionId }) => {
    const parent = await bySession(ctx, parentSessionId);
    if (!parent?.cardVisit || !timingSafeEqual(parent.cardVisit, visit)) return null;
    const child = await bySession(ctx, childSessionId);
    if (!child) return null;
    const order = await ctx.db.get(child.orderId);
    if (!order?.quickCheckout || order.parentOrderId !== parent.orderId) return null;
    return { status: child.status, cart: parentCart(child), retireEmpty: child.quickConfirmAt === undefined || abandoned(child) };
  },
});

export const outcome = action({
  args: { ...proof, childSessionId: v.string() },
  handler: async (ctx, args): Promise<'pending' | 'retry' | 'paid'> => {
    // Finishing never depends on the switch: turning it off must not strand a payment in flight.
    const result = await ctx.runQuery(internal.quick_checkout.resultState, args);
    if (!result) return 'pending';
    if (result.status === 'expired' || result.status === 'failed') return 'retry';
    if (result.status !== 'pending') return 'paid';
    return sessionOutcome(process.env.STRIPE_SECRET_KEY!, result.cart, result.retireEmpty);
  },
});

export const cleanupState = internalQuery({
  args: { id: v.id('transactions') },
  handler: async (ctx, { id }) => {
    const tx = await ctx.db.get(id);
    if (!tx?.cardVisit || !tx.stripePaymentIntentId) return null;
    return { cart: parentCart(tx), pending: (await children(ctx, tx)).map(child => ({
      // An accepted request can cross the deadline while Stripe is still creating the session.
      cart: child.stripeCheckoutSessionId ? parentCart(child) : null, expiresAt: child.stripeSessionExpiresAt!,
    })) };
  },
});

export const forget = internalMutation({
  args: { id: v.id('transactions') },
  handler: async (ctx, { id }) => ctx.db.patch(id, { cardVisit: undefined }),
});

// The parent creates a new Stripe Customer. Only detach the card on that specific
// payment, after the last issued child session (including a challenge) is resolved.
export const cleanup = internalAction({
  args: { id: v.id('transactions'), attempt: v.optional(v.number()) },
  handler: async (ctx, { id, attempt = 0 }): Promise<void> => {
    const key = process.env.STRIPE_SECRET_KEY;
    const state = await ctx.runQuery(internal.quick_checkout.cleanupState, { id });
    if (!state) return;
    const closeAt = Math.max(0, ...state.pending.map((item: { expiresAt: number }) => item.expiresAt));
    if (closeAt > Date.now()) {
      await ctx.scheduler.runAt(closeAt + 1000, internal.quick_checkout.cleanup, { id });
      return;
    }
    try {
      if (!key) throw new Error('Missing Stripe secret key');
      for (const child of state.pending) {
        if (child.cart && await sessionOutcome(key, child.cart) === 'pending') throw new Error('Payment still pending');
      }
      const method = await attachedCard(key, state.cart);
      if (method) await detachCard(key, method);
      await ctx.runMutation(internal.quick_checkout.forget, { id });
    } catch (error) {
      console.error('Card cleanup failed', attempt, error instanceof Error ? error.message : 'unknown');
      if (attempt >= CLEANUP_ATTEMPTS) {
        // The window already closed on the server; the owner detaches this one by hand.
        await alertCardCleanup(state.cart.orderId, state.cart.intentId);
        throw new Error('Saved card needs review');
      }
      await ctx.scheduler.runAfter(60_000 * 2 ** attempt, internal.quick_checkout.cleanup, { id, attempt: attempt + 1 });
    }
  },
});
