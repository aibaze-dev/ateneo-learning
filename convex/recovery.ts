import { storeProductDescription, storeProductName } from '../shared/product-copy.js';
import { v } from 'convex/values';
import { buyerOrders } from './lib/buyer_orders';
import { isSelling, marketName } from './lib/sale';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, query } from './lib/functions';
import type { Doc, Id, MutationCtx, QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { emailKey } from './lib/buyer_email';
import { inStoreLanguage, purchaseContent } from './lib/landing_records';
import { storeQuiz } from './lib/quiz_records';
import { resendSettings, sendEmail } from './lib/resend';
import { checkoutUrl, recoveryEmail, type Recovery } from './emails';
import { emailStatus, recoveryCopy, recoveryStep } from './schema';
import { landingProfile, plain, quizProfile, type RecoveryProfile } from './lib/recovery_profile';
import { personalizeRecovery, type RecoveryCopy, type RecoveryInput } from './lib/recovery_ai';
import { isRecoveryError, RECOVERY_DELAYS_MS, RECOVERY_PAUSE_MS } from '../shared/recovery.js';

// "Checkouts fallidos" in the panel: people who typed their email in the checkout and never
// bought, and the recovery emails they get on their own. The panel only watches. One person
// per email (ignoring case and spaces) with an expired or rejected order in the store and no
// paid, held or refunded one in any store of its offer. Post-purchase offers are left out: whoever saw one had paid.
const FAILED_STATUSES = ['expired', 'failed'] as const;
const BOUGHT_STATUSES = ['paid', 'needs_review', 'refunded'] as const;
const LIST_LIMIT = 300;
// The panel shows "100+" past this many.
const COUNT_LIMIT = 100;
const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 60_000;
// An automatic email is left out when another one went out this recently.
const AUTOMATIC_GAP_MS = 12 * 3_600_000;
// Emails planned for the orders that started theirs before `recoverySteps` was saved.
const LEGACY_STEPS = 2;

// Someone who bought the offer in any of its stores already has it: a checkout they left in
// another market is not chased.
async function hasBought(ctx: QueryCtx, storeId: Id<'stores'>, key: string) {
  const store = await ctx.db.get(storeId);
  return store ? (await buyerOrders(ctx, store.offerId, key, [...BOUGHT_STATUSES])).length > 0 : false;
}

// Failed checkout orders of one email (or every email when `key` is absent), newest first.
async function failedOrders(ctx: QueryCtx, storeId: Id<'stores'>, key?: string) {
  const orders = await Promise.all(FAILED_STATUSES.map(status => ctx.db.query('orders')
    .withIndex('by_store_status_email', q => key ? q.eq('storeId', storeId).eq('status', status).eq('buyerEmailKey', key) : q.eq('storeId', storeId).eq('status', status).gt('buyerEmailKey', ''))
    .take(2000)));
  return orders.flat().filter(order => !order.parentOrderId && order.buyer?.email).sort((a, b) => b._creationTime - a._creationTime);
}

// When the last email that went out (or is going out) to this person was, 0 if none. `emails`: newest first.
const lastEmailAt = (emails: Doc<'recoveryEmails'>[]) =>
  emails.find(email => email.delivery.status === 'sent' || email.delivery.status === 'pending')?._creationTime ?? 0;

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

// "Checkouts fallidos": every person whose automatic emails started, newest first, with what
// happened to each one. An email without a row yet has `status: null`; the panel tells from
// `dueAt` whether it is still to come or should have gone out. One that was never planned (the
// checkout failed when there were fewer emails) comes as left out, with `not_planned`.
export const automation = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const orders = await ctx.db.query('orders').withIndex('by_store_recovery', q => q.eq('storeId', storeId).gt('recoveryStartedAt', 0)).order('desc').take(LIST_LIMIT);
    const rows = await Promise.all(orders.map(async order => {
      const startedAt = order.recoveryStartedAt!;
      const key = order.buyerEmailKey!;
      const recoveries = await recoveriesOf(ctx, storeId, key);
      return {
        _id: order._id,
        email: order.buyer?.email ?? '',
        name: order.buyer?.name ?? '',
        startedAt,
        status: order.status,
        bought: await hasBought(ctx, storeId, key),
        currency: order.currency,
        total: order.total,
        items: order.items.map(item => ({ name: item.name, role: item.role })),
        attribution: order.attribution ?? null,
        emails: RECOVERY_DELAYS_MS.map((delay, index) => {
          const sent = recoveries.find(row => row.sequence?.orderId === order._id && row.sequence.step === index + 1);
          const planned = index < (order.recoverySteps ?? LEGACY_STEPS);
          return {
            dueAt: startedAt + delay,
            status: sent?.delivery.status ?? (planned ? null : 'skipped'),
            error: sent?.delivery.error ?? (planned ? '' : 'not_planned'),
            updatedAt: sent?.delivery.updatedAt ?? null,
            personalized: Boolean(sent?.copy && sent.copy !== 'fixed'),
          };
        }),
      };
    }));
    // Failed before the emails were automatic: they get none, and the panel says how many.
    let untracked = 0;
    for (const [key, failed] of await failedByEmail(ctx, storeId)) {
      if (untracked > COUNT_LIMIT) break;
      if (failed.some(order => order.recoveryStartedAt !== undefined) || await hasBought(ctx, storeId, key)) continue;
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
      const found = await Promise.all((['failed', 'skipped'] as const).map(status => ctx.db.query('recoveryEmails')
        .withIndex('by_store_delivery', q => q.eq('storeId', store._id).eq('delivery.status', status).gt('_creationTime', since)).order('desc').take(500)));
      const failed = found.flat().some(row => row.sequence && isRecoveryError(row.delivery.status, row.delivery.error));
      return failed ? { storeId: store._id, name: await marketName(ctx, store) } : null;
    }));
    return { stores: rows.filter(row => row !== null) };
  },
});

