import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, mockResend } from './helpers';
import { postLabels } from '../shared/purchase-copy.js';
import { DEFAULT_ACCENT, purchaseColors } from '../shared/purchase-theme.js';
import { clientIp } from '../convex/lib/request_ip';

// convex-test does not implement getRequestMetadata: only the transport address is replaced.
vi.mock('../convex/lib/request_ip', () => ({ clientIp: vi.fn(async () => '192.0.2.1') }));

const ADMIN = 'support-owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('BETTER_AUTH_SECRET', 'test-only-secret'); clientIp.mockResolvedValue('192.0.2.1'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function store(subdomain = 'soporte-test', status = 'active') {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const { offerId, storeId } = await openStore(admin, { translated: true, name: 'Ateneo', status, languages: ['en', 'pt'], main: { key: 'main', name: 'Libro', price: 1000 } });
  await openCheckout(admin, storeId, subdomain);
  return { t, admin, offerId, storeId, subdomain };
}
const rows = t => t.run(ctx => ctx.db.query('contactRequests').collect());

describe('public support form', () => {
  it('saves a request with the purchase email and links it to that buyer’s paid order', async () => {
    const { t, offerId, storeId, subdomain } = await store();
    const orderId = await t.run(async ctx => {
      await ctx.db.insert('orders', { storeId, offerId, attemptId: 'other', status: 'paid', currency: 'USD', total: 1000, items: [], buyer: { email: 'other@example.com', name: '' } });
      return ctx.db.insert('orders', { storeId, offerId, attemptId: 'mine', status: 'paid', currency: 'USD', total: 1000, items: [], buyer: { email: 'Ana@Example.com', name: 'Ana' } });
    });
    expect(await t.mutation(api.contact_requests.create, { subdomain, email: ' ana@example.com ', message: '  I can’t open the PDF on my phone.  ' })).toEqual({ ok: true, chat: expect.stringMatching(/^[A-Za-z0-9]+\.[0-9a-f]{64}$/) });
    const [row] = await rows(t);
    expect(row).toMatchObject({ storeId, email: 'ana@example.com', message: 'I can’t open the PDF on my phone.', status: 'open', orderId });

    await t.mutation(api.contact_requests.create, { subdomain, email: 'new@example.com', message: 'A question before buying.' });
    expect((await rows(t))[1].orderId).toBeUndefined();
  });

  it('validates every field on the server', async () => {
    const { t, subdomain } = await store();
    await expect(t.mutation(api.contact_requests.create, { subdomain, email: 'not-an-email', message: 'Hello, I need help.' })).rejects.toThrow(/Email/);
    await expect(t.mutation(api.contact_requests.create, { subdomain, email: 'a@example.com', message: 'Help' })).rejects.toThrow(/Mensaje/);
    await expect(t.mutation(api.contact_requests.create, { subdomain, email: 'a@example.com', message: 'x'.repeat(2001) })).rejects.toThrow(/Mensaje/);
    await expect(t.mutation(api.contact_requests.create, { subdomain: 'missing-store', email: 'a@example.com', message: 'Hello, I need help.' })).rejects.toThrow(/tienda/);
    expect(await rows(t)).toHaveLength(0);
  });

  it('ignores bots that fill the hidden field and limits repeated messages from one email', async () => {
    const { t, subdomain } = await store();
    expect(await t.mutation(api.contact_requests.create, { subdomain, email: 'bot@example.com', message: 'Buy cheap things now!!', website: 'https://spam.example' })).toEqual({ ok: true });
    expect(await rows(t)).toHaveLength(0);
    for (let i = 0; i < 3; i++) await t.mutation(api.contact_requests.create, { subdomain, email: 'a@example.com', message: `Message number ${i} for support.` });
    await expect(t.mutation(api.contact_requests.create, { subdomain, email: 'A@example.com', message: 'One more message for support.' })).rejects.toThrow(/Esperá/);
    expect(await rows(t)).toHaveLength(3);
  });

  it('limits how many messages one network address can send per hour', async () => {
    const { t, subdomain } = await store();
    for (let i = 0; i < 10; i++) await t.mutation(api.contact_requests.create, { subdomain, email: `buyer${i}@example.com`, message: 'Hello, I need some help.' });
    await expect(t.mutation(api.contact_requests.create, { subdomain, email: 'late@example.com', message: 'Hello, I need some help.' })).rejects.toThrow(/Demasiados/);
    clientIp.mockResolvedValue('198.51.100.7');
    await t.mutation(api.contact_requests.create, { subdomain, email: 'late@example.com', message: 'Hello, I need some help.' });
    const saved = await rows(t);
    expect(saved).toHaveLength(11);
    expect(saved.every(row => /^[0-9a-f]{64}$/.test(row.ipHash))).toBe(true);
  });

  it('shows the store presentation only for active stores', async () => {
    const { t, subdomain } = await store();
    const page = await t.query(api.contact_requests.page, { subdomain });
    expect(page.storeName).toBe('Libro');
    // Its texts follow the store's language; the color is the brand's until the checkout sets one.
    expect(page.presentation).toEqual({ language: 'en', accentColor: DEFAULT_ACCENT, colors: purchaseColors(), brandName: '', termsUrl: '', privacyUrl: '' });
    await t.run(async ctx => ctx.db.patch((await ctx.db.query('stores').first())._id, { language: 'pt' }));
    expect((await t.query(api.contact_requests.page, { subdomain })).presentation.language).toBe('pt');
    expect(await t.query(api.contact_requests.page, { subdomain: 'missing-store' })).toBeNull();
    const draft = await store('draft-store', 'draft');
    expect(await draft.t.query(api.contact_requests.page, { subdomain: 'draft-store' })).toBeNull();
  });

  it('has default texts, the same whatever a checkout saved', () => {
    const labels = postLabels({});
    expect(labels.supportTitle).toBe('Need help?');
    expect(labels.supportLink).toBe('Contact support');
    expect(postLabels({ postLabels: { supportTitle: '¿Necesitás ayuda?' } }).supportTitle).toBe('Need help?');
  });
});

