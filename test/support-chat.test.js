import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, mockResend } from './helpers';
import { clientIp } from '../convex/lib/request_ip';
import { supportChatCopy } from '../shared/purchase-copy.js';
import { chatLink, forgetChat, isChatKey, newReplies, readChat, readEmail, readSeen, saveChat, saveEmail, saveSeen } from '../src/storefront/support-chat.js';

vi.mock('../convex/lib/request_ip', () => ({ clientIp: vi.fn(async () => '192.0.2.1') }));

const ADMIN = 'chat-owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('BETTER_AUTH_SECRET', 'test-only-secret'); clientIp.mockResolvedValue('192.0.2.1'); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function store(t, admin, subdomain) {
  const { storeId } = await openStore(admin, { name: subdomain, main: { key: 'main', name: 'Libro', price: 1000 } });
  await openCheckout(admin, storeId, subdomain);
  return storeId;
}

async function chat() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const storeId = await store(t, admin, 'chat-tienda');
  const { chat: key } = await t.mutation(api.contact_requests.create, { subdomain: 'chat-tienda', email: 'ana@example.com', message: 'I can’t open the PDF.' });
  const [request] = await admin.query(api.contact_requests.list, { storeId });
  return { t, admin, storeId, key, request };
}

describe('support chat, buyer side', () => {
  it('shows the conversation to whoever holds its key, live with the store’s answers', async () => {
    const { t, admin, storeId, key, request } = await chat();
    const thread = () => t.query(api.contact_requests.thread, { subdomain: 'chat-tienda', chat: key });
    expect(await thread()).toEqual({ acknowledged: true, email: 'ana@example.com', status: 'open', messages: [{ id: request._id, from: 'buyer', text: 'I can’t open the PDF.', at: expect.any(Number) }] });

    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Try this link.' });
    await t.mutation(api.contact_requests.send, { subdomain: 'chat-tienda', chat: key, message: '  It works, thanks!  ' });
    const { messages } = await thread();
    expect(messages.map(({ from, text }) => [from, text])).toEqual([['buyer', 'I can’t open the PDF.'], ['store', 'Try this link.'], ['buyer', 'It works, thanks!']]);
    // The buyer never sees who in the team answered.
    expect(JSON.stringify(await thread())).not.toContain(ADMIN);

    // The panel sees the same conversation, latest message from the buyer.
    const [row] = await admin.query(api.contact_requests.list, { storeId });
    expect(row.lastFrom).toBe('buyer');
    expect(row.replies.map(reply => reply.from)).toEqual(['store', 'buyer']);
  });

  it('rejects a key that was altered, belongs to another store or has no secret behind it', async () => {
    const { t, admin, key, request } = await chat();
    await store(t, admin, 'otra-tienda');
    const ask = (subdomain, chat) => t.query(api.contact_requests.thread, { subdomain, chat });
    const [id, signature] = key.split('.');
    expect(await ask('otra-tienda', key)).toBeNull();
    expect(await ask('chat-tienda', `${id}.${'0'.repeat(64)}`)).toBeNull();
    expect(await ask('chat-tienda', `${id}.${signature.slice(0, 63)}`)).toBeNull();
    expect(await ask('chat-tienda', `nope.${signature}`)).toBeNull();
    expect(await ask('chat-tienda', request._id)).toBeNull();
    expect(await ask('chat-tienda', 'x'.repeat(500))).toBeNull();
    expect(await ask('chat-tienda', `${key}.extra`)).toBeNull();
    await expect(t.mutation(api.contact_requests.send, { subdomain: 'otra-tienda', chat: key, message: 'Hello' })).rejects.toThrow(/no está disponible/);
    // A new secret invalidates every key.
    vi.stubEnv('BETTER_AUTH_SECRET', 'another-secret');
    expect(await ask('chat-tienda', key)).toBeNull();
  });

  it('reopens a resolved conversation and limits how fast and how much the buyer writes', async () => {
    const { t, admin, storeId, key, request } = await chat();
    await admin.mutation(api.contact_requests.setStatus, { id: request._id, status: 'closed' });
    expect((await t.query(api.contact_requests.thread, { subdomain: 'chat-tienda', chat: key })).status).toBe('closed');
    const send = message => t.mutation(api.contact_requests.send, { subdomain: 'chat-tienda', chat: key, message });
    await send('One more question.');
    expect((await admin.query(api.contact_requests.list, { storeId }))[0]).toMatchObject({ status: 'open', closedAt: null });

    await expect(send('   ')).rejects.toThrow(/Mensaje/);
    await expect(send('x'.repeat(2001))).rejects.toThrow(/Mensaje/);
    for (let i = 0; i < 4; i++) await send(`Message ${i}`);
    await expect(send('Too fast')).rejects.toThrow(/Esperá/);
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] });
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 5; i++) await send(`Round ${round} message ${i}`);
      vi.setSystemTime(Date.now() + 11 * 60_000);
    }
    await expect(send('One too many')).rejects.toThrow(/máximo/);
  });

  it('emails later an answer written while emails were off, without repeating it in the chat', async () => {
    const { t, admin, storeId, key, request } = await chat();
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Written with emails off.' });
    await expect(admin.mutation(api.contact_requests.retryEmail, { id: (await admin.query(api.contact_requests.list, { storeId }))[0].replies[0]._id })).rejects.toThrow(/no está configurado/);
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
    vi.useFakeTimers();
    const resend = mockResend();
    const [row] = await admin.query(api.contact_requests.list, { storeId });
    await admin.mutation(api.contact_requests.retryEmail, { id: row.replies[0]._id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(resend.emails).toHaveLength(1);
    expect((await t.query(api.contact_requests.thread, { subdomain: 'chat-tienda', chat: key })).messages).toHaveLength(2);
  });

  it('answers in the panel without any email settings still reach the chat', async () => {
    const { t, admin, key, request } = await chat();
    const resend = mockResend();
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Answer only in the chat.' });
    expect(resend.emails).toHaveLength(0);
    expect((await t.query(api.contact_requests.thread, { subdomain: 'chat-tienda', chat: key })).messages.at(-1)).toMatchObject({ from: 'store', text: 'Answer only in the chat.' });
  });

  it('quotes the buyer’s latest message in the answer email and links to the chat', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    vi.useFakeTimers();
    const resend = mockResend();
    const { t, admin, key, request } = await chat();
    await t.mutation(api.contact_requests.send, { subdomain: 'chat-tienda', chat: key, message: 'Also, the bonus is missing.' });
    await admin.mutation(api.contact_requests.reply, { id: request._id, message: 'Both fixed.' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(resend.emails).toHaveLength(2);
    const { body } = resend.emails.find(row => row.headers['Idempotency-Key'].startsWith('support-reply-'));
    expect(body.html).toContain('Also, the bonus is missing.');
    expect(body.html).not.toContain('I can’t open the PDF.');
    expect(body.html).toContain(`href="https://shop.example.com/l/chat-tienda/soporte?chat=${encodeURIComponent(key)}"`);
  });
});

describe('support chat texts and browser storage', () => {
  it('shows the chat texts in the store language, English by default', () => {
    expect(supportChatCopy('es').send).toBe('Enviar');
    expect(supportChatCopy('').you).toBe('You');
  });

  it('keeps the chat key and the email per store, and only well-formed keys', () => {
    const data = new Map();
    vi.stubGlobal('window', { localStorage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) } });
    const key = `abc123.${'a'.repeat(64)}`;
    expect(isChatKey(key)).toBe(true);
    expect(isChatKey('abc123')).toBe(false);
    saveChat('Mi-Tienda', key);
    saveChat('mi-tienda', 'javascript:alert(1)');
    expect(readChat('mi-tienda')).toBe(key);
    expect(readChat('otra')).toBe('');
    forgetChat('mi-tienda', 'other');
    expect(readChat('mi-tienda')).toBe(key);
    forgetChat('mi-tienda', key);
    expect(readChat('mi-tienda')).toBe('');
    saveEmail('mi-tienda', 'ana@example.com');
    expect(readEmail('mi-tienda')).toBe('ana@example.com');
  });

  it('gives the buyer the same link the answer emails carry, on the page they are on', () => {
    const key = `abc123.${'a'.repeat(64)}`;
    const page = { origin: 'https://shop.example.com', pathname: '/l/chat-tienda/soporte' };
    expect(chatLink(key, page)).toBe(`https://shop.example.com/l/chat-tienda/soporte?chat=${encodeURIComponent(key)}`);
    expect(chatLink('', page)).toBe('');
    expect(chatLink('javascript:alert(1)', page)).toBe('');
  });

  it('marks as new only the answers after the buyer’s last message that this browser has not shown', () => {
    const messages = [
      { id: 'a', from: 'buyer', at: 10 }, { id: 'b', from: 'store', at: 20 },
      { id: 'c', from: 'buyer', at: 30 }, { id: 'd', from: 'store', at: 40 }, { id: 'e', from: 'store', at: 50 },
    ];
    const ids = seenAt => newReplies(messages, seenAt).map(message => message.id);
    expect(ids(0)).toEqual(['d', 'e']);
    expect(ids(40)).toEqual(['e']);
    expect(ids(50)).toEqual([]);
    expect(newReplies(messages.slice(0, 3), 0)).toEqual([]);
    expect(newReplies([], 0)).toEqual([]);
  });

  it('remembers what was seen per store, never backwards, and forgets it with the conversation', () => {
    const data = new Map();
    vi.stubGlobal('window', { localStorage: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) } });
    const key = `abc123.${'a'.repeat(64)}`;
    const other = `xyz789.${'b'.repeat(64)}`;
    saveChat('mi-tienda', key);
    expect(readSeen('mi-tienda')).toBe(0);
    saveSeen('Mi-Tienda', 500);
    saveSeen('mi-tienda', 300);
    expect(readSeen('mi-tienda')).toBe(500);
    expect(readSeen('otra')).toBe(0);
    saveChat('mi-tienda', key);
    expect(readSeen('mi-tienda')).toBe(500);
    saveChat('mi-tienda', other);
    expect(readSeen('mi-tienda')).toBe(0);
    saveSeen('mi-tienda', 700);
    forgetChat('mi-tienda', other);
    expect(readSeen('mi-tienda')).toBe(0);
  });

  it('tells the buyer how to come back and marks the first answer they have not read', async () => {
    const { SupportChat } = await import('../src/storefront/SupportPage.jsx');
    const copy = supportChatCopy('es');
    const thread = { acknowledged: false, email: 'ana@example.com', status: 'open', messages: [
      { id: 'a', from: 'buyer', text: 'Hola', at: 10 }, { id: 'b', from: 'store', text: 'Listo', at: 20 }, { id: 'c', from: 'store', text: 'Otra cosa', at: 30 },
    ] };
    const chat = props => renderToStaticMarkup(createElement(SupportChat, { thread, language: 'es', storeName: 'Tienda', onReply() {}, onNewChat() {}, ...props }));
    const html = chat({ link: 'https://shop.example.com/soporte?chat=private-key', firstNew: 'b' });
    for (const text of [copy.keepTitle, copy.keepText, copy.saveLink, copy.linkPrivate]) expect(html).toContain(text);
    // The link itself stays out of the page until the buyer asks for it.
    expect(html).not.toContain('private-key');
    expect(html.split(copy.newReply)).toHaveLength(2);
    expect(html.indexOf(copy.newReply)).toBeGreaterThan(html.indexOf('Hola'));
    expect(html.indexOf(copy.newReply)).toBeLessThan(html.indexOf('Listo'));
    const plain = chat({});
    expect(plain).not.toContain(copy.keepTitle);
    expect(plain).not.toContain(copy.newReply);
  });
});
