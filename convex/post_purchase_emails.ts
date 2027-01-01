import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, mutation, query, type Doc, type MutationCtx, type QueryCtx } from './lib/functions';
import { emailKey } from './lib/buyer_email';
import { openPostPurchase, postAvailability, postOfferAttempts, unlockedStage } from './lib/post_purchase';
import { BOUGHT_STATUSES, buyerOrders } from './lib/buyer_orders';
import { publicStoreName } from './lib/sale';
import { buildPostPurchaseView } from './lib/sale_view';
import { chargeFor } from './fx';
import { localAmount } from '../shared/local-prices.js';
import { postPurchaseStage } from '../shared/post-purchase.js';
import { purchaseContent } from './lib/purchase';
import { resendSettings, sendEmail } from './lib/resend';
import { nextDelivery } from './lib/email_delivery';
import { commercialUrl, postPurchaseEmail, unsubscribeUrls, type PostPurchaseOffer } from './lib/email_templates';
import { newEmailReturn } from './lib/email_returns';
import { recoveryInput, type RecoveryInput } from './lib/recovery_profile';
import { commercialFingerprint } from './lib/commercial_text';
import { generateRecoveryCopies } from './lib/recovery_ai';
import { optOut, optedOut, promotionBlock } from './lib/opt_outs';
import { copiesByStep, emailStatus, postPurchaseStep } from './schema';
import { popupOptions } from '../shared/purchase-copy.js';
import { purchasePresentation } from '../shared/checkout-content.js';
import { deliveryState } from '../shared/recovery.js';
import { emailSchedule, plannedEmails, POST_EMAIL_GAP_MS, POST_HELP_STEP, POST_STEPS } from '../shared/email-calendar.js';

type Order = Doc<'orders'>;
type Email = Doc<'postPurchaseEmails'>;
const HELP = POST_HELP_STEP.step;
const schedule = (order: Order): NonNullable<Order['postSchedule']> => plannedEmails('post', order);
const emails = (ctx: QueryCtx, order: Order) => ctx.db.query('postPurchaseEmails').withIndex('by_order', q => q.eq('orderId', order._id)).collect();
// These emails only follow the attempts at the offer, not everything bought after the purchase.
const children = async (ctx: QueryCtx, order: Order) => postOfferAttempts(await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect());
const payment = (ctx: QueryCtx, order: Order) => ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
const started = (order: Order) => order.checkoutStartedAt ?? order._creationTime;
const failed = (child: Order) => child.status === 'expired' || child.status === 'failed';

async function active(ctx: QueryCtx, attempts: Order[]) {
  for (const child of attempts) {
    if (child.status === 'pending' && (child.checkoutStartedAt !== undefined || (await payment(ctx, child))?.stripeCheckoutSessionId)) return true;
  }
  return false;
}

async function promotion(ctx: QueryCtx, order: Order, attempts: Order[]) {
  const { sale, reason } = await postAvailability(ctx, order, attempts);
  if (!sale) return { reason };
  const content = await purchaseContent(ctx, sale);
  const options = popupOptions(content);
  if (!options.postEmails) return { reason: 'offer_inactive' };
  return { sale, content, options };
}

// A paid child also resolves a previously deferred reminder.
export async function schedulePostPurchaseEmails(ctx: MutationCtx, orderId: Order['_id']) {
  const order = await ctx.db.get(orderId);
  // A purchase from the app neither starts these emails nor moves the ones under way.
  if (order?.fromApp) return;
  if (order?.parentOrderId) {
    const parent = await ctx.db.get(order.parentOrderId);
    if (parent?.postSchedule?.some(job => job.step === HELP && job.dueAt <= Date.now())) {
      await ctx.scheduler.runAfter(0, internal.post_purchase_emails.sendStep, { orderId: parent._id, step: HELP });
    }
    return;
  }
  const key = order?.buyerEmailKey;
  if (!order || !key || order.postEmailsStartedAt !== undefined) return;
  const sale = await openPostPurchase(ctx, order);
  if (!sale || !popupOptions(await purchaseContent(ctx, sale)).postEmails) return;
  const earlier = await buyerOrders(ctx, order.offerId, key, [...BOUGHT_STATUSES]);
  if (earlier.some(other => other.postEmailsStartedAt !== undefined)) return;
  const paidAt = (await payment(ctx, order))?.paidAt;
  if (paidAt === undefined) return;
  const postSchedule = emailSchedule('post', paidAt);
  await ctx.db.patch(orderId, { postEmailsStartedAt: paidAt, postSchedule });
  for (const { step, dueAt } of postSchedule) await ctx.scheduler.runAt(dueAt, internal.post_purchase_emails.sendStep, { orderId, step });
}