describe('support inbox in the panel', () => {
  it('only gives admins the current paid deliveries for this email and market, including post-purchases', async () => {
    const { t, admin, storeId, subdomain, offerId } = await store();
    const email = 'ana@example.com';
    const other = await openStore(admin);
    const { orderId, postId } = await t.run(async ctx => {
      const product = await ctx.db.query('products').withIndex('by_offer', q => q.eq('offerId', offerId)).first();
      const purchase = async (name, fields = {}, status = 'paid') => {
        const item = { productId: product._id, name, role: fields.parentOrderId ? 'post_purchase' : 'main', price: 1000 };
        const id = await ctx.db.insert('orders', { storeId, offerId, attemptId: name, status: 'paid', currency: 'USD', total: 1000,
          items: [item], buyer: { name: 'Ana', email: 'Ana@Example.com' }, buyerEmailKey: email, ...fields });
        await ctx.db.insert('transactions', { orderId: id, status, amount: 1000, currency: 'USD',
          deliveries: [{ productName: name, title: 'Original', url: 'https://example.com/old.pdf' }] });
        return id;
      };
      await purchase('Otra tienda', { storeId: other.storeId, offerId: other.offerId });
      await purchase('Otra persona', { buyer: { name: 'Sol', email: 'sol@example.com' }, buyerEmailKey: 'sol@example.com' });
      await purchase('Pendiente', { status: 'pending' }, 'pending');
      await purchase('Sin confirmar', {}, 'needs_review');
      await purchase('Reembolsada', { status: 'refunded' }, 'refunded');
      const items = ['main', 'bonus', 'upsell'].map(role => ({ productId: product._id, name: role, role, price: role === 'bonus' ? 0 : 500 }));
      const orderId = await purchase('Libro', { items });
      const postId = await purchase('Adicional', { parentOrderId: orderId });
      return { orderId, postId };
    });
    const { chat } = await t.mutation(api.contact_requests.create, { subdomain, email, message: 'Where is my book?' });
    const [request] = await rows(t);
    expect(request.orderId).toBe(postId);
    const args = { id: request._id };
    const query = api.contact_requests.deliveries;
    await expect(t.query(query, args)).rejects.toThrow();
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(stranger.query(query, args)).rejects.toThrow(/acceso/);
    const links = await admin.query(query, args);
    expect(links).toEqual([
      ...['main', 'bonus', 'upsell'].map(role => ({ productName: role, title: 'PDF', role, url: 'https://files.example.com/main.pdf' })),
      { productName: 'Adicional', title: 'PDF', role: 'post_purchase', url: 'https://files.example.com/main.pdf' },
    ]);
    expect(JSON.stringify(await t.query(api.contact_requests.thread, { subdomain, chat }))).not.toContain('files.example.com');
    await t.run(async ctx => {
      for (const id of [postId, orderId]) {
        const tx = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', id)).unique();
        await ctx.db.patch(id, { status: 'refunded' });
        await ctx.db.patch(tx._id, { status: 'refunded', accessGrantedAt: tx._creationTime });
      }
    });
    expect(await admin.query(query, args)).toEqual(links);
  });

  it('keeps copied links for a linked legacy order when its product is gone', async () => {
    const { t, admin, storeId, offerId, subdomain } = await store();
    const email = 'ana@example.com';
    const link = { productName: 'Libro', title: 'PDF', url: 'https://example.com/old.pdf' };
    await t.mutation(api.contact_requests.create, { subdomain, email, message: 'Can I get a copy?' });
    const [request] = await rows(t);
    const args = { id: request._id };
    expect(await admin.query(api.contact_requests.deliveries, args)).toEqual([]);
    await t.run(async ctx => {
      const productId = (await ctx.db.query('products').first())._id;
      const orderId = await ctx.db.insert('orders', { storeId, offerId, attemptId: 'old', status: 'paid', currency: 'USD', total: 1000,
        items: [{ productId, name: 'Libro', role: 'main', price: 1000 }], buyer: { email, name: 'Ana' } });
      await ctx.db.insert('transactions', { orderId, status: 'paid', amount: 1000, currency: 'USD', deliveries: [link] });
      const child = await ctx.db.insert('orders', { storeId, offerId, parentOrderId: orderId, attemptId: 'old-child', status: 'paid', currency: 'USD', total: 1000,
        items: [{ productId, name: 'Extra', role: 'post_purchase', price: 1000 }], buyer: { email, name: 'Ana' } });
      await ctx.db.insert('transactions', { orderId: child, status: 'paid', amount: 1000, currency: 'USD', deliveries: [{ ...link, productName: 'Extra' }] });
      await ctx.db.patch(request._id, { orderId: child });
      await ctx.db.delete(productId);
    });
    expect(await admin.query(api.contact_requests.deliveries, args)).toEqual([{ ...link, role: 'main' }, { ...link, productName: 'Extra', role: 'post_purchase' }]);
  });

  it('lists the store’s messages for admins only, with the linked order and status filters', async () => {
    const { t, admin, offerId, storeId, subdomain } = await store();
    const other = await store('otra-tienda');
    await other.t.mutation(api.contact_requests.create, { subdomain: 'otra-tienda', email: 'x@example.com', message: 'Other store message.' });
    await t.run(async ctx => {
      await ctx.db.insert('orders', { storeId, offerId, attemptId: 'a', status: 'paid', currency: 'USD', total: 1000, items: [{ productId: (await ctx.db.query('products').first())._id, name: 'Libro', role: 'main', price: 1000 }], buyer: { email: 'ana@example.com', name: 'Ana' } });
    });
    await t.mutation(api.contact_requests.create, { subdomain, email: 'ana@example.com', message: 'First message here.' });
    await t.mutation(api.contact_requests.create, { subdomain, email: 'new@example.com', message: 'Second message here.' });

    const open = await admin.query(api.contact_requests.list, { storeId });
    expect(open.map(row => row.email)).toEqual(['new@example.com', 'ana@example.com']);
    expect(open[1].order).toMatchObject({ status: 'paid', total: 1000, buyerName: 'Ana', items: ['Libro'] });
    expect(open[0].order).toBeNull();
    expect(await admin.query(api.contact_requests.counts, { storeId })).toEqual({ open: 2, closed: 0, limit: 100 });
    expect(await admin.query(api.contact_requests.openByStore, {})).toEqual({ stores: [{ storeId, name: 'Ateneo · EN', open: 2 }], limit: 100 });

    await admin.mutation(api.contact_requests.setStatus, { id: open[1]._id, status: 'closed' });
    expect((await admin.query(api.contact_requests.openByStore, {})).stores).toEqual([{ storeId, name: 'Ateneo · EN', open: 1 }]);
    await admin.mutation(api.contact_requests.setStatus, { id: open[0]._id, status: 'closed' });
    expect((await admin.query(api.contact_requests.openByStore, {})).stores).toEqual([]);
    await admin.mutation(api.contact_requests.setStatus, { id: open[0]._id, status: 'open' });
    expect((await admin.query(api.contact_requests.list, { storeId })).map(row => row.email)).toEqual(['new@example.com']);
    const closed = await admin.query(api.contact_requests.list, { storeId, status: 'closed' });
    expect(closed).toHaveLength(1);
    expect(closed[0].closedAt).toEqual(expect.any(Number));
    expect(await admin.query(api.contact_requests.list, { storeId, status: 'all' })).toHaveLength(2);
    await admin.mutation(api.contact_requests.setStatus, { id: open[1]._id, status: 'open' });
    expect((await admin.query(api.contact_requests.list, { storeId, status: 'open' }))[1].closedAt).toBeNull();

    await expect(t.query(api.contact_requests.list, { storeId })).rejects.toThrow();
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(stranger.query(api.contact_requests.list, { storeId })).rejects.toThrow(/acceso/);
    await expect(stranger.query(api.contact_requests.counts, { storeId })).rejects.toThrow(/acceso/);
    await expect(stranger.query(api.contact_requests.openByStore, {})).rejects.toThrow(/acceso/);
    await expect(stranger.mutation(api.contact_requests.setStatus, { id: open[0]._id, status: 'closed' })).rejects.toThrow(/acceso/);
  });
});

