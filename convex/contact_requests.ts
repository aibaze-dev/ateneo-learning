import { v } from 'convex/values';
import { marketName, publicStoreName } from './lib/sale';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery, mutation, query } from './lib/functions';
import { emailKey } from './lib/buyer_email';
import { BOUGHT_STATUSES, CONFIRMED_STATUSES, RETURNED_STATUSES } from './lib/buyer_orders';
import { paidDeliveries, type Delivery } from './lib/deliveries';
import { requireAdmin } from './lib/permissions';
import { checkoutRecord } from './lib/landing_records';
import { purchaseContent } from './lib/purchase';
import type { Doc, Id, QueryCtx } from './lib/functions';
import { cleanText, fail } from './lib/validation';
import { hashIp } from './lib/analytics_ip';
import { clientIp } from './lib/request_ip';
import { resendSettings, sendEmail } from './lib/resend';
import { nextDelivery } from './lib/email_delivery';
import { acknowledgementEmail, supportReplyEmail, supportReplySubject, supportUrl, type SupportReply } from './lib/email_templates';
import { emailStatus, requestStatus } from './schema';
import { purchasePresentation } from '../shared/checkout-content.js';
import { EMAIL_MAX, EMAIL_PATTERN, MESSAGE_MAX, MESSAGE_MIN, REPLY_MAX } from '../shared/limits.js';

// Public support form of a store (/soporte). No session: anyone with the link can write,
// so the server validates every field (lengths in shared/limits.js) and bounds how often one
// email or address can send.
const EMAIL_LIMIT = 3; // per email, every 10 minutes
const EMAIL_WINDOW_MS = 10 * 60_000;
const IP_LIMIT = 10; // per network address, every hour
const IP_WINDOW_MS = 60 * 60_000;
// Only orders predating buyerEmailKey need a bounded search.
const ORDER_SCAN = 500;

// ---------------------------------------------------------------------------------------
// Chat access. The buyer has no account: each conversation has a private key,
// "<request id>.<HMAC of that id>", kept in the buyer's browser (localStorage) and in the
// link of every answer email. It is derived from a server secret, so nothing secret is stored
// and the server can rebuild it for the email. Changing BETTER_AUTH_SECRET invalidates old keys.
const CHAT_NAMESPACE = 'support-chat:v1:';
export const THREAD_LIMIT = 60; // messages shown, the latest ones
const CHAT_LIMIT = 5; // buyer messages per conversation, every 10 minutes
const CHAT_WINDOW_MS = 10 * 60_000;
const BUYER_LIMIT = 30; // buyer messages kept in one conversation; then a new one is needed

function chatSecret() {
  return process.env.SUPPORT_CHAT_SECRET || process.env.BETTER_AUTH_SECRET || '';
}

async function signature(requestId: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(CHAT_NAMESPACE + requestId));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function chatKey(requestId: string) {
  const secret = chatSecret();
  return secret ? `${requestId}.${await signature(requestId, secret)}` : '';
}

// The conversation a key opens, only in the store whose address the page uses.
async function chatRequest(ctx: QueryCtx, subdomain: string, chat: string): Promise<Doc<'contactRequests'> | null> {
  const secret = chatSecret();
  const parts = chat.length <= 200 ? chat.split('.') : [];
  const [rawId, given = ''] = parts.length === 2 ? parts : [];
  const requestId = rawId ? ctx.db.normalizeId('contactRequests', rawId) : null;
  if (!secret || !requestId || !/^[0-9a-f]{64}$/.test(given)) return null;
  const expected = await signature(requestId, secret);
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ given.charCodeAt(index);
  if (difference !== 0) return null;
  const record = await checkoutRecord(ctx, subdomain);
  const request = await ctx.db.get(requestId);
  return record && request?.storeId === record.store._id ? request : null;
}

// Every message of a conversation, oldest first: the opening message, then the latest replies.
async function conversation(ctx: QueryCtx, request: Doc<'contactRequests'>) {
  const rows = (await ctx.db.query('contactReplies').withIndex('by_request', q => q.eq('requestId', request._id)).order('desc').take(THREAD_LIMIT)).reverse();
  return { rows, lastAt: rows.at(-1)?._creationTime ?? request._creationTime, lastFrom: rows.at(-1)?.from === 'buyer' || rows.length === 0 ? 'buyer' as const : 'store' as const };
}

