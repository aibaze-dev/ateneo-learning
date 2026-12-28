import { storeProductCover } from '../shared/product-copy.js';
import { v } from 'convex/values';
import { BOUGHT_STATUSES, buyerOrders } from './lib/buyer_orders';
import { marketName, type Sale } from './lib/sale';
import { checkoutRecord } from './lib/landing_records';
import { emailTimeline } from './lib/email_timeline';
import { newEmailReturn } from './lib/email_returns';
import { commercialFingerprint } from './lib/commercial_text';
import { buildInitialOrder, saleProducts } from './lib/pricing';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, query } from './lib/functions';
import type { Doc, Id, MutationCtx, QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { emailKey } from './lib/buyer_email';
import { promotionBlock } from './lib/opt_outs';
import { emailitEnabled, verifyMailbox } from './lib/emailit';
import { cartVerificationBlock, checkCartAddress, finishCartCheck, type MailboxRequest } from './lib/cart_verification';
import { checkCartContinuation, skipCartEmail } from './lib/cart_delivery';
import { purchaseContent } from './lib/purchase';
import { resendSettings, sendEmail } from './lib/resend';
import { nextDelivery } from './lib/email_delivery';
import { stillDeclined } from './lib/stripe';
import { supportUrl, checkoutUrl, commercialUrl, unsubscribeUrls, recoveryEmail, type Recovery } from './lib/email_templates';
import { emailStatus, copiesByStep, recoveryStep, verificationResult } from './schema';
import { recoveryInput } from './lib/recovery_profile';
import { generateRecoveryCopies, type GeneratedCopies, type RecoveryInput } from './lib/recovery_ai';
import { deliveryState, RECOVERY_PAUSE_MS, SKIPPED_WITH_ERROR } from '../shared/recovery.js';
import { purchasePresentation } from '../shared/checkout-content.js';
import { CART_EMAIL_GAP_MS, DECLINE_HELP_MS, CART_STEPS, emailSchedule, legacyCartStep, plannedEmails } from '../shared/email-calendar.js';

const FAILED_STATUSES = ['expired', 'failed'] as const;
const LIST_LIMIT = 300;
// The panel shows "100+" past this many.
const COUNT_LIMIT = 100;
// Someone who bought the offer in any of its stores already has it: a checkout they left in
// another market is not chased.
async function boughtOffer(ctx: QueryCtx, storeId: Id<'stores'>, key: string) {
  const store = await ctx.db.get(storeId);
  return store ? (await buyerOrders(ctx, store.offerId, key, [...BOUGHT_STATUSES])).length > 0 : false;
}

// Failed checkout orders of one email (or every email when `key` is absent), newest first.
async function failedOrders(ctx: QueryCtx, storeId: Id<'stores'>, key?: string) {
  const orders = await Promise.all(FAILED_STATUSES.map(status => ctx.db.query('orders')
    .withIndex('by_store_status_email', q => key ? q.eq('storeId', storeId).eq('status', status).eq('buyerEmailKey', key) : q.eq('storeId', storeId).eq('status', status).gt('buyerEmailKey', ''))
    .order('desc').take(2000)));
  return orders.flat().filter(order => !order.parentOrderId && order.buyer?.email).sort((a, b) => b._creationTime - a._creationTime);
}

const recoveriesOf = (ctx: QueryCtx, storeId: Id<'stores'>, key: string) => ctx.db.query('recoveryEmails')
  .withIndex('by_store_email', q => q.eq('storeId', storeId).eq('emailKey', key)).order('desc').take(50);

// Failed orders grouped by email. Map keeps insertion order, so the people with the most
// recent attempt come first.
async function failedByEmail(ctx: QueryCtx, storeId: Id<'stores'>) {
  const byEmail = new Map<string, Doc<'orders'>[]>();
  for (const order of await failedOrders(ctx, storeId)) {
    const key = order.buyerEmailKey!;
    byEmail.set(key, [...(byEmail.get(key) ?? []), order]);
  }
  return byEmail;
}

// Compatibility for older open tabs. Only the paginated recovery_report
// queries feed the current dashboard. Never derive totals from this list.
export const automation = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const orders = await ctx.db.query('orders').withIndex('by_store_recovery', q => q.eq('storeId', storeId).gt('recoveryStartedAt', 0)).order('desc').take(LIST_LIMIT);
    const rows = await Promise.all(orders.map(async order => {
      return {
        _id: order._id,
        email: order.buyer?.email ?? '',
        name: order.buyer?.name ?? '',
        startedAt: order.recoveryStartedAt!,
        status: order.status,
        currency: order.currency,
        total: order.total,
        items: order.items.map(item => ({ name: item.name, role: item.role })),
        attribution: order.attribution ?? null,
        ...await emailTimeline(ctx, order, 'cart'),
      };
    }));
    // Failed before the emails were automatic: they get none, and the panel says how many.
    let untracked = 0;
    for (const [key, failed] of await failedByEmail(ctx, storeId)) {
      if (untracked > COUNT_LIMIT) break;
      if (failed.some(order => order.recoveryStartedAt !== undefined) || await boughtOffer(ctx, storeId, key)) continue;
      untracked += 1;
    }
    return { rows, limit: LIST_LIMIT, untracked, untrackedLimit: COUNT_LIMIT, configured: Boolean(resendSettings()) };
  },
});

