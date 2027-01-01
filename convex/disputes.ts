import Stripe from 'stripe';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, mutation, query, type Doc, type QueryCtx, type MutationCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { CONFIRMED_STATUSES } from './lib/buyer_orders';
import { settle } from './lib/settlement';
import { DAY_MS as DAY } from '../shared/analytics.js';
import { fromStripeAmount, stripeAmount } from '../shared/currencies.js';

const jobs = internal.disputes;
const LIMIT = 3;
const PAYMENT_RETRY_MS = [2000, 10000, 30000, 90000];
const liveMode = () => /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY ?? '');
type Case = Doc<'riskCases'>;
type Reservation = Doc<'preventiveRefunds'>;
const control = (ctx: QueryCtx, live: boolean) => ctx.db.query('refundControls').withIndex('by_mode', q => q.eq('live', live)).unique();
const reservation = (ctx: QueryCtx, live: boolean, id: string) => ctx.db.query('preventiveRefunds')
  .withIndex('by_charge', q => q.eq('live', live).eq('chargeId', id)).unique();

async function quota(ctx: QueryCtx, live: boolean) {
  const entries = (state: Reservation['state']) => ctx.db.query('preventiveRefunds').withIndex('by_state', q => {
    const index = q.eq('live', live).eq('state', state);
    return state === 'succeeded' ? index.gt('countedAt', Date.now() - DAY) : index;
  }).take(LIMIT);
  const [done, reserved, pending, settings] = await Promise.all([
    entries('succeeded'), entries('reserved'), entries('pending'), control(ctx, live),
  ]);
  const used = done.length + reserved.length + pending.length;
  return { used, completed: done.length, limit: LIMIT, paused: settings?.paused ?? false,
    nextAt: used >= LIMIT && done.length ? done[0].countedAt + DAY : null };
}

async function notify(ctx: MutationCtx, item: Case, outcome: string, manual = false) {
  await ctx.db.patch(item._id, { outcome, manual, unread: true, updatedAt: Date.now() });
}

export const receive = internalMutation({
  args: { eventId: v.string(), objectId: v.string(), live: v.boolean(), type: v.string(), foreign: v.boolean() },
  handler: async (ctx, { eventId, objectId, live, type, foreign }) => {
    if (await ctx.db.query('webhookEvents').withIndex('by_event', q => q.eq('stripeEventId', eventId)).first()) return;
    const blocked = foreign || live !== liveMode();
    await ctx.db.insert('webhookEvents', { stripeEventId: eventId, type, status: blocked ? 'rejected' : 'processed' });
    const prior = await ctx.db.query('riskCases').withIndex('by_object', q => q.eq('live', live).eq('objectId', objectId)).unique();
    const data = { live, objectId, eventId, radar: type.startsWith('radar.'), unread: true, updatedAt: Date.now() };
    const caseId = prior?._id ?? await ctx.db.insert('riskCases', { ...data, manual: false, status: 'new', outcome: 'Verificando en Stripe' });
    if (prior) await ctx.db.patch(caseId, data);
    if (blocked) {
      await ctx.db.patch(caseId, { manual: true, outcome: 'Cuenta o entorno sin verificar' });
      return;
    }
    await ctx.scheduler.runAfter(0, jobs.processCase, { caseId, eventId, attempt: 0 });
  },
});

export const lookup = internalQuery({
  args: { caseId: v.id('riskCases') },
  handler: (ctx, { caseId }) => ctx.db.get(caseId),
});

const snapshot = v.object({
  chargeId: v.string(), intentId: v.string(), orderId: v.string(), status: v.string(), currency: v.string(),
  amount: v.number(), disputedAmount: v.number(), refunded: v.number(), dueAt: v.optional(v.number()),
});
const task = { caseId: v.id('riskCases'), eventId: v.string(), attempt: v.number() };
const stripeId = (object: string | { id: string } | null) => typeof object === 'string' ? object : object?.id ?? '';