export function cleanEmail(value: string) {
  const email = value.trim().toLowerCase();
  if (!email || email.length > EMAIL_MAX || !EMAIL_PATTERN.test(email)) fail('Email: ingresá un email válido.');
  return email;
}

// The store's texts, color and brand, like the thank-you page.
export const page = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const record = await checkoutRecord(ctx, subdomain);
    if (!record) return null;
    const content = await purchaseContent(ctx, record.store);
    return {
      storeName: content.footer?.brandName || record.store.mainProductName,
      presentation: purchasePresentation(content, record.store.language),
    };
  },
});

// The email of a purchase, for the form to start with it. The Stripe session is the key the
// buyer's browser keeps of its last purchase (the one that opens /post-purchase): it only
// answers for a charged purchase of this same store. Apart from `page`, so a browser and a
// server of different versions still show the form.
export const purchaseEmail = query({
  args: { subdomain: v.string(), sessionId: v.string() },
  handler: async (ctx, { subdomain, sessionId }) => {
    if (!sessionId.startsWith('cs_')) return null;
    const record = await checkoutRecord(ctx, subdomain);
    const transaction = record && await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (!record || order?.storeId !== record.store._id || !(BOUGHT_STATUSES as readonly string[]).includes(order.status)) return null;
    return order.buyer?.email || null;
  },
});

function paidByEmail(ctx: QueryCtx, storeId: Id<'stores'>, email: string) {
  return ctx.db.query('orders').withIndex('by_store_status_email', q =>
    q.eq('storeId', storeId).eq('status', 'paid').eq('buyerEmailKey', emailKey(email)));
}

export const create = mutation({
  // `website` is a field hidden from people: bots that fill it get a silent success.
  args: { subdomain: v.string(), email: v.string(), message: v.string(), website: v.optional(v.string()) },
  handler: async (ctx, { subdomain, email, message, website }) => {
    const record = await checkoutRecord(ctx, subdomain);
    if (!record) fail('Esta tienda no está disponible.');
    const storeId = record.store._id;
    const address = cleanEmail(email);
    const text = cleanText(message, 'Mensaje', MESSAGE_MAX, true);
    if (text.length < MESSAGE_MIN) fail(`Mensaje: contanos un poco más (al menos ${MESSAGE_MIN} caracteres).`);
    if (website?.trim()) return { ok: true };

    const now = Date.now();
    const sameEmail = await ctx.db.query('contactRequests').withIndex('by_store_email', q => q.eq('storeId', storeId).eq('email', address).gte('_creationTime', now - EMAIL_WINDOW_MS)).take(EMAIL_LIMIT);
    if (sameEmail.length >= EMAIL_LIMIT) fail('Ya recibimos tus mensajes. Esperá unos minutos antes de enviar otro.');
    const secret = process.env.ANALYTICS_IP_SECRET || process.env.BETTER_AUTH_SECRET;
    const ipHash = secret ? await hashIp(await clientIp(ctx), `support:${storeId}`, secret) : undefined;
    if (ipHash) {
      const sameIp = await ctx.db.query('contactRequests').withIndex('by_store_ip', q => q.eq('storeId', storeId).eq('ipHash', ipHash).gte('_creationTime', now - IP_WINDOW_MS)).take(IP_LIMIT);
      if (sameIp.length >= IP_LIMIT) fail('Demasiados mensajes. Probá de nuevo más tarde.');
    }

    let order = await paidByEmail(ctx, storeId, address).order('desc').first();
    if (!order) {
      // Older orders have no normalized email in the index.
      const legacy = await ctx.db.query('orders').withIndex('by_store_status_email', q =>
        q.eq('storeId', storeId).eq('status', 'paid').eq('buyerEmailKey', undefined)).order('desc').take(ORDER_SCAN);
      order = legacy.find(row => emailKey(row.buyer?.email) === emailKey(address)) ?? null;
    }
    const configured = Boolean(resendSettings());
    const requestId = await ctx.db.insert('contactRequests', {
      acknowledgement: { status: configured ? 'pending' : 'skipped', attempts: 0, updatedAt: now },
      storeId, email: address, message: text, status: 'open', ...(order ? { orderId: order._id } : {}), ...(ipHash ? { ipHash } : {}),
    });
    if (configured) await ctx.scheduler.runAfter(0, internal.contact_requests.sendAcknowledgement, { requestId });
    // The key the buyer's browser keeps to open this chat again.
    const chat = await chatKey(requestId);
    return chat ? { ok: true, chat } : { ok: true };
  },
});