// Stores where a recovery email of the last days had to go out and failed, for the flag in the
// panel's bell. Nothing to do by hand about one, so the flag goes away on its own.
const ERROR_WINDOW_MS = 7 * 24 * 3_600_000;
export const errorsByStore = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const since = Date.now() - ERROR_WINDOW_MS;
    const stores = await ctx.db.query('stores').order('desc').collect();
    const rows = await Promise.all(stores.map(async store => {
      const flows = [];
      for (const table of ['recoveryEmails', 'postPurchaseEmails'] as const) {
        // A large campaign can legitimately skip thousands of messages after
        // purchases. Inspect just actionable skips, never the entire history.
        const skipped = await Promise.all(SKIPPED_WITH_ERROR.map(reason => ctx.db.query(table)
          .withIndex('by_skip_reason', q => q.eq('storeId', store._id).eq('delivery.status', 'skipped')
            .eq('delivery.error', reason).gt('delivery.updatedAt', since)).first()));
        let failed = skipped.some(row => row && ('step' in row || row.sequence));
        for (const status of ['failed', 'pending'] as const) {
          if (failed) break;
          const rows = ctx.db.query(table).withIndex('by_store_delivery',
            q => q.eq('storeId', store._id).eq('delivery.status', status).gt('_creationTime', since)).order('desc');
          for await (const row of rows) {
            if (!('step' in row) && !row.sequence) continue;
            if (deliveryState({ ...row.delivery, dueAt: row.dueAt }, false, Date.now()).id === 'error') {
              failed = true;
              break;
            }
          }
        }
        if (failed) flows.push(table === 'recoveryEmails' ? 'cart' : 'post');
      }
      return flows.length ? { storeId: store._id, name: await marketName(ctx, store), flows } : null;
    }));
    return { stores: rows.filter(row => row !== null) };
  },
});

type CartStep = typeof CART_STEPS[number]['step'];
const failed = (order: Doc<'orders'>) => FAILED_STATUSES.some(status => status === order.status);

// Emails advertise the initial discount only. The return resolver still
// honours a better price previously accepted when a payment was started.
function promotionFor(sale: Sale | null, step: CartStep) {
  if (!sale?.downsell?.enabled || !CART_STEPS.find(item => item.step === step)?.promotion) return undefined;
  return sale.downsell.percent;
}