// A single conditional slot, independent of the number of failed children. A second
// failure wakes an earlier job that found an active checkout. It never advances the clock.
export async function schedulePostPaymentHelp(ctx: MutationCtx, childOrderId: Order['_id']) {
  const child = await ctx.db.get(childOrderId);
  if (!child?.parentOrderId || !failed(child)) return;
  const parent = await ctx.db.get(child.parentOrderId);
  if (!parent?.buyerEmailKey || parent.status !== 'paid' || parent.postEmailsStartedAt === undefined) return;
  if ((await emails(ctx, parent)).some(row => row.step === HELP || row.includesHelp)) return;
  const dueAt = Math.max(...(await children(ctx, parent)).filter(failed).map(started)) + POST_HELP_STEP.delayMs;
  await planHelp(ctx, parent, dueAt);
}

async function planHelp(ctx: MutationCtx, parent: Order, dueAt: number, combined = false) {
  const postSchedule = [...schedule(parent).filter(job => job.step !== HELP), { step: HELP, dueAt }];
  await ctx.db.patch(parent._id, { postSchedule });
  if (!combined) await ctx.scheduler.runAt(Math.max(Date.now(), dueAt), internal.post_purchase_emails.sendStep, { orderId: parent._id, step: HELP });
}

function inProgress(row: Email, now: number) {
  return row.delivery.status === 'pending' && deliveryState({ ...row.delivery, dueAt: row.dueAt }, false, now).id !== 'error';
}

// If a commercial send owns this time slot it consumes the help job atomically.
// Otherwise measure spacing from acceptance, even if a retry delayed that acceptance.
async function waitForCommercial(ctx: MutationCtx, order: Order, rows: Email[]) {
  const now = Date.now();
  const upcoming = schedule(order).find(job => job.step !== HELP && job.dueAt >= now && job.dueAt < now + POST_EMAIL_GAP_MS &&
    !rows.some(row => row.step === job.step));
  if (upcoming) {
    await planHelp(ctx, order, upcoming.dueAt, true);
    return true;
  }
  const next = Math.max(0, ...rows.map(row => row.delivery.status === 'sent' ? (row.sentAt ?? row.delivery.updatedAt) + POST_EMAIL_GAP_MS
    : inProgress(row, now) ? now + POST_EMAIL_GAP_MS : 0));
  if (next <= now) return false;
  await planHelp(ctx, order, next);
  return true;
}

export const sendStep = internalMutation({
  args: { orderId: v.id('orders'), step: postPurchaseStep },
  handler: async (ctx, { orderId, step }) => {
    const order = await ctx.db.get(orderId);
    if (!order || order.parentOrderId) return null;
    const planned = schedule(order);
    const job = planned.find(item => item.step === step);
    if (!job || job.dueAt > Date.now()) return null;
    const rows = await emails(ctx, order);
    if (rows.some(row => row.step === step)) return null;
    const attempts = await children(ctx, order);
    const promo = await promotion(ctx, order, attempts);
    // This belongs to the buyer even if they opted out or delivery fails.
    if (promo.options?.postFinal && POST_STEPS.find(item => item.step === step)?.unlockFinal) {
      await ctx.db.patch(orderId, { postFinalAt: order.postFinalAt ?? Date.now() });
    }
    const busy = await active(ctx, attempts);
    const validBuyer = order.buyerEmailKey && order.buyerEmailKey === emailKey(order.buyer?.email);
    const reason = promo.reason ?? await promotionBlock(ctx, order.buyerEmailKey, 'post')
      ?? (!validBuyer || !resendSettings() ? 'not_configured' : undefined);
    // A retry can push acceptance of a standalone reminder close to the next
    // commercial email. Defer that email without moving the price unlock.
    const reminder = rows.find(item => item.step === HELP);
    const reminderAt = reminder && inProgress(reminder, Date.now()) ? Date.now() : reminder?.sentAt;
    if (!reason && reminderAt !== undefined && reminderAt + POST_EMAIL_GAP_MS > Date.now()) {
      const dueAt = reminderAt + POST_EMAIL_GAP_MS;
      await ctx.db.patch(orderId, { postSchedule: planned.map(item => item.step === step ? { step, dueAt } : item) });
      await ctx.scheduler.runAt(dueAt, internal.post_purchase_emails.sendStep, { orderId, step });
      return null;
    }
    if (step === HELP && !reason) {
      if (busy) {
        await planHelp(ctx, order, Date.now() + POST_EMAIL_GAP_MS);
        return null;
      }
      if (await waitForCommercial(ctx, order, rows)) return null;
    }
    const helpDue = planned.some(item => item.step === HELP && item.dueAt <= Date.now());
    const helpPending = step !== HELP && helpDue && !rows.some(row => row.step === HELP || row.includesHelp);
    const combine = helpPending && !busy;
    const attempt = (combine || step === HELP) ? attempts.filter(failed).sort((a, b) => started(b) - started(a))[0] : null;
    if (helpPending && busy) {
      await planHelp(ctx, order, Date.now() + POST_EMAIL_GAP_MS);
    }
    if (combine) await ctx.db.patch(orderId, { postSchedule: planned.filter(item => item.step !== HELP) });
    const error = reason ?? (busy ? 'active_checkout' : step === HELP && !attempt ? 'status_changed' : undefined);
    const emailId = await ctx.db.insert('postPurchaseEmails', {
      storeId: order.storeId, orderId, step, dueAt: job.dueAt, to: order.buyer?.email ?? '', emailKey: order.buyerEmailKey,
      ...(combine ? { includesHelp: true } : {}), attemptOrderId: attempt?._id,
      ...(!error ? newEmailReturn('post') : {}),
      delivery: { status: error ? 'skipped' : 'pending', attempts: 0, updatedAt: Date.now(), ...(error ? { error } : {}) },
    });
    if (!error) await ctx.scheduler.runAfter(0, internal.post_purchase_emails.deliver, { emailId });
    return emailId;
  },
});