// /soporte with a chat key: the conversation as the buyer sees it. No admin addresses,
// no order data: the store's messages are signed with the store's name on the page.
export const thread = query({
  args: { subdomain: v.string(), chat: v.string() },
  handler: async (ctx, { subdomain, chat }) => {
    const request = await chatRequest(ctx, subdomain, chat);
    if (!request) return null;
    const { rows } = await conversation(ctx, request);
    return {
      acknowledged: !!request.acknowledgement,
      email: request.email,
      status: request.status,
      messages: [
        { id: request._id as string, from: 'buyer' as const, text: request.message, at: request._creationTime },
        ...rows.map(row => ({ id: row._id as string, from: row.from === 'buyer' ? 'buyer' as const : 'store' as const, text: row.message, at: row._creationTime })),
      ],
    };
  },
});

// A follow-up from the buyer. It reopens a resolved conversation so it shows up in the inbox.
export const send = mutation({
  args: { subdomain: v.string(), chat: v.string(), message: v.string() },
  handler: async (ctx, { subdomain, chat, message }) => {
    const request = await chatRequest(ctx, subdomain, chat);
    if (!request) fail('Esta conversación ya no está disponible.');
    const text = cleanText(message, 'Mensaje', MESSAGE_MAX, true);
    const now = Date.now();
    const { rows } = await conversation(ctx, request);
    const mine = rows.filter(row => row.from === 'buyer');
    if (mine.length >= BUYER_LIMIT) fail('Esta conversación llegó al máximo de mensajes. Empezá una nueva.');
    if (mine.filter(row => row._creationTime > now - CHAT_WINDOW_MS).length >= CHAT_LIMIT) fail('Ya recibimos tus mensajes. Esperá unos minutos antes de enviar otro.');
    await ctx.db.insert('contactReplies', { requestId: request._id, storeId: request.storeId, message: text, from: 'buyer' });
    if (request.status === 'closed') await ctx.db.patch(request._id, { status: 'open', closedAt: undefined });
    return { ok: true };
  },
});

// Panel: the store's support inbox. Admins only.
const LIST_LIMIT = 200;
const COUNT_LIMIT = 100;
const filter = v.union(...requestStatus.members, v.literal('all'));

export const list = query({
  args: { storeId: v.id('stores'), status: v.optional(filter) },
  handler: async (ctx, { storeId, status = 'open' }) => {
    await requireAdmin(ctx);
    const rows = await (status === 'all'
      ? ctx.db.query('contactRequests').withIndex('by_store', q => q.eq('storeId', storeId))
      : ctx.db.query('contactRequests').withIndex('by_store_status', q => q.eq('storeId', storeId).eq('status', status))).order('desc').take(LIST_LIMIT);
    // "Open in my email" uses the same localized subject as an in-app reply.
    if (!rows.length) return [];
    const store = await ctx.db.get(storeId);
    const content = store && await purchaseContent(ctx, store);
    const name = await publicStoreName(ctx, store, content?.footer?.brandName);
    const replySubject = name ? supportReplySubject(store?.language ?? 'en', name) : '';
    const items = await Promise.all(rows.map(async row => {
      const order = row.orderId ? await ctx.db.get(row.orderId) : null;
      const { rows: replies, lastAt, lastFrom } = await conversation(ctx, row);
      return {
        _id: row._id,
        createdAt: row._creationTime,
        email: row.email, replySubject,
        message: row.message,
        status: row.status,
        closedAt: row.closedAt ?? null,
        lastAt, lastFrom,
        // Oldest first, like a conversation. Buyer rows have no author or email state.
        replies: replies.map(reply => ({
          _id: reply._id, createdAt: reply._creationTime, message: reply.message,
          from: reply.from === 'buyer' ? 'buyer' : 'store', authorEmail: reply.authorEmail ?? '',
          status: reply.email?.status ?? null, error: reply.email?.error ?? '',
        })),
        order: order ? {
          _id: order._id, createdAt: order._creationTime, status: order.status, currency: order.currency, total: order.total,
          buyerName: order.buyer?.name ?? '', items: order.items.map(item => item.name),
        } : null,
      };
    }));
    // The conversation with the latest message first, wherever it started.
    return items.sort((a, b) => b.lastAt - a.lastAt);
  },
});

