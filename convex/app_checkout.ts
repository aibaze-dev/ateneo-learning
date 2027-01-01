import { v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation, internalQuery, mutation, query, type Doc, type Id, type QueryCtx } from './lib/functions';
import { liveAttempt, openOrder, openSession, reopen, sameCharge, stripeSettings, type OpenOrder } from './checkout';
import { lookupBuyer } from './orders';
import { chargeFor } from './fx';
import { accessOrders, ownedProductIds, takenProducts } from './lib/deliveries';
import { currentPostPurchase, postOrderStage, type PostPurchaseStage } from './lib/post_purchase';
import { buildExtraOrder, loadProducts } from './lib/pricing';
import { purchaseContent } from './lib/purchase';
import { liveSale, offerProducts, publicStoreName, withRole, type Sale } from './lib/sale';
import { readCheckoutCart, requiresIndividualName, retryableCheckout } from './lib/stripe';
import { APP_CHECKOUT_PATH, APP_RETURN_PATH, appAddress } from '../shared/app-checkout.js';
import { purchasePresentation } from '../shared/checkout-content.js';
import { sessionDeadline, sessionEnded } from '../shared/checkout-session.js';
import { majorAmount } from '../shared/currencies.js';
import { compareAtPrice, localAmount } from '../shared/local-prices.js';
import { postPurchaseStage } from '../shared/post-purchase.js';
import { storeProductCopy, storeProductCover } from '../shared/product-copy.js';

// Selling from the offer's app. Someone who bought an offer whose main product is an app can buy,
// from inside that app and one at a time, what their market sells apart: its extras and its
// post-purchase product. The app's backend asks for a pass (convex/http.ts) and sends the buyer to
// a payment page of this site; the order is a child of their first purchase marked `fromApp`,
// paid and delivered like any other.

// Why a buyer cannot be sold a product from the app. The first is about the deployment and the
// second about the buyer, so they hold for every product; the rest are about one product.
type Refusal = 'not_configured' | 'not_eligible' | 'not_available' | 'pending_review' | 'currency_unavailable';
type Buyer = NonNullable<ReturnType<typeof lookupBuyer>>;
// What a product would be charged today: the market that sells it, and the order as that market
// lists it and as this buyer pays it. `stage` is the post-purchase price they unlocked, for that
// product alone.
type Quote = { store: Sale; listed: ReturnType<typeof buildExtraOrder>; charge: Awaited<ReturnType<typeof chargeFor>>; stage?: PostPurchaseStage };
type Answer = { owned: true } | { refusal: Refusal } | { quote: Quote };
type AppSale = { refusal: Refusal } | { parent: Doc<'orders'>; sold: Id<'products'>[]; answer: (productId: Id<'products'>) => Promise<Answer> };

// The site the payment page is on, or null while payments are not set up.
function site() {
  try { return stripeSettings().site; } catch { return null; }
}

// Where a buyer is sent back to: the address of the offer's main product, when it is an app.
async function appUrlOf(ctx: QueryCtx, offerId: Id<'offers'>): Promise<string | null> {
  return appAddress(withRole(await offerProducts(ctx, offerId), 'main')[0]);
}

