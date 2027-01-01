import { settle } from './lib/settlement';
import { platformFields } from '../shared/platform.js';
import { resolveCartReturn } from './lib/email_returns';
import { checkoutRecord, verifiedLandingBriefId } from './lib/landing_records';
import { authorizedSession } from './quizzes';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation, internalQuery, mutation, query, type Doc, type Id, type MutationCtx, type QueryCtx } from './lib/functions';
import { buildDownsellOrder, buildInitialOrder, saleProducts } from './lib/pricing';
import { CARD_SAVE_REJECTED, timingSafeEqual, savedCard, sessionOutcome, createEmbeddedCheckoutSession, expireLegacyCheckout, readCheckoutCart, requiresIndividualName, retryableCheckout, updateCheckoutItems, type LineItem } from './lib/stripe';
import { queueEmail } from './emails';
import { schedulePostPaymentHelp, schedulePostPurchaseEmails } from './post_purchase_emails';
import { POST_PURCHASE_PATH } from '../shared/post-purchase.js';
import { eligible, CONSENT_VERSION, oneClickEnabled, quote as quickQuote } from './quick_checkout';
import { REUSE_WINDOW_MS, currentPostPurchase, postOfferAttempts, postOrderStage, tookPostPurchase } from './lib/post_purchase';
import { scheduleRecovery } from './recovery';
import { queueSaleAlert } from './discord';
import { fail } from './lib/validation';
import { liveSale, type Sale } from './lib/sale';
import { buyerFields, emailKey } from './lib/buyer_email';
import { emailOrigin } from './lib/email_origin';
import { BOUGHT_STATUSES, buyerOrders, hasBought } from './lib/buyer_orders';
import { takenProducts } from './lib/deliveries';
import { queueMetaPurchase } from './meta';
import { pixelIds } from '../shared/pixels.js';
import { activeCapiPixels, capiPixels, checkoutContext } from './lib/meta';
import { clientIp, clientRequest } from './lib/request_ip';
import { fromStripeAmount, stripeAmount } from '../shared/currencies.js';
import { countryCode } from '../shared/country-currency.js';
import { localOrder } from '../shared/local-prices.js';
import { chargeFor } from './fx';
import { stripeLanguage } from '../shared/languages.js';
import { normalizeIp } from './lib/analytics_ip';
import { attributionMetadata, cleanAttribution } from '../shared/attribution.js';
import { attribution as attributionArg, platform, saleOrigin, metaBrowser, metaContext, paymentObservation, stripeFailure } from './schema';
import { sessionEnded, sessionExpiresAt } from '../shared/checkout-session.js';
import { EMAIL_MAX, EMAIL_PATTERN, NAME_MAX, PAYMENT_HISTORY_LIMIT } from '../shared/limits.js';

const meta = v.optional(metaBrowser);
const via = v.union(v.literal('subdomain'), v.literal('path'));
const attemptId = v.string();
// Asks for the store's downsell price. The discount itself always comes from the store.
const downsell = v.optional(v.boolean());
// Post-purchase only: the last discount, offered after the downsell. Sent together with `downsell`.
const finalDownsell = v.optional(v.boolean());
// Post-purchase only: the page was opened from one of the emails of the offer.
const fromEmail = v.optional(v.boolean());
const origin = v.optional(saleOrigin);
const quizToken = v.optional(v.string());
const landingBriefId = v.optional(v.string());
const returnToken = v.optional(v.string());
// Address of the browser, read by the action from Convex's own request metadata (never from
// the browser's arguments) and handed to the internal mutation.
const ip = v.optional(v.string());
// Set by the browser when the previous call for this attempt failed.
const retry = v.optional(v.boolean());
// Campaign of the ad link, as the browser remembers it. Cleaned again before it is stored.
const attribution = v.optional(attributionArg);
// The currency the page showed its prices in: the visitor's own, by their country. Only asked
// for: the server charges in it when it can (a currency Stripe charges in, with a rate of the
// day) and works out every amount itself.
const currency = v.optional(v.string());
// The country the browser found the visitor in. Only kept on the order for the panel: it decides
// nothing, and one that is no country's code is left out without stopping the sale.
const country = v.optional(v.string());

const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const cardRetryKey = v.optional(v.string());
const quick = v.optional(v.object({ visit: v.string(), displayed: quickQuote }));
export type OpenOrder = {
  cardVisit?: string; customer?: string;
  upsellProductIds?: Id<'products'>[];
  linked?: { sessionId: string; revision?: string; restored: boolean; hideSaveOption?: boolean };
  paymentLocale: NonNullable<Doc<'transactions'>['paymentLocale']>;
  orderId: Id<'orders'>; transactionId: Id<'transactions'>; subdomain: string;
  currency: string; total: number; lineItems: LineItem[];
  idempotencyKey: string; expiresAt: number; customerEmail?: string; attribution?: Doc<'orders'>['attribution'];
};
// `currency` and `total` are what the session charges, for the page to check against what it shows.
// `requireName`: Stripe only confirms this session with a name, so the form has to ask for it.
type StartedSession = { cardVisit?: string; hideSaveOption?: boolean; orderId: Id<'orders'>; upsellProductIds?: Id<'products'>[]; clientSecret: string; sessionId: string; expiresAt: number; currency: string; total: number; requireName: boolean };
type Snapshot = ReturnType<typeof buildInitialOrder>;

const lineItems = (items: { name: string; price: number }[]) =>
  items.filter(item => item.price > 0).map(item => ({ name: item.name, amount: item.price }));

// Stripe replays the saved result of an idempotency key, 500 errors included, so retrying
// with the same key can fail forever. A retry gets a new key only while no session was ever
// attached: a session Stripe created but never returned to a browser cannot be paid.
// The session expiry is saved with each key: Stripe rejects a key replayed with other parameters.
async function idempotencyKey(ctx: MutationCtx, transaction: Doc<'transactions'>, retry?: boolean) {
  let attempt = transaction.sessionAttempt ?? 0;
  let expiresAt = transaction.stripeSessionExpiresAt;
  if ((retry && !transaction.stripeCheckoutSessionId) || expiresAt === undefined) {
    if (retry && !transaction.stripeCheckoutSessionId) attempt += 1;
    expiresAt = sessionExpiresAt() * 1000;
    await ctx.db.patch(transaction._id, { sessionAttempt: attempt, stripeSessionExpiresAt: expiresAt });
  }
  return { key: attempt ? `order-${transaction.orderId}-retry-${attempt}` : `order-${transaction.orderId}`, expiresAt: expiresAt / 1000 };
}

async function reservePlainSession(ctx: MutationCtx, transaction: Doc<'transactions'>) {
  await ctx.db.patch(transaction._id, { cardVisit: undefined, cardRetryKey: undefined });
  return idempotencyKey(ctx, transaction, true);
}