// Only the panel can look up a conversation's purchases. The public chat key never grants access.
export const deliveries = query({
  args: { id: v.id('contactRequests') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const request = await ctx.db.get(id);
    if (!request) return [];
    const orders = await paidByEmail(ctx, request.storeId, request.email).collect();
    for (const status of RETURNED_STATUSES) {
      orders.push(...await ctx.db.query('orders').withIndex('by_store_status_email', q =>
        q.eq('storeId', request.storeId).eq('status', status).eq('buyerEmailKey', emailKey(request.email))).collect());
    }
    // A legacy request may point to either half of a purchase made before buyerEmailKey existed.
    if (request.orderId && !orders.some(order => order._id === request.orderId)) {
      const linked = await ctx.db.get(request.orderId);
      if (linked && !linked.buyerEmailKey) {
        const parent = linked.parentOrderId ? await ctx.db.get(linked.parentOrderId) : linked;
        if (parent) orders.push(parent);
        const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', linked.parentOrderId ?? linked._id)).collect();
        orders.push(...children.filter(child => !child.buyerEmailKey));
      }
    }
    const links = new Map<string, Omit<Delivery, 'coverUrl'>>();
    for (const order of orders) {
      if (order.storeId !== request.storeId || !CONFIRMED_STATUSES.includes(order.status) || emailKey(order.buyer?.email) !== emailKey(request.email)) continue;
      for (const { productName, role, title, url, kind } of await paidDeliveries(ctx, order)) {
        links.set(JSON.stringify([role, productName, title, url]), { productName, role, title, url, kind });
      }
    }
    return [...links.values()];
  },
});

// Counts for the filter tabs and the navigation badge (capped: "100+" is enough there).
export const counts = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const count = async (status: typeof requestStatus.type) => (await ctx.db.query('contactRequests').withIndex('by_store_status', q => q.eq('storeId', storeId).eq('status', status)).take(COUNT_LIMIT + 1)).length;
    return { open: await count('open'), closed: await count('closed'), limit: COUNT_LIMIT };
  },
});

// Stores with open support requests, for the bell in the panel header. Each store's count
// stops at COUNT_LIMIT + 1 so the query stays cheap however much a store has pending.
export const openByStore = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    const stores = await ctx.db.query('stores').order('desc').collect();
    const rows = await Promise.all(stores.map(async store => ({
      storeId: store._id,
      name: await marketName(ctx, store),
      open: (await ctx.db.query('contactRequests').withIndex('by_store_status', q => q.eq('storeId', store._id).eq('status', 'open')).take(COUNT_LIMIT + 1)).length,
    })));
    // A count of COUNT_LIMIT + 1 means "more than COUNT_LIMIT"; the panel shows it as such.
    return { stores: rows.filter(row => row.open > 0), limit: COUNT_LIMIT };
  },
});

export const setStatus = mutation({
  args: { id: v.id('contactRequests'), status: requestStatus },
  handler: async (ctx, { id, status }) => {
    await requireAdmin(ctx);
    const row = await ctx.db.get(id);
    if (!row) fail('Este mensaje ya no existe.');
    await ctx.db.patch(id, status === 'closed' ? { status, closedAt: Date.now() } : { status, closedAt: undefined });
    return null;
  },
});

// Whether answers are also emailed (the same Resend variables as the purchase email).
// Without them answers still reach the buyer's chat on /soporte.
export const canReply = query({
  args: {},
  handler: async ctx => {
    await requireAdmin(ctx);
    return Boolean(resendSettings());
  },
});