async function inspect(stripe: Stripe, item: Case) {
  const obj = item.radar ? await stripe.radar.earlyFraudWarnings.retrieve(item.objectId)
    : await stripe.disputes.retrieve(item.objectId);
  const chargeId = stripeId(obj.charge);
  if (!chargeId) throw new Error('Missing Stripe charge');
  const ch = await stripe.charges.retrieve(chargeId);
  if (!Number.isSafeInteger(ch.amount_refunded) || ch.amount_refunded < 0 || ch.amount_refunded > ch.amount ||
      obj.id !== item.objectId || obj.livemode !== item.live || ch.livemode !== item.live || ch.id !== chargeId ||
      !ch.paid || ch.status !== 'succeeded' || !ch.captured || ch.amount_captured !== ch.amount ||
      ('currency' in obj && obj.currency !== ch.currency)) throw new Error('Unverified charge');
  const currency = ch.currency.toUpperCase();
  const due = 'evidence_details' in obj && obj.evidence_details?.due_by;
  return {
    chargeId, intentId: stripeId(ch.payment_intent), orderId: ch.metadata?.orderId ?? '', currency,
    amount: fromStripeAmount(ch.amount, currency), refunded: fromStripeAmount(ch.amount_refunded, currency),
    disputedAmount: fromStripeAmount('amount' in obj ? obj.amount : ch.amount, currency),
    status: 'actionable' in obj ? (obj.actionable ? 'actionable' : 'inactive') : obj.status,
    ...(due ? { dueAt: due * 1000 } : {}),
  };
}

// A bank inquiry can arrive before checkout.session.completed saves the
// PaymentIntent. Metadata can justify waiting, never issuing a refund.
export const decide = internalMutation({
  args: { ...task, data: snapshot, accepted: v.optional(v.boolean()) },
  handler: async (ctx, { caseId, eventId, attempt, data: d, accepted }) => {
    const item = await ctx.db.get(caseId);
    if (!item) return;
    // The closed webhook can win the race with the response to our POST.
    // Keep the receipt independently, but never overwrite a newer case state.
    if (accepted && !item.radar && d.status === 'lost' && item.chargeId === d.chargeId &&
        item.orderId === d.orderId && !item.acceptedByAteneoAt) {
      await ctx.db.patch(caseId, { acceptedByAteneoAt: Date.now() });
    }
    if (item.eventId !== eventId) return;
    const { chargeId, status, currency, dueAt } = d;
    const live = item.live;
    const stop = (message: string, manual = true) => notify(ctx, item, message, manual);
    const tx = d.intentId && await ctx.db.query('transactions').withIndex('by_payment_intent', q => q.eq('stripePaymentIntentId', d.intentId)).unique();
    if (d.intentId && (!tx || tx.status === 'pending') && !item.manual && attempt < PAYMENT_RETRY_MS.length) {
      const id = ctx.db.normalizeId('orders', d.orderId);
      const pending = id && await ctx.db.get(id);
      if (pending && pending.status === 'pending' && pending.total === d.amount && pending.currency === currency &&
          (!tx || tx.orderId === id)) {
        await ctx.db.patch(caseId, { status, amount: d.disputedAmount, currency, dueAt, outcome: 'Esperando confirmación del pago' });
        await ctx.scheduler.runAfter(PAYMENT_RETRY_MS[attempt], jobs.processCase, { caseId, eventId, attempt: attempt + 1 });
        return;
      }
    }
    const order = tx && await ctx.db.get(tx.orderId);
    if (!tx || !order || !d.orderId || order._id !== d.orderId || tx.livemode !== live || order.status !== tx.status ||
        !CONFIRMED_STATUSES.includes(tx.status) || tx.reviewReason || order.currency !== currency ||
        tx.currency !== currency || d.amount !== tx.amount || order.total !== tx.amount || d.amount <= 0 ||
        (item.chargeId && item.chargeId !== chargeId) || (item.orderId && item.orderId !== order._id)) {
      if (!item.orderId) await ctx.db.patch(caseId, { status, amount: d.disputedAmount, currency, dueAt });
      return stop('Cobro sin pedido verificable');
    }
    // A delayed webhook must not undo a terminal result. Stripe can reverse a loss to a win.
    if ((item.status === 'won' && status !== 'won') || (item.status === 'lost' && !['won','lost'].includes(status))) return;
    await ctx.db.patch(caseId, { chargeId, orderId: order._id, amount: d.disputedAmount, currency, dueAt, status });
    // Radar is informational only, even if Stripe says the warning is actionable.
    if (item.radar) return stop('Solo aviso · sin devolución automática', false);
    const existing = await reservation(ctx, live, chargeId);
    const inFlight = existing && ['pending', 'reserved'].includes(existing.state);
    const cases = await ctx.db.query('riskCases').withIndex('by_order', q => q.eq('orderId', order._id)).collect();
    const loss = cases.reduce((total, row) => total + (row.status === 'lost' ? row.amount ?? 0 : 0), 0);
    if (loss !== (tx.disputeLoss ?? 0) || (!inFlight && d.refunded > (tx.refundedAmount ?? 0))) {
      await settle(ctx, tx, inFlight ? 0 : d.refunded, loss);
    }
    if (status === 'lost') return stop('Disputa perdida · ingresos ajustados', false);
    if (status === 'won') return stop('Disputa ganada', false);
    if (status === 'warning_closed') return stop('Consulta cerrada', false);
    if (status === 'prevented') return stop('Disputa evitada', false);
    if (status === 'under_review' || status === 'warning_under_review') return stop('En revisión por el banco', false);
    const formal = status === 'needs_response';
    if (!formal && status !== 'warning_needs_response') return stop('Revisar el estado en Stripe');
    if (inFlight) return stop('Devolución en curso · verificar conciliación');
    const refunded = Math.max(d.refunded, tx.refundedAmount ?? 0);
    if (formal) {
      if (refunded + loss + d.disputedAmount > d.amount || d.disputedAmount <= 0) return stop('Revisar el saldo antes de aceptar');
      await stop('Aceptando disputa', false);
      return { close: true as const };
    }
    if (refunded >= d.amount) return stop('Cobro ya devuelto', false);
    if (item.manual || existing) return stop('Revisar devolución retenida');
    if (loss || cases.some(row => ['needs_response','under_review'].includes(row.status))) {
      return stop('Disputa en curso o saldo en revisión');
    }
    if (refunded !== d.refunded) return stop('Verificar saldo en Stripe');
    const usage = await quota(ctx, live);
    if (usage.paused || usage.used >= LIMIT) return stop('Devolución retenida por el límite preventivo');
    const id = await ctx.db.insert('preventiveRefunds', {
      live, chargeId, caseId, amount: d.amount - refunded, prior: refunded, state: 'reserved', countedAt: Date.now(),
    });
    await stop('Devolución reservada', false);
    await ctx.scheduler.runAfter(0, jobs.refund, { id });
    // Also covers a lost POST response or a worker interrupted mid-request.
    await ctx.scheduler.runAfter(60000, jobs.checkRefund, { id, attempt: 0 });
  },
});