export async function reopen(ctx: MutationCtx, order: Doc<'orders'>, subdomain: string, retry?: boolean, retryKey?: string): Promise<OpenOrder> {
  const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
  if (!transaction || order.status !== 'pending') fail('Esta compra ya fue procesada. Recargá la página para empezar otra.');
  if (order.returnEmailId && sessionEnded(transaction.stripeSessionExpiresAt)) {
    throw new ConvexError({ code: 'return_attempt_ended' });
  }
  // Sessions opened before expiries were saved cannot be replayed with the same parameters.
  if (transaction.stripeCheckoutSessionId && transaction.stripeSessionExpiresAt === undefined) fail('Esta compra ya fue procesada. Recargá la página para empezar otra.');
  // Earlier transactions sent Spanish to Stripe. Retries must replay the same parameters.
  const linked = transaction.stripeCheckoutSessionId ? {
    sessionId: transaction.stripeCheckoutSessionId, revision: transaction.cartRevision, restored: Boolean(order.returnEmailId),
    hideSaveOption: Boolean(transaction.cardVisit),
  } : undefined;
  const upsellProductIds = order.returnEmailId || transaction.cartRevision
    ? order.items.filter(item => item.role === 'upsell').map(item => item.productId) : undefined;
  // An attempt ID is also used on a redirect. It is never proof of the original visit.
  const ownsVisit = transaction.cardRetryKey && retryKey && timingSafeEqual(transaction.cardRetryKey, retryKey);
  const cardVisit = ownsVisit && oneClickEnabled() ? transaction.cardVisit : undefined;
  // A plain retry must not regain a visit later if the switch is turned back on.
  const session = !linked && transaction.cardVisit && !cardVisit
    ? await reservePlainSession(ctx, transaction)
    : await idempotencyKey(ctx, transaction, retry);
  return { cardVisit, linked, upsellProductIds, paymentLocale: transaction.paymentLocale ?? stripeLanguage(order.storeLanguage), orderId: order._id, transactionId: transaction._id, currency: order.currency, total: order.total, subdomain, lineItems: lineItems(order.items), idempotencyKey: session.key, expiresAt: session.expiresAt, attribution: order.attribution };
}

export function sameCharge(order: Doc<'orders'>, charge: Awaited<ReturnType<typeof chargeFor>>) {
  return order.currency === charge.currency && order.total === charge.total && order.items.length === charge.items.length &&
    order.items.every(({ productId, role, price }, i) => {
      const item = charge.items[i];
      return item.productId === productId && item.role === role && item.price === price;
    });
}

// The first of these orders that can still be paid as it is: pending, with the same charge, and
// on a Stripe session with time left for the buyer to finish paying.
export async function liveAttempt(ctx: QueryCtx, orders: Doc<'orders'>[], charge: Awaited<ReturnType<typeof chargeFor>>) {
  for (const order of orders) {
    if (order.status !== 'pending' || !sameCharge(order, charge)) continue;
    const transaction = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
    if (transaction?.stripeSessionExpiresAt && transaction.stripeSessionExpiresAt > Date.now() + 2 * 60_000) return order;
  }
  return undefined;
}

// Creates the order and its pending transaction once per attempt. A retry of the same
// attempt returns the order already created, so it can never produce a second one.
export async function openOrder(ctx: MutationCtx, input: Pick<Doc<'orders'>, 'deviceType' | 'operatingSystem' | 'browser'> & {
  cardVisit?: string; cardRetryKey?: string; quickCheckout?: boolean; landingBriefId?: Id<'landingBriefs'>; restoredFromOrderId?: Id<'orders'>; returnEmailId?: Id<'recoveryEmails'>; buyer?: Doc<'orders'>['buyer'];
  store: Sale; attemptId: string; currency?: string; ip?: string; country?: string; parentOrderId?: Id<'orders'>; fromApp?: boolean; downsell?: boolean; finalDownsell?: boolean; origin?: Doc<'orders'>['origin']; quizSessionId?: Id<'quizSessions'>; attribution?: Doc<'orders'>['attribution']; retry?: boolean; build: () => Promise<Snapshot>;
}): Promise<OpenOrder> {
  checkAttempt(input.attemptId);
  const existing = await ctx.db.query('orders').withIndex('by_attempt', q => q.eq('attemptId', input.attemptId)).first();
  if (existing) {
    if (Boolean(existing.quickCheckout) !== Boolean(input.quickCheckout) || existing.returnEmailId !== input.returnEmailId || Boolean(existing.finalDownsell) !== Boolean(input.finalDownsell) || Boolean(existing.downsell) !== Boolean(input.downsell) || existing.storeId !== input.store._id || existing.parentOrderId !== input.parentOrderId || Boolean(existing.fromApp) !== Boolean(input.fromApp) || existing.quizSessionId !== input.quizSessionId || (existing.origin ?? 'direct') !== (input.origin ?? 'direct')) {
      fail('Esta compra ya fue procesada. Recargá la página para empezar otra.');
    }
    if (input.returnEmailId && (existing.status === 'expired' || existing.status === 'failed')) {
      throw new ConvexError({ code: 'return_attempt_ended' });
    }
    if (input.parentOrderId || input.returnEmailId) {
      // A cart may have been edited in another tab. Validate its saved selection
      // against today's catalog before letting the client sync further changes.
      const saved = input.store.offer.upsells
        .filter(extra => existing.items.some(item => item.role === 'upsell' && item.productId === extra.productId))
        .map(extra => extra.productId);
      const listed = input.returnEmailId && !input.downsell
        ? buildInitialOrder(input.store, await saleProducts(ctx, input.store), saved)
        : await input.build();
      if (existing.status === 'pending' && !sameCharge(existing, await chargeFor(ctx, listed, input.currency))) {
        if (input.returnEmailId) throw new ConvexError({ code: 'return_attempt_ended' });
        fail('La oferta cambió. Recargá la página para actualizarla.');
      }
    }
    return await reopen(ctx, existing, input.store.subdomain ?? '', input.retry, input.cardVisit ? input.cardRetryKey : undefined);
  }

  const listed = await input.build();
  const charged = await chargeFor(ctx, listed, input.currency);
  const snapshot = { ...listed, items: charged.items, total: charged.total };
  const country = countryCode(input.country);
  const orderId = await ctx.db.insert('orders', {
    storeId: input.store._id,
    offerId: input.store.offerId,
    storeLanguage: input.store.language,
    parentOrderId: input.parentOrderId,
    ...(input.fromApp ? { fromApp: true } : {}),
    attemptId: input.attemptId,
    quickCheckout: input.quickCheckout,
    ...platformFields(input),
    ...(input.ip ? { ip: input.ip } : {}),
    ...(country ? { country } : {}),
    origin: input.origin ?? 'direct',
    quizSessionId: input.quizSessionId,
    landingBriefId: input.landingBriefId,
    restoredFromOrderId: input.restoredFromOrderId,
    returnEmailId: input.returnEmailId,
    ...(input.buyer ? buyerFields(input.buyer) : {}),
    ...(input.attribution ? { attribution: input.attribution } : {}),
    ...(input.downsell || input.finalDownsell ? { downsell: true } : {}),
    ...(input.finalDownsell ? { finalDownsell: true } : {}),
    status: 'pending',
    currency: charged.currency,
    total: snapshot.total,
    items: snapshot.items,
    ...('base' in charged ? { base: charged.base } : {}),
  });
  const paymentLocale = stripeLanguage(input.store.language);
  const expiresAt = sessionExpiresAt();
  // A purchase from the app reports to no pixel. The lists are kept empty, never left out: a
  // payment without them counts for every pixel of the offer (lib/meta.ts purchasePixels).
  const checkoutPixels = input.fromApp ? [] : pixelIds(input.store.tracking);
  const transactionId = await ctx.db.insert('transactions', {
    storeId: input.store._id,
    cardVisit: input.cardVisit, cardRetryKey: input.cardVisit ? input.cardRetryKey : undefined,
    checkoutPixels,
    checkoutCapiPixels: capiPixels(checkoutPixels),
    paymentLocale,
    stripeSessionExpiresAt: expiresAt * 1000,
    orderId,
    status: 'pending',
    amount: snapshot.total,
    currency: charged.currency,
    deliveries: snapshot.deliveries,
  });
  return { cardVisit: input.cardVisit, paymentLocale, orderId, transactionId, currency: charged.currency, total: snapshot.total, subdomain: input.store.subdomain ?? '', lineItems: lineItems(snapshot.items), idempotencyKey: `order-${orderId}`, expiresAt, attribution: input.attribution };
}