describe('replying by email from the panel', () => {
  const settle = t => t.finishAllScheduledFunctions(vi.runAllTimers);
  const configure = () => { vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com'); };
  async function inbox() {
    const context = await store();
    const key = process.env.RESEND_API_KEY;
    vi.stubEnv('RESEND_API_KEY', '');
    await context.t.mutation(api.contact_requests.create, { subdomain: context.subdomain, email: 'ana@example.com', message: 'I can’t open <b>the PDF</b>.\nPlease help.' });
    vi.stubEnv('RESEND_API_KEY', key);
    const [request] = await context.admin.query(api.contact_requests.list, { storeId: context.storeId });
    return { ...context, request };
  }

  it('emails the answer to the buyer with their message quoted and saves it in the inbox', async () => {
    configure();
    vi.stubEnv('EMAIL_MARKETING_FROM', 'Tienda <hello@news.example.com>');
    const { t, admin, storeId, request } = await inbox();
    expect(await admin.query(api.contact_requests.canReply, {})).toBe(true);
    vi.useFakeTimers();
    const resend = mockResend();
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: '  Hi Ana,\ntry <this> link.  ' });
    expect((await admin.query(api.contact_requests.list, { storeId }))[0].replies[0]).toMatchObject({ status: 'pending', message: 'Hi Ana,\ntry <this> link.', authorEmail: ADMIN });
    await settle(t);

    expect(resend.emails).toHaveLength(1);
    const [{ headers, body }] = resend.emails;
    expect(headers['Idempotency-Key']).toMatch(/^support-reply-/);
    expect(body).toMatchObject({ from: 'Tienda <ventas@example.com>', to: ['ana@example.com'], subject: 'Re: your message to Libro' });
    // The admin's own address never reaches the buyer.
    expect(JSON.stringify(body)).not.toContain('Ateneo');
    expect(body).not.toHaveProperty('reply_to');
    expect(JSON.stringify(body)).not.toContain(ADMIN);
    expect(body.html).toContain('Hi Ana,<br>try &lt;this&gt; link.');
    expect(body.html).toContain('Your message');
    expect(body.html).toContain('I can’t open &lt;b&gt;the PDF&lt;/b&gt;.<br>Please help.');
    expect(body.html).not.toContain('<b>the PDF</b>');
    // Asks not to answer the email and links the store's support form instead.
    // The button opens this conversation on /soporte with its private key.
    const form = 'https://shop.example.com/l/soporte-test/soporte?chat=';
    expect(body.html).toContain('Please don’t reply to this email');
    expect(body.html).toContain(`href="${form}${request._id}.`);
    expect(body.html).toContain('Reply here');
    expect(body.text).toContain(`Reply here: ${form}${request._id}.`);
    expect(body.text).toContain('Hi Ana,\ntry <this> link.');
    expect(body.text).toContain('> Please help.');

    const [row] = await admin.query(api.contact_requests.list, { storeId });
    expect(row.replySubject).toBe(body.subject);
    expect(row.status).toBe('open');
    expect(row.replies).toEqual([expect.objectContaining({ status: 'sent', error: '' })]);
  });

  it('writes its own texts in the store’s language, English when the store has none', async () => {
    configure();
    const { t, admin, storeId, request } = await inbox();
    await t.run(ctx => ctx.db.patch(storeId, { language: 'es' }));
    vi.useFakeTimers();
    const resend = mockResend();
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Hola Ana, ya te reenvié el link.' });
    await settle(t);
    const { body } = resend.emails[0];
    expect(body.subject).toBe('Re: tu consulta en Libro');
    for (const text of ['<html lang="es">', 'Tu mensaje', 'Por favor, no respondas a este email', 'Para volver a escribirnos, usa el botón de abajo.', 'Responder aquí', 'Todos los derechos reservados.']) expect(body.html).toContain(text);
    expect(body.html).not.toContain('Please don’t reply');
    expect(body.text).toContain('Responder aquí: https://shop.example.com/l/soporte-test/soporte');

    const { supportReplyEmail } = await import('../convex/lib/email_templates.ts');
    const base = { to: 'a@example.com', reply: 'Olá', question: 'Ajuda', storeName: 'Loja', supportUrl: 'https://shop.example.com/l/loja/soporte' };
    const pt = supportReplyEmail({ ...base, language: 'pt' });
    expect(pt.subject).toBe('Re: sua mensagem para Loja');
    expect(pt.html).toContain('Por favor, não responda a este e-mail');
    expect(supportReplyEmail(base).subject).toBe('Re: your message to Loja');
    expect(supportReplyEmail({ ...base, language: 'xx' }).html).toContain('<html lang="en">');
    // Not editable: the label catalog has no reply texts.
    expect(Object.keys(postLabels({})).filter(key => key.startsWith('supportReply'))).toEqual([]);
  });

  it('uses EMAIL_REPLY_TO when set and resolves the message only once the email went out', async () => {
    configure();
    vi.stubEnv('EMAIL_REPLY_TO', 'ayuda@example.com');
    const { t, admin, storeId, request } = await inbox();
    vi.useFakeTimers();
    const resend = mockResend([500, 200]);
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Here is a new link.', close: true });
    expect((await admin.query(api.contact_requests.list, { storeId }))[0].status).toBe('open');
    await expect(admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Same answer again.' })).rejects.toThrow(/todavía se está enviando/);
    await settle(t);

    expect(resend.emails).toHaveLength(2);
    expect(new Set(resend.emails.map(email => email.headers['Idempotency-Key'])).size).toBe(1);
    expect(resend.emails[1].body.reply_to).toBe('ayuda@example.com');
    expect(await admin.query(api.contact_requests.list, { storeId })).toHaveLength(0);
    const [closed] = await admin.query(api.contact_requests.list, { storeId, status: 'closed' });
    expect(closed.closedAt).toEqual(expect.any(Number));
    expect(closed.replies[0].status).toBe('sent');
  });

  it('keeps the message open and reports the failure when the provider rejects the email', async () => {
    configure();
    const { t, admin, storeId, request } = await inbox();
    vi.useFakeTimers();
    const resend = mockResend([422]);
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'An answer that fails.', close: true });
    await settle(t);
    expect(resend.emails).toHaveLength(1);
    const [row] = await admin.query(api.contact_requests.list, { storeId });
    expect(row.status).toBe('open');
    expect(row.replies[0]).toMatchObject({ status: 'failed', error: 'application_error' });
    // Retrying sends the same answer again with its own idempotency key, without a second chat message.
    await admin.mutation(api.contact_requests.retryEmail, { id: row.replies[0]._id });
    await settle(t);
    expect(resend.emails).toHaveLength(2);
    expect(resend.emails[1].headers['Idempotency-Key']).toBe(`${resend.emails[0].headers['Idempotency-Key']}-1`);
    const [after] = await admin.query(api.contact_requests.list, { storeId, status: 'all' });
    expect(after.replies.map(reply => reply.status)).toEqual(['sent']);
    // A sent answer is not sent again, and only admins can retry.
    await admin.mutation(api.contact_requests.retryEmail, { id: row.replies[0]._id });
    await settle(t);
    expect(resend.emails).toHaveLength(2);
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(stranger.mutation(api.contact_requests.retryEmail, { id: row.replies[0]._id })).rejects.toThrow(/acceso/);
  });

  it('without email settings keeps the answer only in the chat', async () => {
    const { t, admin, storeId, request } = await inbox();
    const resend = mockResend();
    expect(await admin.query(api.contact_requests.canReply, {})).toBe(false);
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Hello there.', close: true });
    await t.finishAllScheduledFunctions(() => {});
    expect(resend.emails).toHaveLength(0);
    const [closed] = await admin.query(api.contact_requests.list, { storeId, status: 'closed' });
    expect(closed.replies).toEqual([expect.objectContaining({ from: 'store', status: 'skipped', error: 'not_configured', message: 'Hello there.' })]);
  });

  it('validates the answer and is for admins only', async () => {
    const { t, admin, request } = await inbox();
    const resend = mockResend();
    configure();
    await expect(admin.mutation(api.contact_requests.reply, { id: request._id, message: '   ' })).rejects.toThrow(/Respuesta/);
    await expect(admin.mutation(api.contact_requests.reply, { id: request._id, message: 'x'.repeat(5001) })).rejects.toThrow(/Respuesta/);
    await expect(t.mutation(api.contact_requests.reply, { id: request._id, message: 'Hello there.' })).rejects.toThrow();
    const stranger = await signedIn(t, 'stranger@example.com');
    await expect(stranger.mutation(api.contact_requests.reply, { id: request._id, message: 'Hello there.' })).rejects.toThrow(/acceso/);
    await expect(stranger.query(api.contact_requests.canReply, {})).rejects.toThrow(/acceso/);
    expect(await t.run(ctx => ctx.db.query('contactReplies').collect())).toHaveLength(0);
    expect(resend.emails).toHaveLength(0);
  });
});