export const flag = internalMutation({
  args: { ...task, message: v.string() },
  handler: async (ctx, { caseId, eventId, message, attempt }) => {
    const item = await ctx.db.get(caseId);
    if (!item || item.eventId !== eventId) return;
    if (attempt >= 3) return notify(ctx, item, message, true);
    await ctx.scheduler.runAfter(10000 * 3 ** attempt, jobs.processCase, { caseId, eventId, attempt: attempt + 1 });
  },
});

function client(live: boolean) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || live !== liveMode()) throw new Error('Stripe mode mismatch');
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 0, timeout: 15000 });
}

export const processCase = internalAction({
  args: task,
  handler: async (ctx, args) => {
    const item: Case | null = await ctx.runQuery(jobs.lookup, { caseId: args.caseId });
    if (!item || item.eventId !== args.eventId) return;
    try {
      const stripe = client(item.live);
      const data = await inspect(stripe, item);
      const decision = await ctx.runMutation(jobs.decide, { ...args, data });
      if (!decision?.close) return;
      const closed = await stripe.disputes.close(item.objectId, {}, { idempotencyKey: 'accept-dispute-' + item.objectId });
      if (closed.id !== item.objectId || closed.livemode !== item.live || stripeId(closed.charge) !== data.chargeId ||
          closed.status !== 'lost') throw new Error('Check closure');
      await ctx.runMutation(jobs.decide, { ...args, data: { ...data, status: closed.status }, accepted: true });
    } catch {
      await ctx.runMutation(jobs.flag, { ...args, message: 'Verificar en Stripe · no se pudo confirmar el resultado' });
    }
  },
});