function checkAttempt(attemptId: string) {
  if (!/^[A-Za-z0-9-]{16,64}$/.test(attemptId)) fail('No se pudo iniciar el pago. Recargá la página e intentá de nuevo.');
}

export const createOrder = internalMutation({
  args: { cardRetryKey, cardVisit: v.optional(v.string()), subdomain: v.string(), upsellProductIds: v.array(v.id('products')), attemptId, downsell, finalDownsell, origin, quizToken, landingBriefId, returnToken, retry, attribution, ...platform, ip, country, currency },
  handler: async (ctx, args): Promise<OpenOrder> => {
    if (args.finalDownsell && !args.downsell) fail('La última oferta requiere un descuento activo.');
    if (args.downsell && args.upsellProductIds.length > 0) fail('La oferta con descuento no incluye extras.');
    // The token authorizes only the original cart. Never merge a different browser's
    // quiz, campaign or landing into it. The buyer can still edit contact and extras.
    const restored = args.returnToken !== undefined ? await resolveCartReturn(ctx, args.subdomain, args.returnToken) : null;
    if (args.returnToken !== undefined && !restored) fail('Esta compra ya no está disponible.');
    const store = restored?.sale ?? (await checkoutRecord(ctx, args.subdomain))?.store;
    if (!store || (restored?.view.downsell && !args.downsell) || (restored?.view.finalDownsell && !args.finalDownsell)) {
      fail('Esta oferta no está disponible.');
    }
    const session = !restored && args.quizToken ? await authorizedSession(ctx, args.quizToken) : null;
    if (!restored && args.origin === 'quiz' && (!session || session.storeId !== store._id || !session.completedAt)) fail('Completá el quiz antes de iniciar esta compra.');
    if (session && args.origin !== 'quiz') fail('Origen de compra inválido.');
    if (session) await ctx.db.patch(session._id, { checkoutAt: session.checkoutAt ?? Date.now() });
    const source = restored ? {
      origin: restored.order.origin, quizSessionId: restored.order.quizSessionId,
      attribution: restored.order.attribution, landingBriefId: restored.order.landingBriefId,
      restoredFromOrderId: restored.order._id, returnEmailId: restored.email._id, buyer: restored.view.buyer,
    } : {
      origin: args.origin, quizSessionId: session?._id,
      attribution: cleanAttribution(args.attribution) ?? session?.attribution,
      landingBriefId: args.origin === 'custom' ? await verifiedLandingBriefId(ctx, store, args.landingBriefId) : undefined,
    };
    return await openOrder(ctx, {
      cardRetryKey: args.cardRetryKey,
      cardVisit: !restored && store.postPurchase.enabled && store.postPurchase.productId ? args.cardVisit : undefined,
      store, ...source, attemptId: args.attemptId, currency: args.currency, ...platformFields(args), ip: args.ip, country: args.country,
      downsell: args.downsell, finalDownsell: args.finalDownsell, retry: args.retry,
      build: async () => {
        const products = await saleProducts(ctx, store);
        return args.downsell ? buildDownsellOrder(store, products, args.finalDownsell) : buildInitialOrder(store, products, args.upsellProductIds);
      },
    });
  },
});

export const createPostPurchaseOrder = internalMutation({
  args: { quick, parentSessionId: v.string(), attemptId, downsell, finalDownsell, fromEmail, retry, ...platform },
  handler: async (ctx, args): Promise<OpenOrder> => {
    checkAttempt(args.attemptId);
    const parentTransaction = await ctx.db.query('transactions')
      .withIndex('by_session', q => q.eq('stripeCheckoutSessionId', args.parentSessionId)).first();
    const parent = parentTransaction && await ctx.db.get(parentTransaction.orderId);
    if (!parentTransaction || !parent || parentTransaction.status !== 'paid' || parent.parentOrderId) fail('Esta oferta ya no está disponible.');
    const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', parent._id)).collect();
    const current = await currentPostPurchase(ctx, parent, children);
    if (!current) fail('Esta oferta ya no está disponible.');
    const { store, listed, charge } = current;
    // Another tab (or a reload) that already opened this offer shares its order, and with it
    // the same Stripe session, so the buyer can only pay it once.
    const stage = postOrderStage(args);
    if (stage !== current.quote.stage) fail('Este descuento todavía no está disponible.');
    if (args.quick && (args.fromEmail || args.quick.displayed.stage !== stage ||
        !await eligible(ctx, { parentSessionId: args.parentSessionId, ...args.quick }))) fail('La oferta cambió.');
    // A session that already ran out cannot be paid: that step starts a new order instead.
    const open = await liveAttempt(ctx, postOfferAttempts(children).filter(child =>
      Boolean(child.quickCheckout) === Boolean(args.quick) && postOrderStage(child) === stage), charge);
    const order = open ? await reopen(ctx, open, store.subdomain ?? '', args.retry) : await openOrder(ctx, {
      // The offer is charged in the currency the buyer just paid in.
      quickCheckout: args.quick ? true : undefined,
      store, attemptId: args.attemptId, currency: parent.currency, ...platformFields(args), ip: parent.ip, country: parent.country, parentOrderId: parent._id, downsell: stage !== 'offer', finalDownsell: stage === 'final', origin:parent.origin, quizSessionId:parent.quizSessionId, attribution: parent.attribution, retry: args.retry,
      build: async () => listed,
    });
    if (args.fromEmail) await ctx.db.patch(order.orderId, { fromEmail: true });
    // The buyer just paid the parent order: their email is reused instead of asked again.
    return { ...order, customerEmail: parent.buyer?.email || undefined };
  },
});

export const attachSession = internalMutation({
  args: { transactionId: v.id('transactions'), sessionId: v.string(), expiresAt: v.number(), context: v.optional(metaContext) },
  // Never replaces a session already linked: the first one may still be paid (delayed
  // methods take days), and losing its link would hide that charge.
  handler: async (ctx, { transactionId, sessionId, expiresAt, context }): Promise<boolean> => {
    const transaction = await ctx.db.get(transactionId);
    if (!transaction) return false;
    if (transaction.stripeCheckoutSessionId) return transaction.stripeCheckoutSessionId === sessionId;
    const order = await ctx.db.get(transaction.orderId);
    if (order && order.checkoutStartedAt === undefined) await ctx.db.patch(order._id, { checkoutStartedAt: Date.now() });
    // Only an attempt at the post-purchase offer is a payment of that offer under way.
    if (order?.parentOrderId && !order.fromApp) {
      const parent = await ctx.db.get(order.parentOrderId);
      if (parent && parent.postPaymentStartedAt === undefined) await ctx.db.patch(parent._id, { postPaymentStartedAt: Date.now() });
    }
    if (context) {
      const offer = order && await ctx.db.get(order.offerId);
      if (!activeCapiPixels(pixelIds(offer?.tracking), transaction).length) context = undefined;
    }
    await ctx.db.patch(transactionId, { stripeCheckoutSessionId: sessionId, stripeSessionExpiresAt: expiresAt, metaContext: context });
    return true;
  },
});