// The one rule of what a buyer can buy from the app, read-only. The pass, the list the app shows
// (`purchasable`) and the check before charging all ask here, so they cannot disagree.
// `answer` says it for one product: its quote, that the buyer already has it, or why not. The
// checks run in this order: having it and a charge in review come before whether it is sold,
// because a post-purchase product already taken is no longer on sale.
// `sold` is what the buyer's market sells apart today.
async function appSale(ctx: QueryCtx, buyer: Buyer): Promise<AppSale> {
  if (!site()) return { refusal: 'not_configured' };
  // The latest first purchase still paid: its market, currency and unlocked discounts.
  const parent = (await accessOrders(ctx, buyer.id, buyer.key))
    .filter(order => order.status === 'paid' && !order.parentOrderId)
    .sort((a, b) => b._creationTime - a._creationTime)[0];
  if (!parent) return { refusal: 'not_eligible' };
  const taken = await takenProducts(ctx, buyer.id, buyer.key);
  const sale = await appUrlOf(ctx, buyer.id) ? await liveSale(ctx, await ctx.db.get(parent.storeId)) : null;

  const quote = async (store: Sale, productId: Id<'products'>): Promise<Quote | null> => {
    if (store.offer.upsells.some(extra => extra.productId === productId)) {
      const listed = buildExtraOrder(store, await loadProducts(ctx, [productId]), productId);
      return { store, listed, charge: await chargeFor(ctx, listed, parent.currency) };
    }
    const post = store.postPurchase.productId === productId ? await currentPostPurchase(ctx, parent) : null;
    return post && { store, listed: post.listed, charge: post.charge, stage: post.quote.stage };
  };
  const answer = async (productId: Id<'products'>): Promise<Answer> => {
    if (taken.owned.has(productId)) return { owned: true };
    if (taken.inReview.has(productId)) return { refusal: 'pending_review' };
    const found = sale && await quote(sale, productId);
    if (!found) return { refusal: 'not_available' };
    // The charge falls back to the store's currency without a rate of the day. A purchase from
    // the app is only made in the currency of the first one.
    if (found.charge.currency !== parent.currency) return { refusal: 'currency_unavailable' };
    return { quote: found };
  };
  const sold = sale ? [
    ...sale.offer.upsells.map(extra => extra.productId),
    ...(sale.postPurchase.enabled && sale.postPurchase.productId ? [sale.postPurchase.productId] : []),
  ] : [];
  return { parent, sold, answer };
}

// What the app learns of a buyer in one read: what they have and what they can buy today, each
// with the amount it would be charged, in the main unit of its currency (19.99, not 1999).
// A product is in `purchasable` exactly when asking for its pass would give an address.
export const buyerProducts = internalQuery({
  args: { offerId: v.string(), email: v.string() },
  handler: async (ctx, { offerId, email }): Promise<{ ownedProductIds: string[]; purchasable: { productId: string; price: number; currency: string }[] }> => {
    const buyer = lookupBuyer(ctx, offerId, email);
    if (!buyer) return { ownedProductIds: [], purchasable: [] };
    const found = await appSale(ctx, buyer);
    const purchasable = [];
    if (!('refusal' in found)) for (const productId of found.sold) {
      const answer = await found.answer(productId);
      if (!('quote' in answer)) continue;
      const { total, currency } = answer.quote.charge;
      purchasable.push({ productId, price: majorAmount(total, currency), currency });
    }
    return { ownedProductIds: await ownedProductIds(ctx, buyer.id, buyer.key), purchasable };
  },
});

type Pass = { owned: true } | { refusal: Refusal } | { pass: string; order: OpenOrder };

// The order behind a pass. A buyer who asks again shares the one still open for the same charge,
// and with it its Stripe session, so it can only be paid once; a price that changed opens another.
export const open = internalMutation({
  args: { offerId: v.string(), email: v.string(), productId: v.string(), attemptId: v.string() },
  handler: async (ctx, { offerId, email, productId, attemptId }): Promise<Pass> => {
    const buyer = lookupBuyer(ctx, offerId, email);
    const found: AppSale = buyer ? await appSale(ctx, buyer) : { refusal: 'not_eligible' };
    if ('refusal' in found) return found;
    const id = ctx.db.normalizeId('products', productId);
    const answer: Answer = id ? await found.answer(id) : { refusal: 'not_available' };
    if (!('quote' in answer)) return answer;
    const { parent } = found;
    const { store, listed, charge, stage = 'offer' } = answer.quote;
    const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', parent._id)).collect();
    const shared = await liveAttempt(ctx, children.filter(child => child.fromApp), charge);
    // Nobody here can say a request failed: an order left without a session is tried again.
    const order = shared ? await reopen(ctx, shared, store.subdomain ?? '', true) : await openOrder(ctx, {
      store, attemptId, parentOrderId: parent._id, fromApp: true,
      // Charged in the currency of the first purchase, and counted with its country and campaign.
      currency: parent.currency, ip: parent.ip, country: parent.country, origin: parent.origin, attribution: parent.attribution,
      downsell: stage !== 'offer', finalDownsell: stage === 'final',
      build: async () => listed,
    });
    return { pass: shared?.attemptId ?? attemptId, order: { ...order, customerEmail: parent.buyer?.email || undefined } };
  },
});

type Issued = { owned: true } | { refusal: Refusal } | { url: string; expiresAt: number };