async function activeCheckout(ctx: QueryCtx, order: Doc<'orders'>, key: string, paymentHelp: boolean) {
  for (const candidate of await buyerOrders(ctx, order.offerId, key, ['pending'])) {
    if (candidate.parentOrderId || (paymentHelp && candidate._id === order._id)) continue;
    if (candidate.checkoutStartedAt !== undefined) return true;
    // Older orders only have the session on the transaction. An order reserved
    // before Stripe failed to start never had a payment in progress.
    const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', candidate._id)).first();
    if (tx?.stripeCheckoutSessionId) return true;
  }
  return false;
}

const reservedStep = (ctx: QueryCtx, orderId: Id<'orders'>, step: CartStep) =>
  ctx.db.query('recoveryEmails').withIndex('by_sequence',
    q => q.eq('sequence.orderId', orderId).eq('sequence.step', step)).first();

// A card decline can be followed by a deferred method on the same session.
// Move only step 1. Old jobs recheck dueAt, and a reserved send keeps its ID.
async function reschedulePaymentHelp(ctx: MutationCtx, order: Doc<'orders'>) {
  const schedule = order.recoverySchedule;
  const now = Date.now();
  if (!schedule?.some(job => job.step === 1) || !schedule.some(job => job.dueAt >= now)) return;
  const row = await reservedStep(ctx, order._id, 1);
  if (row) {
    const { status, error } = row.delivery;
    if (status !== 'pending' && !(status === 'skipped' && error === 'active_checkout') &&
        !(status === 'failed' && error === 'stripe_unavailable')) return;
  }

  const dueAt = now + DECLINE_HELP_MS;
  await ctx.db.patch(order._id, { recoverySchedule: schedule.map(job => job.step === 1 ? { ...job, dueAt } : job) });
  if (row) {
    await ctx.db.patch(row._id, { dueAt, continuationJob: undefined, delivery: { status: 'pending', attempts: row.delivery.attempts, updatedAt: now } });
    await ctx.scheduler.runAt(dueAt, internal.recovery.deliver, { recoveryId: row._id });
  } else {
    await ctx.scheduler.runAt(dueAt, internal.recovery.sendAutomatic, { orderId: order._id, step: 1 });
  }
  for (const job of schedule) {
    if (job.step !== 1 && job.dueAt < dueAt + CART_EMAIL_GAP_MS) {
      await reserve(ctx, order, order, job.step, job.dueAt, 'superseded');
    }
  }
}

// Keep the pause between sequences separate from the absolute times of the steps.
// A late webhook only schedules the latest overdue step, and records the rest.
export async function scheduleRecovery(ctx: MutationCtx, order: Doc<'orders'>, intentId?: string) {
  const key = order.buyerEmailKey;
  const declined = order.status === 'failed' || (order.status === 'pending' && Boolean(intentId));
  if ((!declined && order.status !== 'expired') || order.parentOrderId || !key || !order.buyer?.email) return;
  if (order.recoveryStartedAt !== undefined) {
    if (order.status === 'failed' && order.recoveryDecline?.emailKey === key) await reschedulePaymentHelp(ctx, order);
    return;
  }
  const now = Date.now();
  const attempts = await buyerOrders(ctx, order.offerId, key, [...FAILED_STATUSES, 'pending']);
  if (attempts.some(other => other.recoveryStartedAt !== undefined && now - other.recoveryStartedAt < RECOVERY_PAUSE_MS)
      || await boughtOffer(ctx, order.storeId, key)) return;
  const schedule = emailSchedule('cart', order.checkoutStartedAt ?? Math.floor(order._creationTime));
  // Never start a brand new marketing sequence for a checkout older than its last step.
  const ended = schedule[schedule.length - 1].dueAt < now;
  // Reuse step 1 so expiry, repeat declines and retries cannot add a sixth send.
  // A delayed rejection can arrive after one or more commercial slots.
  if (declined && !ended) schedule[0].dueAt = now + DECLINE_HELP_MS;
  await ctx.db.patch(order._id, {
    recoveryStartedAt: ended ? order.checkoutStartedAt ?? order._creationTime : now,
    recoverySchedule: schedule,
    ...(!ended && emailitEnabled() && { recoveryVerification: { emailKey: key, state: 'ready' as const } }),
    ...(declined && { recoveryDecline: { emailKey: key, intentId } }),
  });
  for (const [index, { step, dueAt }] of schedule.entries()) {
    const obsolete = declined ? index > 0 && dueAt < schedule[0].dueAt + CART_EMAIL_GAP_MS : schedule[index + 1]?.dueAt <= now;
    if (ended || obsolete) {
      await reserve(ctx, order, order, step, dueAt, 'superseded');
    } else {
      await ctx.scheduler.runAfter(Math.max(0, dueAt - now), internal.recovery.sendAutomatic, { orderId: order._id, step });
    }
  }
}