// A rejected save option must not take the sale down with it. Reserve the
// ordinary session on the same order, with a key for its different parameters.
export const continueWithoutSaving = internalMutation({
  args: { transactionId: v.id('transactions'), rejectedKey: v.string() },
  handler: async (ctx, { transactionId, rejectedKey }) => {
    const tx = await ctx.db.get(transactionId);
    if (!tx?.cardVisit || tx.status !== 'pending' || tx.stripeCheckoutSessionId) return null;
    if ((await idempotencyKey(ctx, tx)).key !== rejectedKey) return null;
    return reservePlainSession(ctx, tx);
  },
});

export function stripeSettings() {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const siteUrl = process.env.SITE_URL;
  if (!secretKey || !siteUrl) throw new ConvexError('Los pagos todavía no están habilitados en este sitio.');
  return { secretKey, site: new URL(siteUrl) };
}

// `sitePath`: the session returns to that path of the main site, not to the store's own
// post-purchase page. `instantOnly`: it takes card and Link alone (lib/stripe.ts).
export async function openSession(ctx: { runMutation: (ref: any, args: any) => Promise<any> }, order: OpenOrder, route: 'subdomain' | 'path', elements = false, browser?: NonNullable<Doc<'transactions'>['metaContext']>['browser'], emailOnly = false, options: { sitePath?: string; instantOnly?: boolean } = {}): Promise<StartedSession> {
  const { secretKey, site } = stripeSettings();
  if (order.linked) {
    const { sessionId, revision } = order.linked;
    const { currency, total, upsellProductIds } = order;
    const session = await readCheckoutCart(secretKey, { sessionId, revision, currency, total });
    if (!session?.client_secret || session.client_reference_id !== order.orderId) fail('No se pudo recuperar esta compra.');
    if (emailOnly && order.linked.restored && requiresIndividualName(session)) {
      if (session.payment_status !== 'unpaid' || !await expireLegacyCheckout(secretKey, sessionId)) fail('No se pudo recuperar esta compra.');
      throw new ConvexError({ code: 'return_attempt_ended' });
    }
    // Never let the Stripe checkbox bypass the visit check on a recovered session.
    const choice = order.cardVisit ? { cardVisit: order.cardVisit } : order.linked.hideSaveOption ? { hideSaveOption: true } : {};
    return { ...choice, orderId: order.orderId, sessionId, clientSecret: session.client_secret, expiresAt: order.expiresAt * 1000, total, currency, upsellProductIds, requireName: requiresIndividualName(session) };
  }
  // The return address is built on the server from SITE_URL, never from a browser value.
  const base = route === 'subdomain' ? `${site.protocol}//${order.subdomain}.${site.host}` : `${site.origin}/l/${order.subdomain}`;
  const session = await createEmbeddedCheckoutSession(secretKey, {
    elements,
    locale: order.paymentLocale,
    // Older clients still call updateIndividualName. Only a form that asks for the email alone opts out.
    collectName: !emailOnly && !order.customerEmail,
    saveCard: Boolean(order.cardVisit) && oneClickEnabled(), customer: order.customer,
    customerEmail: elements ? order.customerEmail : undefined,
    orderId: order.orderId,
    idempotencyKey: order.idempotencyKey,
    expiresAt: order.expiresAt,
    currency: order.currency,
    lineItems: order.lineItems,
    // Always the campaign stored on the order: a retry must send Stripe the same parameters.
    metadata: attributionMetadata(order.attribution),
    returnUrl: `${options.sitePath ? site.origin + options.sitePath : `${base}/${POST_PURCHASE_PATH}`}?session_id={CHECKOUT_SESSION_ID}`,
    instantOnly: options.instantOnly,
  });
  if (session === CARD_SAVE_REJECTED) {
    const plain = await ctx.runMutation(internal.checkout.continueWithoutSaving, {
      transactionId: order.transactionId, rejectedKey: order.idempotencyKey,
    });
    if (!plain) fail('No se pudo recuperar esta compra.');
    return openSession(ctx, {
      ...order, cardVisit: undefined, idempotencyKey: plain.key, expiresAt: plain.expiresAt,
    }, route, elements, browser, emailOnly, options);
  }
  if (!session) throw new ConvexError('No se pudo iniciar el pago. Volvé a intentar en unos minutos.');
  // Stripe forgets idempotency keys after about a day; a late retry then gets a different
  // session. It is never handed out, so it expires unpaid.
  const request = browser && process.env.META_CAPI_TOKENS ? await clientRequest(ctx).catch(() => null) : null;
  const context = request && browser ? checkoutContext(browser, base + '/' + POST_PURCHASE_PATH, request) : undefined;
  if (!(await ctx.runMutation(internal.checkout.attachSession, { transactionId: order.transactionId, sessionId: session.id, expiresAt: session.expiresAt, context }))) {
    console.error('Stripe returned a different session for an order that already has one', order.orderId);
    throw new ConvexError('Este pago ya se inició en otra ventana. Recargá la página para continuar.');
  }
  return { ...(order.cardVisit && { cardVisit: order.cardVisit }), orderId: order.orderId, ...(order.upsellProductIds && { upsellProductIds: order.upsellProductIds }), clientSecret: session.clientSecret, sessionId: session.id, expiresAt: session.expiresAt, currency: order.currency, total: order.total, requireName: session.requireName };
}