// The pass of one product for one buyer, asked by the app's backend (convex/http.ts checks its
// key). The pass is the order's attempt id: random, made here because only an action has real
// randomness, and handed out in the fragment of the address alone, which no server receives.
// It is never logged. `expiresAt`: when the page stops taking the payment, in milliseconds.
export async function issuePass(ctx: { runMutation: (ref: any, args: any) => Promise<any> }, request: { offerId: string; email: string; productId: string }): Promise<Issued> {
  const result: Pass = await ctx.runMutation(internal.app_checkout.open, { ...request, attemptId: crypto.randomUUID() });
  if (!('order' in result)) return result;
  const home = site();
  if (!home) return { refusal: 'not_configured' };
  // No pixel context and no name: the session carries the email of the first purchase.
  const session = await openSession(ctx, result.order, 'path', true, undefined, true, { sitePath: `/${APP_RETURN_PATH}`, instantOnly: true });
  return { url: `${home.origin}/${APP_CHECKOUT_PATH}#${result.pass}`, expiresAt: sessionDeadline(session.expiresAt) ?? session.expiresAt };
}

// The order of a pass: one bought from the app, and nothing else. `open`: it can still be paid.
async function passOrder(ctx: QueryCtx, pass: string) {
  const order = await ctx.db.query('orders').withIndex('by_attempt', q => q.eq('attemptId', pass)).first();
  if (!order?.fromApp || !order.parentOrderId) return null;
  const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
  const open = order.status === 'pending' && transaction?.status === 'pending' && Boolean(transaction.stripeCheckoutSessionId) &&
    transaction.stripeSessionExpiresAt !== undefined && !sessionEnded(transaction.stripeSessionExpiresAt);
  return { order, transaction, open, productId: order.items[0]?.productId };
}

// What the app is told about a payment: it went through, it is still being confirmed (or held
// for review), or there is none. None of them grants access: the app asks what the buyer owns.
function outcome(status: Doc<'orders'>['status']) {
  return status === 'paid' ? 'paid' as const : status === 'needs_review' ? 'pending' as const : 'ended' as const;
}

// The regular price next to the one charged, in the order's currency, when it is higher.
function regularPrice(order: Doc<'orders'>, sale: Sale | null) {
  const item = order.items[0];
  const listed = !sale || !item ? undefined
    : item.role === 'post_purchase' ? postPurchaseStage(sale.postPurchase, postOrderStage(order)).reference
    : sale.offer.upsells.find(extra => extra.productId === item.productId)?.compareAtPrice;
  const local = order.base ? { currency: order.currency, rate: order.base.rate } : null;
  return compareAtPrice(order.total, listed === undefined ? undefined : localAmount(listed, local));
}

// What the payment page shows for a pass. Only while the order can still be paid does it say
// what is being bought and by whom. Once it is settled or out of time, the pass only tells the
// page where to send the buyer back and with which notice; an unknown pass, or the attempt id of
// any other order, tells nothing.
export const view = query({
  args: { pass: v.string() },
  handler: async (ctx, { pass }) => {
    const found = await passOrder(ctx, pass);
    if (!found) return null;
    const { order, transaction, productId } = found;
    const back = { appUrl: await appUrlOf(ctx, order.offerId), productId };
    if (!found.open || !transaction) return { status: outcome(order.status), ...back };
    const store = await ctx.db.get(order.storeId);
    const parent = await ctx.db.get(order.parentOrderId!);
    const product = productId ? await ctx.db.get(productId) : null;
    const content = store ? await purchaseContent(ctx, store) : null;
    const language = order.storeLanguage ?? store?.language;
    const reference = regularPrice(order, await liveSale(ctx, store));
    return {
      status: 'open' as const, ...back,
      product: {
        name: order.items[0]?.name ?? '',
        description: product ? storeProductCopy(product, language).description : '',
        coverUrl: product ? storeProductCover(product, language) ?? '' : '',
      },
      currency: order.currency, total: order.total, ...(reference !== undefined ? { compareAtPrice: reference } : {}),
      // Fixed: the purchase is delivered to the address of the first one.
      email: parent?.buyer?.email ?? '',
      storeName: await publicStoreName(ctx, store, content?.footer?.brandName),
      presentation: purchasePresentation(content, language),
      expiresAt: transaction.stripeSessionExpiresAt!,
    };
  },
});