async function reserve(ctx: MutationCtx, initial: Doc<'orders'>, about: Doc<'orders'>, step: CartStep, dueAt?: number, error?: string, destination: 'offer' | 'checkout' = 'checkout') {
  if (await reservedStep(ctx, initial._id, step)) return null;
  const recoveryId = await ctx.db.insert('recoveryEmails', {
    storeId: initial.storeId, emailKey: initial.buyerEmailKey!, to: about.buyer?.email ?? '',
    orderId: about._id, sequence: { orderId: initial._id, step }, dueAt,
    ...(!error ? newEmailReturn(destination) : {}),
    delivery: { status: error ? 'skipped' : 'pending', attempts: 0, updatedAt: Date.now(), error },
  });
  if (!error) await ctx.scheduler.runAfter(0, internal.recovery.deliver, { recoveryId });
  return recoveryId;
}

async function availableSale(ctx: QueryCtx, order: Doc<'orders'>) {
  const store = await ctx.db.get(order.storeId);
  const sale = store?.subdomain && (await checkoutRecord(ctx, store.subdomain))?.store;
  return sale && sale._id === order.storeId && sale.offerId === order.offerId &&
    order.items.some(item => item.role === 'main' && item.productId === sale.offer.mainProductId) ? sale : null;
}

function supersedes(later: number, earlier: number, paymentHelp: boolean) {
  return later > earlier && (!paymentHelp || later >= earlier + CART_EMAIL_GAP_MS);
}

// Run on reservation, after inference, and on every retry. A pending deferred
// payment is still pending even when the checkout session's deadline has passed.
async function inspect(ctx: QueryCtx, initial: Doc<'orders'>, step: CartStep) {
  const key = initial.buyerEmailKey!;
  const attempts = await failedOrders(ctx, initial.storeId, key);
  const paymentHelp = Boolean(initial.recoveryDecline) && step === 1;
  const order = paymentHelp ? initial : attempts[0] ?? initial;
  const sale = await availableSale(ctx, order);
  const schedule = initial.recoverySchedule;
  const dueAt = plannedEmails('cart', initial).find(job => job.step === step)?.dueAt;
  const now = Date.now();
  const openDecline = paymentHelp && initial.status === 'pending' && initial.recoveryDecline?.intentId;
  const block = await promotionBlock(ctx, key, 'cart') ?? cartVerificationBlock(initial);
  const error = initial.recoveryDecline && initial.recoveryDecline.emailKey !== key ? 'content_changed'
    : initial.recoveryDecline && initial.status === 'pending' && !openDecline ? block ?? 'active_checkout'
    : (!failed(initial) && !openDecline) || await boughtOffer(ctx, initial.storeId, key) ? 'status_changed'
    : !sale ? 'store_inactive'
    : !order.buyer?.email || emailKey(order.buyer.email) !== key ? 'no_recipient'
    : block ? block
    : !resendSettings() || !checkoutUrl(sale.subdomain!) ? 'not_configured'
    : await activeCheckout(ctx, initial, key, paymentHelp) ? 'active_checkout'
    : schedule?.some(job => job.dueAt <= now && supersedes(job.dueAt, dueAt!, paymentHelp)) ? 'superseded'
    : undefined;
  const promotion = promotionFor(sale, step);
  const destination = promotion ? 'offer' as const : 'checkout' as const;
  return { order, sale, attempts: attempts.length, dueAt, destination, error, paymentHelp, openDecline };
}