const refundArgs = { id: v.id('preventiveRefunds') };
type RefundContext = { row: Reservation; item: Case; tx: Doc<'transactions'> | null; paused: boolean };
export const refundContext = internalQuery({
  args: refundArgs,
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row || !['reserved', 'pending'].includes(row.state)) return;
    const item = await ctx.db.get(row.caseId);
    if (!item?.orderId) return;
    const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', item.orderId!)).unique();
    const paused = (await control(ctx, row.live))?.paused;
    const related = await ctx.db.query('riskCases').withIndex('by_order', q => q.eq('orderId', item.orderId)).collect();
    const formal = related.some(other => ['needs_response','under_review','lost'].includes(other.status));
    return { row, item, tx, paused: !!paused || formal };
  },
});

export const recordRefund = internalMutation({
  args: { ...refundArgs, refundId: v.optional(v.string()), state: v.union(v.literal('failed'), v.literal('pending'), v.literal('succeeded')) },
  handler: async (ctx, { id, state, refundId }) => {
    const row = await ctx.db.get(id);
    if (!row || !['reserved','pending'].includes(row.state)) return;
    const item = await ctx.db.get(row.caseId);
    if (!item?.orderId) return;
    const { live } = row;
    const now = Date.now();
    await ctx.db.patch(id, { state, refundId: refundId ?? row.refundId, countedAt: now });
    if (state === 'succeeded') {
      const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', item.orderId!)).unique();
      if (tx) await settle(ctx, tx, row.prior + row.amount);
      // Another inquiry may have seen the same pending refund.
      const related = await ctx.db.query('riskCases').withIndex('by_order', q => q.eq('orderId', item.orderId)).collect();
      for (const other of related) {
        if (other._id !== item._id && other.chargeId === row.chargeId &&
            other.status === 'warning_needs_response') {
          await notify(ctx, other, 'Cobro ya devuelto');
        }
      }
      if ((await quota(ctx, live)).completed >= LIMIT) {
        const settings = await control(ctx, live);
        const patch = { live, paused: true, pausedAt: now };
        if (settings) await ctx.db.patch(settings._id, patch);
        else await ctx.db.insert('refundControls', patch);
      }
    }
    // Never cover up a formal dispute that arrived during the refund.
    if (!item.radar && item.status !== 'warning_needs_response') return;
    if (state === 'succeeded') return notify(ctx, item, 'Devolución preventiva confirmada');
    if (state === 'pending' && row.state === 'pending') return;
    if (state === 'failed') return notify(ctx, item, 'No se completó la devolución · revisar saldo', true);
    return notify(ctx, item, 'Devolución pendiente de confirmación', true);
  },
});

function refundResult(row: Reservation, item: Case, refund: Stripe.Refund) {
  if (stripeId(refund.charge) !== row.chargeId || refund.amount !== stripeAmount(row.amount, item.currency!) ||
      refund.currency.toUpperCase() !== item.currency || refund.metadata?.ateneoReservation !== row._id) throw new Error('Unexpected refund');
  const state: Exclude<Reservation['state'], 'reserved'> = refund.status === 'succeeded' ? 'succeeded'
    : ['failed','canceled'].includes(refund.status ?? '') ? 'failed' : 'pending';
  return { id: row._id, refundId: refund.id, state };
}