// Saves the answer (the buyer sees it at once in the chat) and queues its email in the same
// transaction. `close` marks the conversation as resolved once the email went out, so a failed
// send stays in the open inbox; without email settings it is resolved right away.
export const reply = mutation({
  args: { id: v.id('contactRequests'), message: v.string(), close: v.optional(v.boolean()) },
  handler: async (ctx, { id, message, close }) => {
    const user = await requireAdmin(ctx);
    const row = await ctx.db.get(id);
    if (!row) fail('Este mensaje ya no existe.');
    const text = cleanText(message, 'Respuesta', REPLY_MAX, true);
    const now = Date.now();
    const authorEmail = user.email.trim().toLowerCase();
    if (!resendSettings()) {
      const replyId = await ctx.db.insert('contactReplies', { requestId: id, storeId: row.storeId, message: text, authorEmail, email: { status: 'skipped', attempts: 0, updatedAt: now, error: 'not_configured' } });
      if (close && row.status === 'open') await ctx.db.patch(id, { status: 'closed', closedAt: now });
      return replyId;
    }
    const { rows: recent } = await conversation(ctx, row);
    if (recent.some(item => item.email?.status === 'pending')) fail('La respuesta anterior todavía se está enviando. Esperá unos segundos.');
    const replyId = await ctx.db.insert('contactReplies', {
      requestId: id, storeId: row.storeId, message: text, authorEmail,
      ...(close ? { closeOnSent: true } : {}),
      email: { status: 'pending', attempts: 0, updatedAt: now },
    });
    await ctx.scheduler.runAfter(0, internal.contact_requests.sendReply, { replyId });
    return replyId;
  },
});

type ReplyContext = SupportReply & { email: { status: string; attempts: number; round?: number } };

export const replyContext = internalQuery({
  args: { replyId: v.id('contactReplies') },
  handler: async (ctx, { replyId }): Promise<ReplyContext | null> => {
    const item = await ctx.db.get(replyId);
    const request = item && await ctx.db.get(item.requestId);
    if (!item?.email || !request) return null;
    const store = await ctx.db.get(item.storeId);
    // The email quotes the buyer's latest message before this answer.
    const earlier = await ctx.db.query('contactReplies').withIndex('by_request', q => q.eq('requestId', request._id)).order('desc').take(THREAD_LIMIT);
    const question = earlier.find(row => row.from === 'buyer' && row._creationTime < item._creationTime)?.message ?? request.message;
    const help = supportUrl(store?.subdomain || '');
    const chat = await chatKey(request._id);
    // The same texts, color and legal links as the support page and the purchase email.
    const content = store ? await purchaseContent(ctx, store) : null;
    return {
      email: item.email,
      to: request.email, reply: item.message, question,
      storeName: await publicStoreName(ctx, store, content?.footer?.brandName), language: store?.language ?? '',
      // The button opens this conversation on /soporte, from any device.
      supportUrl: help && chat ? `${help}?chat=${encodeURIComponent(chat)}` : help,
      presentation: purchasePresentation(content, store?.language),
    };
  },
});

export const recordReply = internalMutation({
  args: { replyId: v.id('contactReplies'), status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()) },
  handler: async (ctx, { replyId, status, attempts, error, retryInMs }) => {
    const item = await ctx.db.get(replyId);
    if (!item?.email) return;
    const now = Date.now();
    await ctx.db.patch(replyId, { email: { status, attempts, updatedAt: now, ...(error ? { error } : {}), ...(item.email.round ? { round: item.email.round } : {}) } });
    if (status === 'sent' && item.closeOnSent) {
      const request = await ctx.db.get(item.requestId);
      if (request?.status === 'open') await ctx.db.patch(item.requestId, { status: 'closed', closedAt: now });
    }
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.contact_requests.sendReply, { replyId });
  },
});