export const sendAutomatic = internalMutation({
  args: { orderId: v.id('orders'), step: v.optional(recoveryStep) },
  handler: async (ctx, { orderId, ...args }) => {
    const initial = await ctx.db.get(orderId);
    if (!initial?.buyerEmailKey || initial.parentOrderId) return null;
    const step = args.step ?? legacyCartStep(initial, Date.now());
    if (!step) return null;
    const { order, dueAt, destination, error } = await inspect(ctx, initial, step);
    if (initial.recoveryStartedAt !== undefined && dueAt === undefined) return null;
    if (initial.recoverySchedule && Date.now() < dueAt!) return null;
    // A late webhook can start verification just before the next slot. Retire
    // the previous step atomically, but never replace a possible Resend attempt.
    let recent = false;
    for (const row of await recoveriesOf(ctx, initial.storeId, initial.buyerEmailKey)) {
      if (row.delivery.status !== 'sent' && row.delivery.status !== 'pending') continue;
      if (Date.now() - (row.sentAt ?? row._creationTime) >= CART_EMAIL_GAP_MS) continue;
      if (!error && initial.recoveryVerification && row.delivery.status === 'pending' && !row.contentKey &&
          row.sequence?.orderId === orderId && dueAt !== undefined && row.dueAt !== undefined &&
          supersedes(dueAt, row.dueAt, Boolean(initial.recoveryDecline) && row.sequence.step === 1)) {
        await skipCartEmail(ctx, row, 'superseded');
      } else {
        recent = true;
      }
    }
    return reserve(ctx, initial, order, step, dueAt, error ?? (recent ? 'recent_email' : undefined), destination);
  },
});

type Context = { personal: RecoveryInput; contentKey: string; data: Recovery };
async function buildContext(ctx: QueryCtx, sale: Sale, order: Doc<'orders'>, attempts: number, step: CartStep): Promise<Context> {
  const language = sale.language;
  const content = await purchaseContent(ctx, sale);
  const products = await saleProducts(ctx, sale);
  const selected = sale.offer.upsells.filter(extra => order.items.some(item => item.role === 'upsell' && item.productId === extra.productId));
  const current = buildInitialOrder(sale, products, selected.map(extra => extra.productId));
  const items = current.items.map(({ productId, name, role }) => {
    const coverUrl = storeProductCover(products.get(productId), language);
    return { name, role, ...(coverUrl ? { coverUrl } : {}) };
  });
  const personal = await recoveryInput(ctx, { ...order, items: current.items }, { language, attempts });
  const presentation = purchasePresentation(content, language);
  const percent = promotionFor(sale, step);
  const data: Recovery = {
    step, percent, items, language, presentation,
    to: order.buyer?.email ?? '', name: order.buyer?.name ?? '',
    storeName: content?.footer?.brandName || sale.mainProductName,
    checkoutUrl: checkoutUrl(sale.subdomain!),
  };
  // Fixed payment help stays identical when the payment status or attempt count changes.
  // Personalized promotion variants share a key so a promotion change needs no new copy.
  const inputs = step === 1 && order.recoveryDecline ? data : [order._id, personal, items, presentation, sale.subdomain];
  const contentKey = await commercialFingerprint(JSON.stringify(inputs));
  return { personal, contentKey, data };
}

function chooseCopy(batch: GeneratedCopies | null, step: CartStep, percent?: number) {
  return (percent ? batch?.promoCopiesByStep : batch?.copiesByStep)?.[step] ?? undefined;
}

type Prepared = { verify: string; sessionId: string; orderId: Id<'orders'>; attempts: number } | MailboxRequest |
  { personal: RecoveryInput; key: string } | { data: Recovery; attempts: number } | null;