export const start = action({
  args: { cardRetryKey, oneClick: v.optional(v.boolean()), subdomain: v.string(), upsellProductIds: v.array(v.id('products')), attemptId, via, downsell, finalDownsell, origin, quizToken, landingBriefId, returnToken, retry, attribution, ...platform, country, currency, meta, elements: v.optional(v.boolean()), emailOnly: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<StartedSession> => {
    stripeSettings();
    const order: OpenOrder = await ctx.runMutation(internal.checkout.createOrder, {
      cardRetryKey: args.cardRetryKey && args.cardRetryKey !== args.attemptId &&
        uuidPattern.test(args.cardRetryKey) ? args.cardRetryKey : undefined,
      cardVisit: args.oneClick && args.elements && args.emailOnly && !args.returnToken && oneClickEnabled()
        ? crypto.randomUUID() : undefined,
      subdomain: args.subdomain, upsellProductIds: args.upsellProductIds, attemptId: args.attemptId, downsell: args.downsell, finalDownsell: args.finalDownsell, origin: args.origin, quizToken: args.quizToken, landingBriefId: args.landingBriefId, returnToken: args.returnToken, retry: args.retry, attribution: args.attribution, ...platformFields(args), country: args.country, currency: args.currency,
      // Best effort: not knowing where the buyer is never blocks a sale.
      ip: normalizeIp(await clientIp(ctx).catch(() => null)) ?? undefined,
    });
    return await openSession(ctx, order, args.via, args.elements, args.meta, Boolean(args.elements && args.emailOnly));
  },
});

async function currentPostCharge(ctx: QueryCtx, order: Doc<'orders'>) {
  if (!order.parentOrderId) return false;
  const current = await currentPostPurchase(ctx, await ctx.db.get(order.parentOrderId));
  return current !== null && postOrderStage(order) === current.quote.stage && sameCharge(order, current.charge);
}

// Re-read the ordinary form's price at submit time, even if a different tab
// spun the wheel while the Payment Element was already on screen.
export const checkPostPurchase = mutation({
  args: { sessionId: v.string(), parentSessionId: v.string() },
  handler: async (ctx, { sessionId, parentSessionId }) => {
    const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    if (!tx || tx.status !== 'pending' || sessionEnded(tx.stripeSessionExpiresAt)) return false;
    const order = await ctx.db.get(tx.orderId);
    if (!order?.parentOrderId || order.fromApp || order.quickCheckout || order.status !== 'pending') return false;
    const parent = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', parentSessionId)).first();
    return parent?.status === 'paid' && parent.orderId === order.parentOrderId && await currentPostCharge(ctx, order);
  },
});

// The return URL alone must never unlock the payment form or the buyer's draft.
// A post-purchase session can be shared by several attempts on the same receipt.
const redirectArgs = { sessionId: v.string(), subdomain: v.string(), proof: v.string() };
export const redirectCart = internalQuery({
  args: redirectArgs,
  handler: async (ctx, { sessionId, subdomain, proof }) => {
    const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    if (!tx || tx.status !== 'pending' || tx.pendingCart || tx.stripePaymentIntentId ||
        !tx.stripeSessionExpiresAt || sessionEnded(tx.stripeSessionExpiresAt)) return null;
    const order = await ctx.db.get(tx.orderId);
    // A purchase from the app is paid on its own page, with its pass: never resumed from here.
    if (!order || order.fromApp || order.quickCheckout || order.status !== 'pending' || order.currency !== tx.currency || order.total !== tx.amount) return null;
    if (order.parentOrderId) {
      const parent = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order.parentOrderId!)).first();
      if (parent?.status !== 'paid' || parent.stripeCheckoutSessionId !== proof) return null;
      if (!await currentPostCharge(ctx, order)) return null;
    } else {
      if (order.attemptId !== proof) return null;
      if (order.buyerEmailKey && (await buyerOrders(ctx, order.offerId, order.buyerEmailKey, [...BOUGHT_STATUSES])).some(other => !other.parentOrderId)) return null;
    }
    const store = await ctx.db.get(order.storeId);
    if (store?.subdomain !== subdomain) return null;
    return {
      sessionId, orderId: order._id, currency: order.currency, total: order.total,
      revision: tx.cartRevision, expiresAt: tx.stripeSessionExpiresAt,
      buyer: order.parentOrderId ? undefined : order.buyer,
      ...(tx.cardVisit && { hideSaveOption: true }),
    };
  },
});

// Read-only, including on repeated clicks. Never fall back to starting an order.
export const resumeRedirect = action({
  args: redirectArgs,
  handler: async (ctx, args): Promise<(StartedSession & { intentId: string; requireName: boolean; revision?: string; buyer?: Doc<'orders'>['buyer'] }) | null> => {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key || !args.proof) return null;
    const read = () => ctx.runQuery(internal.checkout.redirectCart, args);
    const cart = await read();
    if (!cart) return null;
    const session = await retryableCheckout(key, cart).catch(() => null);
    if (!session) return null;
    // A webhook or an edit in another tab may have landed during the Stripe GET.
    const current = await read();
    if (!current || current.orderId !== cart.orderId || current.revision !== cart.revision ||
        current.total !== cart.total || current.currency !== cart.currency) return null;
    return { ...current, ...session };
  },
});

const extrasArgs = { sessionId: v.string(), attemptId, upsellProductIds: v.array(v.id('products')) };
type Cart = NonNullable<Doc<'transactions'>['pendingCart']>;

// Only the original browser may change an open main checkout. Reserve the update before
// contacting Stripe so two requests cannot overwrite each other in a different order.
export const prepareExtras = internalMutation({
  args: { ...extrasArgs, revision: v.string() },
  handler: async (ctx, { sessionId, attemptId, upsellProductIds, revision }) => {
    const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    const order = tx && await ctx.db.get(tx.orderId);
    if (!tx || !order || order.attemptId !== attemptId || order.parentOrderId || order.downsell ||
        order.status !== 'pending' || tx.status !== 'pending' || (tx.stripeSessionExpiresAt ?? 0) <= Date.now() ||
        (tx.pendingCart?.until ?? 0) > Date.now()) fail('No se puede modificar esta compra.');
    const store = await liveSale(ctx, await ctx.db.get(order.storeId));
    if (!store || store.offerId !== order.offerId || store.offer.mainProductId !== order.items[0]?.productId) fail('Esta oferta no está disponible.');
    const listed = buildInitialOrder(store, await saleProducts(ctx, store), upsellProductIds);
    // Use the rate of the open order. Changing extras never changes the session currency.
    const local = order.base && { rate: order.base.rate, currency: order.currency };
    const charged = local ? localOrder(listed.items, local) : listed;
    if (!charged) fail('El importe supera el límite de la moneda.');
    const cart: Cart = {
      revision, until: Date.now() + 60_000, items: charged.items, total: charged.total,
      base: order.base && { ...order.base, amount: listed.total }, deliveries: listed.deliveries,
    };
    await ctx.db.patch(tx._id, { pendingCart: cart });
    return { transactionId: tx._id, currency: order.currency, total: cart.total, items: lineItems(cart.items) };
  },
});

async function commitCart(ctx: MutationCtx, tx: Doc<'transactions'>, cart: Cart) {
  await ctx.db.patch(tx.orderId, { items: cart.items, total: cart.total, base: cart.base });
  const patch = { amount: cart.total, deliveries: cart.deliveries, cartRevision: cart.revision, pendingCart: undefined };
  await ctx.db.patch(tx._id, patch);
  return { ...tx, ...patch };
}

export const finishExtras = internalMutation({
  args: { transactionId: v.id('transactions'), revision: v.string(), success: v.boolean() },
  handler: async (ctx, { transactionId, revision, success }): Promise<boolean> => {
    const tx = await ctx.db.get(transactionId);
    if (!tx || tx.status !== 'pending' || tx.pendingCart?.revision !== revision) return false;
    if (success) {
      await commitCart(ctx, tx, tx.pendingCart);
    } else {
      // Release the lock for retries. If both Stripe responses were lost, a signed
      // payment for this revision can still prove which products the customer paid for.
      await ctx.db.patch(transactionId, { pendingCart: { ...tx.pendingCart, until: 0 } });
    }
    return success;
  },
});

export const updateExtras = action({
  args: extrasArgs,
  handler: async (ctx, args): Promise<{ total: number; currency: string }> => {
    const { secretKey } = stripeSettings();
    const revision = crypto.randomUUID();
    const { transactionId, currency, total, items } = await ctx.runMutation(internal.checkout.prepareExtras, { ...args, revision });
    const success = await updateCheckoutItems(secretKey, { sessionId: args.sessionId, revision, currency, total }, items).catch(() => false);
    const saved = await ctx.runMutation(internal.checkout.finishExtras, { transactionId, revision, success });
    if (!saved) fail('No se pudo actualizar el pedido.');
    return { total, currency };
  },
});