// Called by the Stripe webhook, in the same mutation that marks the order as expired or rejected:
// plans the automatic emails for whoever left their email. Each one checks again before going out.
export async function scheduleRecovery(ctx: MutationCtx, orderId: Id<'orders'>) {
  const order = await ctx.db.get(orderId);
  const key = order?.buyerEmailKey;
  if (!order || !key || order.parentOrderId) return;
  const now = Date.now();
  // One sequence per person and offer: a checkout left in another of its markets within the
  // pause does not start a second one.
  const started = (await buyerOrders(ctx, order.offerId, key, [...FAILED_STATUSES])).some(other => other.recoveryStartedAt !== undefined && now - other.recoveryStartedAt < RECOVERY_PAUSE_MS);
  if (started || await hasBought(ctx, order.storeId, key)) return;
  await ctx.db.patch(orderId, { recoveryStartedAt: now, recoverySteps: RECOVERY_DELAYS_MS.length });
  for (const [index, delay] of RECOVERY_DELAYS_MS.entries()) await ctx.scheduler.runAfter(delay, internal.recovery.sendAutomatic, { orderId, step: (index + 1) as RecoveryStep });
}

// One automatic email. Left out when the person bought meanwhile, just got another email, or the
// store cannot send it; the reason is saved so the panel accounts for every email.
export const sendAutomatic = internalMutation({
  args: { orderId: v.id('orders'), step: v.optional(recoveryStep) },
  handler: async (ctx, { orderId, ...args }) => {
    const order = await ctx.db.get(orderId);
    const key = order?.buyerEmailKey;
    if (!order || !key) return null;
    const { storeId } = order;
    // Sends scheduled before `step` existed only carry the order.
    const step = args.step ?? (Date.now() - (order.recoveryStartedAt ?? 0) < AUTOMATIC_GAP_MS ? 1 : 2);
    const previous = await recoveriesOf(ctx, storeId, key);
    if (previous.some(row => row.sequence?.orderId === orderId && row.sequence.step === step)) return null;
    const [last] = await failedOrders(ctx, storeId, key);
    const store = await ctx.db.get(storeId);
    const reason = !last || await hasBought(ctx, storeId, key) ? 'status_changed'
      : !(await isSelling(ctx, store)) ? 'store_inactive'
      : !resendSettings() ? 'not_configured'
      : Date.now() - lastEmailAt(previous) < AUTOMATIC_GAP_MS ? 'recent_email' : undefined;
    // The email is about the person's latest attempt, which may not be the one that started these.
    const about = last ?? order;
    const recoveryId = await ctx.db.insert('recoveryEmails', {
      storeId, emailKey: key, to: about.buyer!.email, orderId: about._id, sequence: { orderId, step },
      delivery: { status: reason ? 'skipped' : 'pending', attempts: 0, updatedAt: Date.now(), ...(reason ? { error: reason } : {}) },
    });
    if (!reason) await ctx.scheduler.runAfter(0, internal.recovery.deliver, { recoveryId });
    return recoveryId;
  },
});