// Before calling Resend, atomically recheck the order and freeze the selected
// text. A retry sends the same message or is omitted if its terms changed.
export const prepare = internalMutation({
  args: { recoveryId: v.id('recoveryEmails'), key: v.optional(v.string()), verifiedIntent: v.optional(v.string()),
    generated: v.optional(v.object({ copiesByStep, promoCopiesByStep: v.optional(copiesByStep) })) },
  handler: async (ctx, { recoveryId, key, generated, verifiedIntent }): Promise<Prepared> => {
    const row = await ctx.db.get(recoveryId);
    if (!row || row.delivery.status !== 'pending' || (row.dueAt ?? 0) > Date.now()) return null;
    const skip = (error: string) => skipCartEmail(ctx, row, error);
    const initial = row.sequence && await ctx.db.get(row.sequence.orderId);
    if (!row.sequence || !initial || initial.buyerEmailKey !== row.emailKey || initial.parentOrderId) return skip('content_changed');
    const { step } = row.sequence;
    const { order, sale, attempts, destination, error, paymentHelp, openDecline } = await inspect(ctx, initial, step);
    if (error || !sale) return skip(error ?? 'store_inactive');
    if (row.orderId !== order._id || row.to !== order.buyer?.email) return skip('content_changed');
    if (openDecline && verifiedIntent !== openDecline) {
      if (verifiedIntent !== undefined) return skip('active_checkout');
      const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
      if (!tx?.stripeCheckoutSessionId || tx.status !== 'pending') return skip('active_checkout');
      return { verify: openDecline, sessionId: tx.stripeCheckoutSessionId, orderId: order._id, attempts: row.delivery.attempts + 1 };
    }
    const check = await checkCartAddress(ctx, initial, row);
    if (check === 'wait') return null;
    if (typeof check === 'string') return skip(check);
    if (check) return check;
    const { personal, contentKey, data } = await buildContext(ctx, sale, order, attempts, step);
    const signature = contentKey + ':' + (data.percent ?? '');
    if ((key && key !== contentKey) || (row.contentKey && row.contentKey !== signature)) return skip('content_changed');
    const cached = (await recoveriesOf(ctx, row.storeId, row.emailKey)).find(previous =>
      previous.orderId === row.orderId && previous.contentKey?.startsWith(contentKey + ':') && previous.copiesByStep);
    if (!paymentHelp && !row.copy && !cached && !key) return { personal, key: contentKey };
    const batch = cached?.copiesByStep ? { copiesByStep: cached.copiesByStep, promoCopiesByStep: cached.promoCopiesByStep } : generated;
    const copy = paymentHelp ? 'fixed' : row.copy ?? chooseCopy(batch ?? null, step, data.percent) ?? 'fixed';
    if (paymentHelp) data.declineSupportUrl = supportUrl(sale.subdomain!);
    const link = row.returnToken ? { returnToken: row.returnToken, destination } : newEmailReturn(destination);
    await ctx.db.patch(recoveryId, { ...link, copy, advertisedPercent: data.percent, contentKey: signature, ...generated });
    data.checkoutUrl = commercialUrl(sale.subdomain!, link);
    data.unsubscribe = unsubscribeUrls(sale.subdomain!, row._id);
    if (copy !== 'fixed') data.copy = copy;
    return { data, attempts: row.delivery.attempts + 1 };
  },
});

export const record = internalMutation({
  args: { recoveryId: v.id('recoveryEmails'), status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()), messageId: v.optional(v.string()) },
  handler: async (ctx, { recoveryId, status, attempts, error, retryInMs, messageId }) => {
    const row = await ctx.db.get(recoveryId);
    if (row?.delivery.status !== 'pending' || row.delivery.attempts + 1 !== attempts) return;
    const now = Date.now();
    await ctx.db.patch(recoveryId, {
      delivery: { status, attempts, updatedAt: now, error },
      continuationJob: undefined,
      ...(retryInMs !== undefined ? { dueAt: now + retryInMs } : {}),
      ...(status === 'sent' ? { sentAt: now, messageId } : {}),
    });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.recovery.deliver, { recoveryId });
  },
});