// The open Stripe session of a pass, for its payment form.
export const cart = internalQuery({
  args: { pass: v.string() },
  handler: async (ctx, { pass }) => {
    const found = await passOrder(ctx, pass);
    if (!found?.open || !found.transaction) return null;
    const { order, transaction } = found;
    return {
      sessionId: transaction.stripeCheckoutSessionId!, orderId: order._id, revision: transaction.cartRevision,
      currency: order.currency, total: order.total, expiresAt: transaction.stripeSessionExpiresAt!,
    };
  },
});

// What the payment form of the page mounts with. The stated type also keeps this action out of
// the circle of a module that calls its own internal functions.
type PaymentSession = { clientSecret: string; sessionId: string; orderId: Id<'orders'>; expiresAt: number; currency: string; total: number; requireName: boolean };

// Read-only: the session was opened with the pass, and Stripe is asked for that one alone.
export const session = action({
  args: { pass: v.string() },
  handler: async (ctx, { pass }): Promise<PaymentSession | null> => {
    const key = process.env.STRIPE_SECRET_KEY;
    const found: { sessionId: string; orderId: Id<'orders'>; revision?: string; currency: string; total: number; expiresAt: number } | null =
      key ? await ctx.runQuery(internal.app_checkout.cart, { pass }) : null;
    if (!key || !found) return null;
    const stripe = await readCheckoutCart(key, found).catch(() => null);
    if (!stripe?.client_secret || stripe.client_reference_id !== found.orderId) return null;
    const { sessionId, orderId, expiresAt, currency, total } = found;
    return { clientSecret: stripe.client_secret, sessionId, orderId, expiresAt, currency, total, requireName: requiresIndividualName(stripe) };
  },
});

// Asked by the form right before it charges: the order is still open and is what this buyer
// would be sold now, at today's price. A mutation, so the answer is never a cached one.
export const check = mutation({
  args: { pass: v.string() },
  handler: async (ctx, { pass }): Promise<boolean> => {
    const found = await passOrder(ctx, pass);
    const parent = found?.open ? await ctx.db.get(found.order.parentOrderId!) : null;
    if (!found || !found.productId || !parent?.buyerEmailKey) return false;
    const sale = await appSale(ctx, { id: found.order.offerId, key: parent.buyerEmailKey });
    // A later first purchase would be the one a new pass is issued for.
    if ('refusal' in sale || sale.parent._id !== parent._id) return false;
    const answer = await sale.answer(found.productId);
    return 'quote' in answer && sameCharge(found.order, answer.quote.charge);
  },
});

// The order a Stripe session of the app returned from. Any other session has nothing here.
export const returned = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    if (!sessionId.startsWith('cs_')) return null;
    const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (!transaction || !order?.fromApp) return null;
    return {
      status: order.status, appUrl: await appUrlOf(ctx, order.offerId), productId: order.items[0]?.productId,
      cart: { sessionId, orderId: order._id, revision: transaction.cartRevision, currency: order.currency, total: order.total },
    };
  },
});

type Returned = { status: Doc<'orders'>['status']; appUrl: string | null; productId?: Id<'products'>; cart: Parameters<typeof retryableCheckout>[1] };
type ReturnNotice = { status: 'paid' | 'pending' | 'failed'; appUrl: string | null; productId?: Id<'products'> };

// What the return page tells the app, by the session id Stripe came back with. A declined card
// leaves the order pending so it can be retried: before answering «pending», Stripe is asked
// whether that payment was made at all, and one that was not is «failed» at once.
export const returnStatus = action({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }): Promise<ReturnNotice | null> => {
    const read = (): Promise<Returned | null> => ctx.runQuery(internal.app_checkout.returned, { sessionId });
    let found = await read();
    if (!found) return null;
    let unpaid = false;
    if (found.status === 'pending') {
      const key = process.env.STRIPE_SECRET_KEY;
      unpaid = Boolean(key && await retryableCheckout(key, found.cart).catch(() => null));
      // The webhook may have landed while Stripe answered.
      found = await read() ?? found;
    }
    const { status, appUrl, productId } = found;
    const settled = outcome(status);
    return { status: status === 'pending' ? (unpaid ? 'failed' : 'pending') : settled === 'ended' ? 'failed' : settled, appUrl, productId };
  },
});