describe('support link in the purchase email', async () => {
  const { deliveryEmail, supportUrl } = await import('../convex/lib/email_templates.ts');
  const base = {
    status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Ateneo', buyer: { email: 'a@example.com', name: '' },
    currency: 'USD', total: 2000, charged: null, reviewReason: 'amount', paymentIntentId: '',
    items: [{ name: 'Ebook', role: 'main', price: 2000 }],
    deliveries: [{ productName: 'Ebook', title: 'PDF', url: 'https://files.example.com/book.pdf', kind: 'file', role: 'main' }],
  };
  it('builds the public address from SITE_URL', () => {
    expect(supportUrl('ateneo', 'https://shop.example.com/some/path')).toBe('https://shop.example.com/l/ateneo/soporte');
    expect(supportUrl('', 'https://shop.example.com')).toBe('');
    expect(supportUrl('ateneo', '')).toBe('');
  });
  it('adds a “Need help?” section with the link in HTML and text', () => {
    const url = 'https://shop.example.com/l/ateneo/soporte';
    const { html, text } = deliveryEmail({ ...base, supportUrl: url });
    expect(html).toContain('Need help?');
    expect(html).toContain(`href="${url}"`);
    expect(html.indexOf('Total paid')).toBeLessThan(html.indexOf('Need help?'));
    expect(text).toContain(`Contact support: ${url}`);
    const without = deliveryEmail(base);
    expect(without.html).not.toContain('Need help?');
    expect(without.text).not.toContain('Contact support');
  });
});