export const finishVerification = internalMutation({
  args: { verificationId: v.id('emailVerifications'), result: v.optional(verificationResult) },
  handler: (ctx, { verificationId, result }) => finishCartCheck(ctx, verificationId, result),
});

export const checkContinuation = internalMutation({
  args: { recoveryId: v.id('recoveryEmails'), jobId: v.id('_scheduled_functions'), run: v.number() },
  handler: checkCartContinuation,
});

export const deliver = internalAction({
  args: { recoveryId: v.id('recoveryEmails') },
  handler: async (ctx, { recoveryId }) => {
    let prepared: Prepared = await ctx.runMutation(internal.recovery.prepare, { recoveryId });
    if (prepared && 'verify' in prepared) {
      const { verify, sessionId, orderId, attempts } = prepared;
      const declined = await stillDeclined(orderId, sessionId, verify);
      if (declined === null) {
        const retry = nextDelivery({ ok: false, error: 'stripe_unavailable', retryable: true }, attempts);
        await ctx.runMutation(internal.recovery.record, { recoveryId, attempts, ...retry });
        return;
      }
      prepared = await ctx.runMutation(internal.recovery.prepare, { recoveryId, verifiedIntent: declined ? verify : '' });
    }
    if (prepared && 'verificationId' in prepared) {
      const result = await verifyMailbox(prepared.email);
      await ctx.runMutation(internal.recovery.finishVerification, { verificationId: prepared.verificationId, result });
      return;
    }
    if (prepared && 'personal' in prepared) {
      const generated = await generateRecoveryCopies(prepared.personal);
      prepared = await ctx.runMutation(internal.recovery.prepare, { recoveryId, key: prepared.key, generated: generated ?? undefined });
    }
    const settings = resendSettings();
    if (!settings || !prepared || !('data' in prepared)) return;
    const { data, attempts } = prepared;
    const result = await sendEmail(settings.apiKey, { ...recoveryEmail(data), from: settings.marketingFrom, replyTo: settings.replyTo }, `recovery-${recoveryId}`);
    if (result.ok === false) console.error('Resend recovery email failed', result.error, attempts);
    await ctx.runMutation(internal.recovery.record, { recoveryId, attempts, ...nextDelivery(result, attempts), ...(result.ok && { messageId: result.id }) });
  },
});

// Preview the current offer without creating a return token or sending an email.
export const previewContext = internalQuery({
  args: { storeId: v.id('stores'), email: v.string(), step: recoveryStep },
  handler: async (ctx, { storeId, email, step }) => {
    const key = emailKey(email);
    const attempts = key ? await failedOrders(ctx, storeId, key) : [];
    const sale = attempts.length && await availableSale(ctx, attempts[0]);
    return sale ? await buildContext(ctx, sale, attempts[0], attempts.length, step) : null;
  },
});

export const preview = internalAction({
  args: { storeId: v.id('stores'), email: v.string(), step: v.optional(recoveryStep) },
  handler: async (ctx, { step = 1, ...args }): Promise<
    { error: string } | { step: CartStep; personalized: boolean; sentToClaude: RecoveryInput; subject: string; text: string; html: string }
  > => {
    const context: Context | null = await ctx.runQuery(internal.recovery.previewContext, { ...args, step });
    if (!context) return { error: 'Esta persona no tiene un checkout fallido disponible en este mercado.' };
    const copy = chooseCopy(await generateRecoveryCopies(context.personal), step, context.data.percent);
    const message = recoveryEmail({ ...context.data, copy });
    return { step, personalized: Boolean(copy), sentToClaude: context.personal, subject: message.subject, text: message.text, html: message.html };
  },
});