export const startPostPurchase = action({
  args: { quick, parentSessionId: v.string(), attemptId, via, downsell, finalDownsell, fromEmail, retry, ...platform, meta, elements: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<StartedSession> => {
    const { secretKey } = stripeSettings();
    const request = args.quick && { parentSessionId: args.parentSessionId, ...args.quick };
    let customer: string | undefined;
    if (request) {
      if (!args.elements || args.fromEmail || !oneClickEnabled()) fail('Esta oferta ya no está disponible.');
      const view = await ctx.runQuery(internal.quick_checkout.inspect, request);
      const card = view && await savedCard(secretKey, view.cart);
      if (!card) fail('Esta oferta ya no está disponible.');
      customer = card.customer;
    }
    // Includes an email return in another tab. Never hand it the customer or the fast session.
    // Asked whatever the switch says: a quick payment still in bank verification keeps blocking
    // another checkout. A purchase that saved no card answers with nothing.
    const pending = await ctx.runQuery(internal.quick_checkout.unresolved, { parentSessionId: args.parentSessionId });
    for (const { cart, retireEmpty } of pending) {
      if (await sessionOutcome(secretKey, cart, retireEmpty) !== 'retry') fail('El pago todavía no se confirmó.');
    }
    const order: OpenOrder = await ctx.runMutation(internal.checkout.createPostPurchaseOrder, {
      quick: args.quick, parentSessionId: args.parentSessionId, ...platformFields(args), attemptId: args.attemptId, downsell: args.downsell, finalDownsell: args.finalDownsell, fromEmail: args.fromEmail, retry: args.retry,
    });
    // The post-purchase form only asks for a missing email, never a name.
    const result = await openSession(ctx, { ...order, customer }, args.via, args.elements, args.meta, true);
    if (request && !await ctx.runQuery(internal.quick_checkout.inspect, { ...request, childSessionId: result.sessionId })) {
      if (!order.linked) await expireLegacyCheckout(secretKey, result.sessionId).catch(() => false);
      fail('La oferta cambió.');
    }
    return result;
  },
});

const sessionPattern = /^cs_(test|live)_[A-Za-z0-9]{1,200}$/;

// A validation response replaces the provisional confirm on the same tap. Never let
// a late retry of the initial write overwrite a more specific result.
export const recordPaymentActivity = mutation({
  args: { sessionId: v.string(), id: v.string(), kind: paymentObservation },
  handler: async (ctx, { sessionId, id, kind }) => {
    if (!sessionPattern.test(sessionId) || !uuidPattern.test(id)) return null;
    const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    if (!tx || tx.status !== 'pending' || !tx.stripeSessionExpiresAt || tx.stripeSessionExpiresAt <= Date.now()) return null;
    const attempts = tx.paymentAttempts ?? [];
    const previous = attempts.find(item => item.id === id);
    if (previous) {
      const provisional = previous.kind === 'confirm' || previous.kind === 'incomplete';
      const result = kind === 'payment_data' || kind === 'unconfirmed' || kind === 'decline_reported' || kind === 'wallet_unfinished';
      const completed = previous.kind === 'incomplete' && kind === 'confirm';
      if (!provisional || !(result || completed)) return null;
      previous.kind = kind;
    } else {
      attempts.push({ id, at: Date.now(), kind });
    }
    await ctx.db.patch(tx._id, { paymentAttempts: attempts.slice(-PAYMENT_HISTORY_LIMIT) });
    return null;
  },
});

function knownName(order: Doc<'orders'> | null, email: string) {
  return email && emailKey(order?.buyer?.email) === emailKey(email) ? order?.buyer?.name ?? '' : '';
}

// Stripe Link can replace the submitted email with the wallet account in customer_details.
// Only the holder of this attempt can select a recipient. Draft saves never change this choice.
export const setDeliveryEmail = mutation({
  args: { sessionId: v.string(), attemptId, email: v.string(), visit: v.optional(v.string()), saveCard: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const email = args.email.trim();
    if (!sessionPattern.test(args.sessionId) || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) return false;
    const tx = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', args.sessionId)).first();
    if (!tx || tx.status !== 'pending' || tx.pendingCart || sessionEnded(tx.stripeSessionExpiresAt)) return false;
    const order = await ctx.db.get(tx.orderId);
    if (!order || order.status !== 'pending' || order.parentOrderId || order.attemptId !== args.attemptId) return false;
    if (args.saveCard && (!tx.cardVisit || !args.visit || !timingSafeEqual(tx.cardVisit, args.visit))) return false;
    if (tx.cardVisit) {
      const granted = args.saveCard === true && oneClickEnabled();
      await ctx.db.patch(tx._id, { deliveryEmail: email, cardConsent: {
        granted, version: CONSENT_VERSION, at: Date.now(),
      } });
      // The feature may have been disabled after the buyer opened the form.
      if (args.saveCard && !granted) return 'without_saving' as const;
    } else if (tx.deliveryEmail !== email) await ctx.db.patch(tx._id, { deliveryEmail: email });
    return true;
  },
});

// What the visitor typed in the checkout before paying, kept on the still-pending order so an
// abandoned checkout keeps its contact. Only the browser that holds the session id can write it,
// and only while the order is pending: once paid, the final delivery contact replaces it.
export const saveBuyerDraft = mutation({
  args: { sessionId: v.string(), email: v.string(), name: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    if (!sessionPattern.test(args.sessionId)) return null;
    const email = args.email.trim();
    const enteredName = args.name?.trim().replace(/\s+/g, ' ') ?? '';
    if (email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email) || enteredName.length > NAME_MAX) return null;
    const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', args.sessionId)).first();
    if (!transaction || transaction.status !== 'pending') return null;
    const order = await ctx.db.get(transaction.orderId);
    if (!order || order.status !== 'pending') return null;
    const name = enteredName || knownName(order, email);
    if (order.buyer?.email === email && order.buyer?.name === name) return null;
    await ctx.db.patch(order._id, buyerFields({ email, name }));
    return null;
  },
});

// The session id reveals expiry only. A browser resuming a shared cart can
// also verify its own selection, even when two sets of extras cost the same.
export const sessionStatus = query({
  args: { sessionId: v.string(), cart: v.optional(v.object({ attemptId, upsellProductIds: extrasArgs.upsellProductIds })) },
  handler: async (ctx, { sessionId, cart }): Promise<'open' | 'ended' | 'changed' | 'settled' | null> => {
    if (!sessionPattern.test(sessionId)) return null;
    const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    if (!transaction) return null;
    if (transaction.status === 'expired' || transaction.status === 'failed') return 'ended';
    if (cart) {
      const order = await ctx.db.get(transaction.orderId);
      if (!order?.returnEmailId || order.attemptId !== cart.attemptId) return null;
      if (transaction.status !== 'pending') return 'settled';
      const selected = new Set(cart.upsellProductIds);
      const saved = order.items.filter(item => item.role === 'upsell');
      if (transaction.pendingCart || saved.length !== selected.size || saved.some(item => !selected.has(item.productId))) return 'changed';
    }
    return 'open';
  },
});

async function setStatus(ctx: MutationCtx, transaction: Doc<'transactions'>, status: Doc<'transactions'>['status'], extra: Partial<Doc<'transactions'>> = {}) {
  await ctx.db.patch(transaction._id, { status, cardRetryKey: undefined, metaContext: undefined, pendingCart: undefined, ...extra });
  await ctx.db.patch(transaction.orderId, { status });
}

type Outcome = 'processed' | 'ignored' | 'rejected' | 'deferred';
type PaidEvent = { eventId: string; livemode?: boolean; paidEventAt?: number; cartRevision?: string; sessionId?: string; paymentIntentId?: string; amountTotal?: number; currency?: string; email?: string; name?: string };