it('acknowledges only the opening message, without changing the support queue or quoting public form input', async () => {
  const { t, subdomain, admin, storeId } = await store();
  vi.useFakeTimers();
  vi.stubEnv('RESEND_API_KEY', 'test');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  const resend = mockResend([500, 200, 200]);
  const args = { subdomain, email: 'ana@example.com', message: 'See https://example.org/private' };
  const { chat } = await t.mutation(api.contact_requests.create, args);
  for (const message of ['Another message', 'Third question']) await t.mutation(api.contact_requests.send, { subdomain, chat, message });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const thread = await t.query(api.contact_requests.thread, { subdomain, chat });
  expect(thread).toMatchObject({ acknowledged: true, status: 'open' });
  expect(thread.messages.map(m => m.from)).toEqual(['buyer','buyer','buyer']);
  expect(resend.emails).toHaveLength(2);
  expect(resend.emails[0].headers['Idempotency-Key']).toMatch(/^support-ack-/);
  expect(resend.emails[1].headers['Idempotency-Key']).toBe(resend.emails[0].headers['Idempotency-Key']);
  expect(resend.emails[1].body.text).toContain('less than 24 hours');
  expect(resend.emails[1].body.html).not.toContain('example.org/private');
  const [request] = await admin.query(api.contact_requests.list, { storeId });
  expect(request).toMatchObject({ status: 'open', lastFrom: 'buyer' });
  await t.mutation(api.contact_requests.create, args);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(resend.emails).toHaveLength(3);
  expect(resend.emails[2].headers['Idempotency-Key']).not.toBe(resend.emails[0].headers['Idempotency-Key']);
});

it('keeps the conversation open and allows a human reply after a permanent receipt error', async () => {
  const { t, subdomain, admin, storeId } = await store();
  vi.useFakeTimers();
  vi.stubEnv('RESEND_API_KEY', 'test');
  vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  const resend = mockResend([400, 200]);
  const { chat } = await t.mutation(api.contact_requests.create, { subdomain, email: 'help@example.com', message: 'Can you help me with my PDF?' });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const [request] = await admin.query(api.contact_requests.list, { storeId });
  expect(request).toMatchObject({ status: 'open', lastFrom: 'buyer', replies: [] });
  expect((await t.run(ctx => ctx.db.get(request._id))).acknowledgement.status).toBe('failed');
  await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Of course!' });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await t.query(api.contact_requests.thread, { subdomain, chat })).messages.at(-1).text).toBe('Of course!');
  expect(resend.emails).toHaveLength(2);
});