type Preparation = { personal: RecoveryInput; contentKey: string } | { message: PostPurchaseOffer; attempts: number } | null;

// Run again after Claude, and on every retry. Only the model's arguments are cached;
// the price, wheel and link come from the offer and paid purchase right now.
export const prepare = internalMutation({
  args: { emailId: v.id('postPurchaseEmails'), generated: v.optional(v.object({ contentKey: v.string(), copiesByStep: v.optional(copiesByStep) })) },
  handler: async (ctx, { emailId, generated }): Promise<Preparation> => {
    const row = await ctx.db.get(emailId);
    if (!row || row.delivery.status !== 'pending' || (row.dueAt ?? 0) > Date.now()) return null;
    const skip = async (error: string) => {
      await ctx.db.patch(emailId, { delivery: { status: 'skipped', attempts: row.delivery.attempts, updatedAt: Date.now(), error } });
      return null;
    };
    const order = await ctx.db.get(row.orderId);
    if (!order?.buyerEmailKey || order.storeId !== row.storeId || order.buyerEmailKey !== emailKey(row.to) || order.buyerEmailKey !== emailKey(order.buyer?.email)) return skip('status_changed');
    const attempts = await children(ctx, order);
    const promo = await promotion(ctx, order, attempts);
    const { sale, content } = promo;
    if (!sale || !content) return skip(promo.reason ?? 'offer_inactive');
    const block = await promotionBlock(ctx, order.buyerEmailKey, 'post');
    if (block) return skip(block);
    if (!resendSettings()) return skip('not_configured');
    if (await active(ctx, attempts)) {
      if (row.step !== HELP && !row.includesHelp) return skip('active_checkout');
      const dueAt = Date.now() + POST_EMAIL_GAP_MS;
      await ctx.db.patch(emailId, { dueAt, delivery: { ...row.delivery, updatedAt: Date.now() } });
      await ctx.scheduler.runAt(dueAt, internal.post_purchase_emails.deliver, { emailId });
      return null;
    }
    const view = await buildPostPurchaseView(ctx, sale, content);
    if (!view) return skip('offer_inactive');
    const sessionId = (await payment(ctx, order))?.stripeCheckoutSessionId;
    if (!sessionId || !sale.subdomain) return skip('not_configured');
    const benefits = view.content.postPurchaseBenefits;
    const personal = await recoveryInput(ctx, order, {
      language: sale.language, attempts: attempts.length,
      post: { name: view.name, description: view.description,
        benefits: benefits.enabled ? benefits.items.map((item: { title: string; description: string }) => [item.title, item.description].filter(Boolean).join(' ')) : [] },
    });
    const contentKey = await commercialFingerprint(JSON.stringify(personal));
    const batch = generated?.contentKey === contentKey ? generated.copiesByStep
      : (await emails(ctx, order)).find(item => item.contentKey?.startsWith(contentKey + ':') && item.copiesByStep)?.copiesByStep;
    if (!row.copy && !batch && !generated) return { personal, contentKey };
    const copy = row.copy ?? batch?.[row.step] ?? 'fixed';
    const link = row.returnToken ? undefined : newEmailReturn('post');
    const url = commercialUrl(sale.subdomain, link ?? row, sessionId);
    if (!url) return skip('not_configured');
    const stage = unlockedStage(order, sale.postPurchase);
    const { price, percent, reference } = postPurchaseStage(view, stage);
    const charge = await chargeFor(ctx, { items: [{ price }], total: price }, order.currency);
    const { total, currency } = charge;
    const local = 'base' in charge ? { currency, rate: charge.base.rate } : null;
    const original = localAmount(reference ?? price, local);
    // A comparison price alone doesn't unlock a wheel prize.
    const discounted = percent > 0 && original > total;
    const message: PostPurchaseOffer = {
      to: row.to, name: order.buyer?.name ?? '', language: sale.language, step: row.step, includesHelp: row.includesHelp,
      copy: copy === 'fixed' ? undefined : copy,
      storeName: await publicStoreName(ctx, sale, content.footer?.brandName, order.items),
      presentation: purchasePresentation(content, sale.language),
      product: { name: view.name, description: view.description, coverUrl: view.coverUrl ?? '' },
      price: { total, currency, ...(original > total ? { original } : {}) },
      percent: discounted ? percent : 0,
      kind: discounted ? (stage === 'final' ? 'final' : 'won')
        : stage === 'offer' && !order.postPaymentStartedAt && view.downsellPercent && popupOptions(content).postDownsell ? 'spin' : 'offer',
      url, unsubscribe: unsubscribeUrls(sale.subdomain, emailId),
    };
    // Resend requires an identical payload for the same idempotency key.
    const signature = contentKey + ':' + await commercialFingerprint(JSON.stringify(message));
    if (row.contentKey && row.contentKey !== signature) return skip('content_changed');
    await ctx.db.patch(emailId, { copy, contentKey: signature, emailKey: order.buyerEmailKey, ...link,
      ...(generated?.copiesByStep && generated.contentKey === contentKey ? { copiesByStep: generated.copiesByStep } : {}) });
    return { attempts: row.delivery.attempts + 1, message };
  },
});