// Keep reporting failures independent of delivery. Alerts read the same classification
// as the panel, so wait for the lookup (including a retry) before scheduling them.
async function classifySale(ctx: MutationCtx, transactionId: Id<'transactions'>, attempt = 0): Promise<void> {
  const payment = await ctx.db.get(transactionId);
  if (!payment || payment.paidAt === undefined || payment.reviewReason || payment.emailCredit) return;
  try {
    const order = await ctx.db.get(payment.orderId);
    const emailCredit = order && await emailOrigin(ctx, order, payment.paidAt);
    if (emailCredit) await ctx.db.patch(transactionId, { emailCredit });
  } catch {
    console.error('Email attribution failed', transactionId, attempt);
    if (attempt < 3) {
      await ctx.scheduler.runAfter(60_000 * (attempt + 1), internal.checkout.retryEmailCredit, { transactionId, attempt: attempt + 1 });
      return;
    }
  }
  if (payment.status === 'paid') await queueSaleAlert(ctx, transactionId);
}

export const retryEmailCredit = internalMutation({
  args: { transactionId: v.id('transactions'), attempt: v.number() },
  handler: async (ctx, { transactionId, attempt }): Promise<void> => classifySale(ctx, transactionId, attempt),
});

// Stripe sends cumulative snapshots, possibly out of order. Before partial refunds
// were recorded, a deferred event with no amount always meant a full refund.
async function deferredRefund(ctx: MutationCtx, paymentIntentId: string | undefined, charged: number) {
  if (!paymentIntentId) return 0;
  let refunded = 0;
  const events = ctx.db.query('webhookEvents').withIndex('by_payment_intent', q => q.eq('paymentIntentId', paymentIntentId));
  for await (const event of events) {
    if (event.type !== 'charge.refunded' || event.status !== 'deferred') continue;
    refunded = Math.max(refunded, event.refundedAmount ?? charged);
    await ctx.db.patch(event._id, { status: 'processed' });
  }
  return Math.min(refunded, charged);
}

// A post-purchase offer can be bought once. Two tabs can still end up paying two separate
// orders for it, so the second one is held for review (and refunded) instead of delivered.
// An extra bought from the app is not that offer: it is held when the buyer already has it or
// another charge for it is in review, the same two checks its pass went through.
async function offerAlreadyBought(ctx: QueryCtx, order: Doc<'orders'> | null) {
  if (!order?.parentOrderId) return false;
  const siblings = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order.parentOrderId)).collect();
  const others = siblings.filter(sibling => sibling._id !== order._id);
  const parent = await ctx.db.get(order.parentOrderId);
  if (!parent) return hasBought(others);
  const productId = order.items.find(item => item.role === 'post_purchase')?.productId;
  if (order.fromApp && !productId) {
    const taken = parent.buyerEmailKey ? await takenProducts(ctx, order.offerId, parent.buyerEmailKey) : null;
    return order.items.some(item => taken?.owned.has(item.productId) || taken?.inReview.has(item.productId));
  }
  return tookPostPurchase(ctx, parent, others, productId);
}

async function applyPayment(ctx: MutationCtx, transaction: Doc<'transactions'>, event: PaidEvent): Promise<Outcome> {
  // The signed event can arrive before the update action returns to Convex.
  if (transaction.status === 'pending' && transaction.pendingCart && event.cartRevision === transaction.pendingCart.revision) {
    transaction = await commitCart(ctx, transaction, transaction.pendingCart);
  }
  const stripeIds = { stripeCheckoutSessionId: event.sessionId, stripePaymentIntentId: event.paymentIntentId };
  const charged = { amount: fromStripeAmount(event.amountTotal ?? 0, event.currency), currency: (event.currency ?? '').toUpperCase() };
  const order = await ctx.db.get(transaction.orderId);
  let status: 'paid' | 'needs_review' | 'refunded';
  let reviewReason: Doc<'transactions'>['reviewReason'];

  if (transaction.status !== 'pending') {
    // A declined delayed method already has an intent ID. Only a settled
    // transaction can treat a subsequent success for that ID as a duplicate.
    if (transaction.status !== 'expired' && transaction.status !== 'failed') {
      if (transaction.stripePaymentIntentId && transaction.stripePaymentIntentId === event.paymentIntentId) return 'ignored';
      // A second charge on a settled order. Sessions are never replaced, so this is not expected.
      console.error('Stripe reported another charge for an order that is already settled', event.eventId);
      return 'rejected';
    }
    status = 'needs_review'; reviewReason = 'late';
  } else if (event.cartRevision !== transaction.cartRevision) {
    status = 'needs_review'; reviewReason = 'cart';
  } else if (event.amountTotal !== stripeAmount(transaction.amount, transaction.currency) || event.currency?.toUpperCase() !== transaction.currency.toUpperCase()) {
    status = 'needs_review'; reviewReason = 'amount';
  } else if (await offerAlreadyBought(ctx, order)) {
    status = 'needs_review'; reviewReason = 'duplicate';
  } else {
    status = 'paid';
  }

  const refundedAmount = await deferredRefund(ctx, event.paymentIntentId, charged.amount);
  if (refundedAmount > 0 && refundedAmount === charged.amount) status = 'refunded';

  if (status === 'needs_review') console.error('Stripe charge held for review', reviewReason, event.eventId);
  // A delayed notification must not grant another 30 minutes. Stripe timestamps are in whole seconds.
  const receivedAt = Date.now();
  const timedPayment = status === 'paid' && order && !order.parentOrderId &&
    event.sessionId && event.sessionId === transaction.stripeCheckoutSessionId &&
    event.paymentIntentId && event.paidEventAt !== undefined && event.paidEventAt <= receivedAt &&
    event.paidEventAt >= Math.floor(transaction._creationTime / 1000) * 1000;
  await setStatus(ctx, transaction, status, {
    ...stripeIds, deliveryEmail: undefined,
    ...(status === 'paid' ? { accessGrantedAt: Date.now() } : {}),
    paidAt: receivedAt, storeId: order?.storeId, livemode: event.livemode,
    ...(timedPayment ? { stripePaidEventAt: event.paidEventAt } : {}),
    ...(refundedAmount ? { refundedAmount } : {}),
    ...(reviewReason ? { charged, reviewReason } : {}),
  });
  // The cleanup follows the record, never the switch: a card saved before it was turned off is still detached.
  if (transaction.cardVisit && event.paymentIntentId) {
    const until = timedPayment && transaction.cardConsent?.granted ? event.paidEventAt! + REUSE_WINDOW_MS : receivedAt;
    await ctx.scheduler.runAfter(Math.max(0, until - receivedAt), internal.quick_checkout.cleanup, { id: transaction._id });
  }
  // A post-purchase inherits the main recipient. Older sessions still rely on Stripe.
  const parent = order?.parentOrderId ? await ctx.db.get(order.parentOrderId) : null;
  const email = parent?.buyer?.email || transaction.deliveryEmail || event.email || '';
  const payerName = emailKey(event.email) === emailKey(email) ? event.name?.trim() : '';
  let name = payerName || knownName(order, email) || knownName(parent, email);
  if (!name && email && order?.quizSessionId) {
    // The webhook can beat the first debounced draft save.
    const quiz = await ctx.db.get(order.quizSessionId);
    const contact = quiz?.contact;
    if (typeof contact?.email === 'string' && emailKey(contact.email) === emailKey(email) && typeof contact.name === 'string') {
      name = contact.name.trim().slice(0, NAME_MAX);
    }
  }
  await ctx.db.patch(transaction.orderId, buyerFields({ email, name }));
  // Links go to the buyer only when paid; a held charge alerts the admins instead.
  if (status !== 'refunded') await queueEmail(ctx, transaction._id);
  if (!reviewReason) await classifySale(ctx, transaction._id);
  if (status === 'paid') {
    if (order) await queueMetaPurchase(ctx, transaction, order);
    await schedulePostPurchaseEmails(ctx, transaction.orderId);
  }
  return status === 'needs_review' ? 'rejected' : 'processed';
}