type RecoveryStep = 1 | 2 | 3;
type RecoveryCopies = (RecoveryCopy | null)[];
// `copySaved`: this email already has its text (a retry). `copies`: the texts Claude wrote for
// every email about this order, when an earlier one asked for them.
type RecoveryContext = Recovery & { delivery: { status: string; attempts: number }; bought: boolean; personal: RecoveryInput; step: number; copySaved?: boolean; copies?: RecoveryCopies };

// What the email needs about one failed order: the template's data and, for Claude, what the
// person told us (their quiz answers) or the pitch they saw (the classic landing).
async function buildContext(ctx: QueryCtx, storeId: Id<'stores'>, key: string, order: Doc<'orders'>): Promise<Omit<RecoveryContext, 'delivery' | 'step'> | null> {
  const store = await ctx.db.get(storeId);
  if (!store) return null;
  const landing = await ctx.db.get(order.landingId);
  // The same color, brand and legal links as the purchase email.
  const content = await purchaseContent(ctx, store);
  const language = store.language ?? '';
  const products = await Promise.all(order.items.map(item => ctx.db.get(item.productId)));
  const items = order.items.map((item, index) => ({ name: item.name, role: item.role, ...(products[index]?.coverUrl ? { coverUrl: products[index]!.coverUrl } : {}) }));
  const mainIndex = Math.max(0, order.items.findIndex(item => item.role === 'main'));
  const main = products[mainIndex];
  const description = plain(storeProductDescription(main, language), 600);
  return {
    // Bought in the meantime: the email is not sent.
    bought: await hasBought(ctx, storeId, key),
    to: order.buyer?.email ?? '', name: order.buyer?.name ?? '',
    storeName: content?.footer?.brandName || storeProductName(main, language) || items[mainIndex]?.name || '', language,
    checkoutUrl: checkoutUrl(store.subdomain || ''),
    items,
    presentation: {
      postLabels: content?.postLabels ?? {}, language,
      accentColor: content?.style?.accentColor ?? '',
      brandName: content?.footer?.brandName ?? '',
      termsUrl: content?.footer?.termsUrl ?? '',
      privacyUrl: content?.footer?.privacyUrl ?? '',
    },
    personal: {
      language, name: (order.buyer?.name ?? '').trim().slice(0, 100),
      status: order.status === 'failed' ? 'failed' : 'expired',
      attempts: (await failedOrders(ctx, storeId, key)).length,
      product: { name: order.items[mainIndex]?.name ?? '', description },
      extras: order.items.filter((_, index) => index !== mainIndex).map(item => item.name),
      profile: await personalProfile(ctx, order, landing),
    },
  };
}

async function personalProfile(ctx: QueryCtx, order: Doc<'orders'>, landing: Doc<'landings'> | null): Promise<RecoveryProfile> {
  if (order.origin === 'quiz' && order.quizSessionId) {
    // The session may have been deleted from the panel; then only the product is known.
    const session = await ctx.db.get(order.quizSessionId);
    const publication = session && await ctx.db.get(session.publicationId);
    const store = await ctx.db.get(order.storeId);
    const profile = session && publication ? quizProfile(store ? await storeQuiz(ctx, publication.content, store) : publication.content, session) : null;
    if (profile) return profile;
  }
  if (order.origin === 'classic' && landing) {
    const store = await ctx.db.get(order.storeId);
    return landingProfile(store ? await inStoreLanguage(ctx, store, landing.published) : landing.published) ?? { kind: 'product' };
  }
  return { kind: 'product' };
}

export const context = internalQuery({
  args: { recoveryId: v.id('recoveryEmails') },
  handler: async (ctx, { recoveryId }): Promise<RecoveryContext | null> => {
    const row = await ctx.db.get(recoveryId);
    const order = row && await ctx.db.get(row.orderId);
    if (!row || !order) return null;
    const data = await buildContext(ctx, row.storeId, row.emailKey, order);
    if (!data) return null;
    const step = row.sequence?.step ?? 1;
    if (row.copy) return { ...data, to: row.to, delivery: row.delivery, step, copySaved: true, ...(row.copy !== 'fixed' ? { copy: row.copy } : {}) };
    // The texts are written once per failed order: an earlier email about it may have them all.
    const written = (await recoveriesOf(ctx, row.storeId, row.emailKey)).find(other => other.copies && other.orderId === row.orderId);
    return { ...data, to: row.to, delivery: row.delivery, step, ...(written ? { copies: written.copies } : {}) };
  },
});