export const record = internalMutation({
  args: { emailId: v.id('postPurchaseEmails'), status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()), messageId: v.optional(v.string()) },
  handler: async (ctx, { emailId, status, attempts, error, retryInMs, messageId }) => {
    const row = await ctx.db.get(emailId);
    if (!row || row.delivery.status !== 'pending' || row.delivery.attempts + 1 !== attempts) return;
    const now = Date.now();
    await ctx.db.patch(emailId, { delivery: { status, attempts, updatedAt: now, ...(error ? { error } : {}) },
      ...(retryInMs !== undefined ? { dueAt: now + retryInMs } : {}),
      ...(status === 'sent' ? { sentAt: now, messageId } : {}) });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.post_purchase_emails.deliver, { emailId });
  },
});

export const deliver = internalAction({
  args: { emailId: v.id('postPurchaseEmails') },
  handler: async (ctx, { emailId }) => {
    let data: Preparation = await ctx.runMutation(internal.post_purchase_emails.prepare, { emailId });
    if (data && 'personal' in data) {
      const generated = await generateRecoveryCopies(data.personal);
      data = await ctx.runMutation(internal.post_purchase_emails.prepare, { emailId, generated: { contentKey: data.contentKey, ...generated } });
    }
    const settings = resendSettings();
    if (!settings || !data || !('message' in data)) return;
    const { attempts, message } = data;
    const result = await sendEmail(settings.apiKey, { ...postPurchaseEmail(message), from: settings.marketingFrom, replyTo: settings.replyTo }, `post-purchase-${emailId}`);
    if (result.ok === false) console.error('Resend post-purchase email failed', result.error, attempts);
    await ctx.runMutation(internal.post_purchase_emails.record, { emailId, attempts, ...nextDelivery(result, attempts), ...(result.ok ? { messageId: result.id } : {}) });
  },
});

// ---------------------------------------------------------------------------------------
// Unsubscribing. The id of the email is the key: only whoever received it has it.

async function emailOf(ctx: QueryCtx, id: string) {
  const emailId = ctx.db.normalizeId('postPurchaseEmails', id) ?? ctx.db.normalizeId('recoveryEmails', id);
  const row = emailId && await ctx.db.get(emailId);
  // An old post email may not have an indexed key. Use the address that
  // received the message, even if the buyer later corrected their contact.
  return row ? { row, key: row.emailKey ?? emailKey(row.to) } : null;
}

// What /baja shows, in the store's language and color. `stopped`: they already asked.
export const unsubscribePage = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const found = await emailOf(ctx, id);
    const store = found && await ctx.db.get(found.row.storeId);
    if (!found?.key || !store) return null;
    const content = await purchaseContent(ctx, store);
    return { presentation: purchasePresentation(content, store.language), storeName: await publicStoreName(ctx, store, content.footer?.brandName), stopped: await optedOut(ctx, found.key) };
  },
});

async function stop(ctx: MutationCtx, id: string) {
  const found = await emailOf(ctx, id);
  if (!found?.key) return false;
  await optOut(ctx, found.key);
  return true;
}
export const unsubscribe = mutation({ args: { id: v.string() }, handler: async (ctx, { id }): Promise<boolean> => await stop(ctx, id) });
// The mail client's own «unsubscribe» button (List-Unsubscribe-Post), through http.ts.
export const oneClick = internalMutation({ args: { id: v.string() }, handler: async (ctx, { id }): Promise<boolean> => await stop(ctx, id) });