// Sends again the email of an answer that is already in the chat: one that failed, or one
// written while emails were not configured. The chat itself does not change, so the buyer
// never sees the answer twice.
export const retryEmail = mutation({
  args: { id: v.id('contactReplies') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const item = await ctx.db.get(id);
    if (!item?.email || item.from === 'buyer') fail('Esta respuesta ya no existe.');
    if (item.email.status === 'pending' || item.email.status === 'sent') return null;
    if (!resendSettings()) fail('El envío de emails no está configurado (RESEND_API_KEY y EMAIL_FROM).');
    await ctx.db.patch(id, { email: { status: 'pending', attempts: 0, updatedAt: Date.now(), round: (item.email.round ?? 0) + 1 } });
    await ctx.scheduler.runAfter(0, internal.contact_requests.sendReply, { replyId: id });
    return null;
  },
});

// Same delivery rules as the purchase email: one idempotency key per reply, temporary
// failures (429/5xx/network) retried with a growing wait, permanent ones reported in the inbox.
export const sendReply = internalAction({
  args: { replyId: v.id('contactReplies') },
  handler: async (ctx, { replyId }): Promise<void | null> => {
    const data: ReplyContext | null = await ctx.runQuery(internal.contact_requests.replyContext, { replyId });
    if (!data || data.email.status !== 'pending') return;
    const attempts = data.email.attempts + 1;
    const done = (status: 'skipped', error: string) =>
      ctx.runMutation(internal.contact_requests.recordReply, { replyId, status, attempts, error });

    const settings = resendSettings();
    if (!settings) return await done('skipped', 'not_configured');
    const message = supportReplyEmail(data);
    // The email asks the buyer to answer through the support form; a direct answer still
    // goes to EMAIL_REPLY_TO when it is set, like the purchase email.
    const result = await sendEmail(settings.apiKey, { ...message, from: settings.from, replyTo: settings.replyTo }, `support-reply-${replyId}${data.email.round ? `-${data.email.round}` : ''}`);
    if (result.ok === false) console.error('Resend support reply failed', result.error, attempts);
    return await ctx.runMutation(internal.contact_requests.recordReply, { replyId, attempts, ...nextDelivery(result, attempts) });
  },
});

// A receipt belongs to the request, never to contactReplies. It cannot close a
// conversation, impersonate an operator or change the last sender.
const requestArgs = { requestId: v.id('contactRequests') };
export const acknowledgementContext = internalQuery({
  args: requestArgs,
  handler: async (ctx, { requestId }) => {
    const request = await ctx.db.get(requestId);
    if (request?.acknowledgement?.status !== 'pending') return null;
    const store = await ctx.db.get(request.storeId);
    const content = store ? await purchaseContent(ctx, store) : null;
    return {
      attempts: request.acknowledgement.attempts, to: request.email,
      storeName: await publicStoreName(ctx, store, content?.footer?.brandName), language: store?.language ?? 'en',
      presentation: purchasePresentation(content, store?.language),
    };
  },
});

export const recordAcknowledgement = internalMutation({
  args: { ...requestArgs, status: emailStatus, attempts: v.number(), error: v.optional(v.string()), retryInMs: v.optional(v.number()) },
  handler: async (ctx, { requestId, retryInMs, ...state }) => {
    const previous = (await ctx.db.get(requestId))?.acknowledgement;
    if (previous?.status !== 'pending' || previous.attempts + 1 !== state.attempts) return;
    await ctx.db.patch(requestId, { acknowledgement: { ...state, updatedAt: Date.now() } });
    if (retryInMs !== undefined) await ctx.scheduler.runAfter(retryInMs, internal.contact_requests.sendAcknowledgement, { requestId });
  },
});

export const sendAcknowledgement = internalAction({
  args: requestArgs,
  handler: async (ctx, { requestId }): Promise<void> => {
    const data = await ctx.runQuery(internal.contact_requests.acknowledgementContext, { requestId });
    if (!data) return;
    const settings = resendSettings();
    const attempts = data.attempts + 1;
    const result = settings ? await sendEmail(settings.apiKey, {
      ...acknowledgementEmail(data), from: settings.from, replyTo: settings.replyTo,
    }, 'support-ack-' + requestId) : { ok: false as const, retryable: false, error: 'not_configured' };
    await ctx.runMutation(internal.contact_requests.recordAcknowledgement, { requestId, attempts, ...nextDelivery(result, attempts) });
  },
});