export const refund = internalAction({
  args: refundArgs,
  handler: async (ctx, { id }): Promise<void> => {
    const data: RefundContext | null = await ctx.runQuery(jobs.refundContext, { id });
    if (!data || data.row.state !== 'reserved') return;
    const { row, item, tx, paused } = data;
    let posting = false;
    try {
      const stripe = client(row.live);
      const current = await inspect(stripe, item);
      if (item.radar || paused || !tx || tx.status !== 'paid' || tx.disputeLoss || tx.livemode !== row.live ||
          current.status !== 'warning_needs_response' ||
          current.chargeId !== row.chargeId || current.orderId !== item.orderId || current.intentId !== tx.stripePaymentIntentId ||
          current.currency !== item.currency || current.amount !== row.prior + row.amount || current.refunded !== row.prior ||
          (tx.refundedAmount ?? 0) !== row.prior) {
        await ctx.runMutation(jobs.recordRefund, { id, state: 'failed' });
        return;
      }
      posting = true;
      const result = await stripe.refunds.create({
        charge: row.chargeId, amount: stripeAmount(row.amount, current.currency), metadata: { ateneoReservation: id },
      }, { idempotencyKey: 'ateneo-prevent-' + row.chargeId });
      await ctx.runMutation(jobs.recordRefund, refundResult(row, item, result));
    } catch (error) {
      const rejected = !posting || (error instanceof Stripe.errors.StripeError && [400,401,402,403,404].includes(error.statusCode ?? 0));
      await ctx.runMutation(jobs.recordRefund, { id, state: rejected ? 'failed' : 'pending' });
    }
  },
});

// Never repeat an uncertain money movement. Query Stripe by our reservation
// marker, even if the worker died before storing a Stripe refund ID.
export const checkRefund = internalAction({
  args: { ...refundArgs, attempt: v.number() },
  handler: async (ctx, { id, attempt }) => {
    const data: RefundContext | null = await ctx.runQuery(jobs.refundContext, { id });
    if (!data) return;
    const { row, item } = data;
    let result;
    try {
      const stripe = client(row.live);
      const found = row.refundId ? await stripe.refunds.retrieve(row.refundId)
        : (await stripe.refunds.list({ charge: row.chargeId, limit: 100 })).data.find(r => r.metadata?.ateneoReservation === id);
      if (found) result = refundResult(row, item, found);
    } catch { /* Keep the slot until Stripe confirms the outcome. */ }
    await ctx.runMutation(jobs.recordRefund, result ?? { id, state: 'pending' });
    if ((!result || result.state === 'pending') && attempt < 12) {
      await ctx.scheduler.runAfter(Math.min(DAY, 60000 * 4 ** attempt), jobs.checkRefund, { id, attempt: attempt + 1 });
    }
  },
});

export const notices = query({
  args: { minute: v.optional(v.number()) },
  handler: async ctx => {
    await requireAdmin(ctx);
    const live = liveMode();
    const [usage, pending, unread, recent] = await Promise.all([
      quota(ctx, live),
      ctx.db.query('riskCases').withIndex('by_manual', q => q.eq('manual', true)).order('desc').take(100),
      ctx.db.query('riskCases').withIndex('by_unread', q => q.eq('unread', true)).order('desc').take(100),
      ctx.db.query('riskCases').order('desc').take(10),
    ]);
    const items = [...new Map([...pending, ...unread, ...recent].map(c => [c._id, c])).values()]
      .sort((a,b) => Number(b.manual) - Number(a.manual) || b.updatedAt - a.updatedAt);
    return { usage, unread: unread.length, items: await Promise.all(items.map(async item => {
      const order = item.orderId && await ctx.db.get(item.orderId);
      // A later warning_closed replaces the outcome, but the refund remains on its own row.
      const refund = item.chargeId && item.status.startsWith('warning_')
        ? await reservation(ctx, item.live, item.chargeId) : null;
      const refundedByAteneo = refund?.caseId === item._id && refund.state === 'succeeded' ? refund.amount : undefined;
      return { ...item, refundedByAteneo, storeId: order?.storeId, parentOrderId: order?.parentOrderId, fromApp: order?.fromApp };
    })) };
  },
});

export const read = mutation({
  args: { caseId: v.id('riskCases') },
  handler: async (ctx, { caseId }) => {
    await requireAdmin(ctx);
    await ctx.db.patch(caseId, { unread: false });
  },
});

export const resume = mutation({
  args: {},
  handler: async ctx => {
    const admin = await requireAdmin(ctx);
    const settings = await control(ctx, liveMode());
    if (settings?.paused) await ctx.db.patch(settings._id, { paused: false, resumedAt: Date.now(), resumedBy: admin.email });
  },
});