// Saves this email's text once, before the first attempt: a retry finds it and sends the same.
// `copies`: the texts of every email, when this one asked Claude for them.
export const saveCopy = internalMutation({
  args: { recoveryId: v.id('recoveryEmails'), copy: v.union(v.literal('fixed'), recoveryCopy), copies: v.optional(v.array(v.union(recoveryCopy, v.null()))) },
  handler: async (ctx, { recoveryId, copy, copies }) => {
    const row = await ctx.db.get(recoveryId);
    if (row && row.copy === undefined) await ctx.db.patch(recoveryId, { copy, ...(copies ? { copies } : {}) });
  },
});

// Claude's texts for every email of the sequence, in one call; null when there is no key, the
// provider failed or nothing it wrote passed validation, and the fixed texts go out.
async function writeCopies(personal: RecoveryInput): Promise<RecoveryCopies | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? await personalizeRecovery(apiKey, personal, RECOVERY_DELAYS_MS.length) : null;
}

export const record = internalMutation({
  args: { recoveryId: v.id('recoveryEmails'), status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()) },
  handler: async (ctx, { recoveryId, status, attempts, error, retryInMs }) => {
    await ctx.db.patch(recoveryId, { delivery: { status, attempts, updatedAt: Date.now(), ...(error ? { error } : {}) } });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.recovery.deliver, { recoveryId });
  },
});

// Same delivery rules as the purchase email: one idempotency key per send, temporary failures
// (429/5xx/network) retried with a growing wait, permanent ones shown in the list.
export const deliver = internalAction({
  args: { recoveryId: v.id('recoveryEmails') },
  handler: async (ctx, { recoveryId }) => {
    const data: RecoveryContext | null = await ctx.runQuery(internal.recovery.context, { recoveryId });
    if (!data || data.delivery.status !== 'pending') return;
    const attempts = data.delivery.attempts + 1;
    const done = (status: 'sent' | 'failed' | 'skipped', error?: string) =>
      ctx.runMutation(internal.recovery.record, { recoveryId, status, attempts, error });
    const settings = resendSettings();
    if (!settings) return await done('skipped', 'not_configured');
    if (data.bought) return await done('skipped', 'status_changed');
    if (!data.to) return await done('skipped', 'no_recipient');
    let copy = data.copy;
    if (!data.copySaved) {
      // Only the first email about this order asks Claude; the rest take the text it left them.
      const written = data.copies ? null : await writeCopies(data.personal);
      copy = (data.copies ?? written)?.[data.step - 1] ?? undefined;
      await ctx.runMutation(internal.recovery.saveCopy, { recoveryId, copy: copy ?? 'fixed', ...(written ? { copies: written } : {}) });
    }
    const message = recoveryEmail({ ...data, copy });
    const result = await sendEmail(settings.apiKey, { ...message, from: settings.from, replyTo: settings.replyTo }, `recovery-${recoveryId}`);
    if (result.ok === true) return await done('sent');
    console.error('Resend recovery email failed', result.error, attempts);
    if (result.retryable && attempts < MAX_ATTEMPTS) {
      return await ctx.runMutation(internal.recovery.record, { recoveryId, status: 'pending', attempts, error: result.error, retryInMs: RETRY_BASE_MS * 2 ** (attempts - 1) });
    }
    return await done('failed', result.error);
  },
});

// The email one person of the list would get, without sending it or saving anything: for trying
// the personal texts on real data (`npx convex run recovery:preview '{"storeId":…,"email":…}'`).
// `step` picks the first (default), second or third email. Each run asks Claude again, so the
// texts can change between runs.
export const previewContext = internalQuery({
  args: { storeId: v.id('stores'), email: v.string() },
  handler: async (ctx, { storeId, email }) => {
    const key = emailKey(email);
    const [last] = key ? await failedOrders(ctx, storeId, key) : [];
    return last ? await buildContext(ctx, storeId, key!, last) : null;
  },
});

export const preview = internalAction({
  args: { storeId: v.id('stores'), email: v.string(), step: v.optional(recoveryStep) },
  handler: async (ctx, { step = 1, ...args }) => {
    const data: Omit<RecoveryContext, 'delivery' | 'step'> | null = await ctx.runQuery(internal.recovery.previewContext, args);
    if (!data) return { error: 'Esta persona no tiene un checkout fallido en esta tienda.' };
    const copy = (await writeCopies(data.personal))?.[step - 1];
    const message = recoveryEmail({ ...data, ...(copy ? { copy } : {}) });
    return { step, personalized: Boolean(copy), sentToClaude: data.personal, subject: message.subject, text: message.text, html: message.html };
  },
});