async function scheduleAbandonedPayment(ctx: MutationCtx, orderId: Id<'orders'>) {
  const order = await ctx.db.get(orderId);
  // A purchase from the app that was left unpaid is followed by no email.
  if (order?.fromApp) return;
  if (order?.parentOrderId) await schedulePostPaymentHelp(ctx, orderId);
  else if (order) await scheduleRecovery(ctx, order);
}

// Applies a verified Stripe event exactly once. Receiving an event is not proof of a new
// charge: the transaction only moves forward from the state it is actually in.
export const handleStripeEvent = internalMutation({
  args: {
    eventId: v.string(),
    type: v.string(),
    failure: v.optional(stripeFailure),
    failedAt: v.optional(v.number()),
    paidEventAt: v.optional(v.number()),
    livemode: v.optional(v.boolean()),
    sessionId: v.optional(v.string()),
    orderId: v.optional(v.string()),
    cartRevision: v.optional(v.string()),
    paymentStatus: v.optional(v.string()),
    paymentIntentId: v.optional(v.string()),
    amountTotal: v.optional(v.number()),
    currency: v.optional(v.string()),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    chargeId: v.optional(v.string()),
    refunded: v.optional(v.boolean()),
    refundedAmount: v.optional(v.number()),
  },
  handler: async (ctx, event): Promise<'duplicate' | Outcome> => {
    const seen = await ctx.db.query('webhookEvents').withIndex('by_event', q => q.eq('stripeEventId', event.eventId)).first();
    if (seen) return 'duplicate';

    let outcome: Outcome = 'ignored';
    const refundedAmount = fromStripeAmount(event.refundedAmount ?? 0, event.currency);
    if (event.type === 'payment_intent.payment_failed' && event.failure && event.orderId && event.paymentIntentId) {
      // A signed failure is historical evidence even if the buyer already retried successfully.
      const id = ctx.db.normalizeId('orders', event.orderId);
      const order = id && await ctx.db.get(id);
      if (order && event.currency?.toUpperCase() === order.currency && event.amountTotal === stripeAmount(order.total, order.currency)) {
        const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
        if (tx?.stripeCheckoutSessionId && (event.livemode === undefined || event.livemode === tx.stripeCheckoutSessionId.startsWith('cs_live_'))) {
          const failures = [...(tx.stripeFailures ?? []), { at: event.failedAt ?? Date.now(), kind: event.failure }];
          failures.sort((a, b) => a.at - b.at);
          await ctx.db.patch(tx._id, { stripeFailures: failures.slice(-PAYMENT_HISTORY_LIMIT) });
          if (event.failure !== 'failed' && !order.parentOrderId && order.status === 'pending' && tx.status === 'pending') {
            await scheduleRecovery(ctx, order, event.paymentIntentId);
          }
          outcome = 'processed';
        }
      }
    } else if (event.type.startsWith('checkout.session.') && event.sessionId) {
      const paidEvent = event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded';
      let transaction = await ctx.db.query('transactions')
        .withIndex('by_session', q => q.eq('stripeCheckoutSessionId', event.sessionId)).first();
      if (!transaction && event.orderId) {
        const orderId = ctx.db.normalizeId('orders', event.orderId);
        // Only use the order reference before attachSession. A lost creation response
        // can leave a second session whose expiry must never cancel the linked one.
        const candidate = orderId && await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', orderId)).first();
        if (candidate && !candidate.stripeCheckoutSessionId && paidEvent) transaction = candidate;
      }
      if (transaction && paidEvent && event.paymentStatus === 'paid') {
        outcome = await applyPayment(ctx, transaction, event);
      } else if (transaction?.status === 'pending' && event.type === 'checkout.session.completed' && event.paymentStatus === 'unpaid') {
        // A new deferred payment is in flight. Revoke the earlier decline link
        // until Stripe confirms the outcome, including links already delivered.
        const order = await ctx.db.get(transaction.orderId);
        if (order?.recoveryDecline?.intentId) {
          await ctx.db.patch(order._id, { recoveryDecline: { emailKey: order.recoveryDecline.emailKey } });
          outcome = 'processed';
        }
      } else if (transaction && event.type === 'checkout.session.async_payment_failed' && transaction.status === 'pending') {
        // A delayed method (ACH, SEPA…) was declined. The session never expires after this.
        await setStatus(ctx, transaction, 'failed', {
          stripeCheckoutSessionId: event.sessionId, stripePaymentIntentId: event.paymentIntentId, livemode: event.livemode,
        });
        await scheduleAbandonedPayment(ctx, transaction.orderId);
        outcome = 'processed';
      } else if (transaction && event.type === 'checkout.session.expired' && transaction.status === 'pending') {
        await setStatus(ctx, transaction, 'expired', { livemode: event.livemode, cardVisit: undefined });
        await scheduleAbandonedPayment(ctx, transaction.orderId);
        outcome = 'processed';
      }
    } else if (event.type === 'charge.refunded' && event.paymentIntentId && (event.refunded || refundedAmount > 0)) {
      const transaction = await ctx.db.query('transactions')
        .withIndex('by_payment_intent', q => q.eq('stripePaymentIntentId', event.paymentIntentId)).first();
      if (!transaction || transaction.status === 'pending' || transaction.status === 'failed' || transaction.status === 'expired') {
        // The refund may precede a late success on a failed payment intent.
        outcome = 'deferred';
      } else if ((event.livemode !== undefined && transaction.livemode !== undefined && event.livemode !== transaction.livemode) ||
          (event.currency && event.currency.toUpperCase() !== (transaction.charged?.currency ?? transaction.currency).toUpperCase())) {
        outcome = 'rejected';
      } else {
        const amount = event.refunded ? transaction.charged?.amount ?? transaction.amount : refundedAmount;
        // Stripe may report a charge while the preventive refund is pending.
        // Its worker reconciles the final status, including cancellations.
        const live = transaction.livemode;
        const preventive = event.chargeId && live !== undefined
          ? await ctx.db.query('preventiveRefunds').withIndex('by_charge', q =>
            q.eq('live', live).eq('chargeId', event.chargeId!)).unique() : null;
        if (preventive && ['pending','reserved'].includes(preventive.state)) {
          outcome = 'ignored';
        } else if (amount > (transaction.refundedAmount ?? 0)) {
          await settle(ctx, transaction, amount);
          outcome = 'processed';
        }
      }
    }

    await ctx.db.insert('webhookEvents', {
      stripeEventId: event.eventId, type: event.type, status: outcome,
      ...(event.type === 'charge.refunded' && event.paymentIntentId ? { paymentIntentId: event.paymentIntentId } : {}),
      ...(event.type === 'charge.refunded' && refundedAmount > 0 ? { refundedAmount } : {}),
    });
    return outcome;
  },
});
