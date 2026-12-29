import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, content, startCheckout, rows } from './helpers';
import { newEmailReturn } from '../convex/lib/email_returns';
import { RECOVERY_CAMPAIGN } from '../shared/recovery.js';
import { campaign, campaignEnv, attempt, start, paidSession } from './campaign-fixture';

campaignEnv();

describe('purchase emails through Resend', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  });
  afterEach(() => { vi.useRealTimers(); });
  // Scheduled jobs only run under fake timers, so they are switched on after the campaign exists.
  const settle = t => t.finishAllScheduledFunctions(vi.runAllTimers);
  // Settling runs every scheduled job, the emails of the post-purchase offer too: these tests are
  // about the purchase email (the others are in post-purchase-emails.test.js).
  const onlyPurchase = (admin, offerId) => admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });

  it('emails the delivery links to the buyer once, after the verified payment', async () => {
    const { t, admin, ids, offerId } = await campaign();
    await onlyPurchase(admin, offerId);
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    await start(t, [ids.upsellA]);
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ status: 'pending', purchaseSessionId: null });
    const event = paidSession('cs_test_1', 3600, { customer_details: { email: 'buyer@example.com', name: '<b>Ana</b>' } });
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    await settle(t);

    expect(resend.emails).toHaveLength(1);
    const [{ headers, body }] = resend.emails;
    expect(headers.Authorization).toBe('Bearer re_test_only');
    expect(headers['Idempotency-Key']).toMatch(/^paid-/);
    expect(body).toMatchObject({ from: 'Tienda <ventas@example.com>', to: ['buyer@example.com'], subject: 'Your access to Ebook principal' });
    expect(JSON.stringify(body)).not.toContain('Campaña inversión');
    // Same design and texts as the thank-you page.
    for (const text of ['Thank you for your purchase!', 'Your access links', 'Order summary', 'Total paid', 'Download']) expect(body.html).toContain(text);
    for (const url of ['main.pdf', 'bonus.pdf', 'upsellA.pdf']) {
      expect(body.html).toContain(`https://files.example.com/${url}`);
      expect(body.text).toContain(`https://files.example.com/${url}`);
    }
    for (const output of [body.html, body.text]) {
      expect(output).toContain('Lifetime money-back guarantee');
      expect(output).toContain('To request a refund');
    }
    expect(body.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(body.html).not.toContain('<b>Ana</b>');
    // The panel gets the delivery email's state and the key of the buyer's page.
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ email: { status: 'sent', error: '' }, purchaseSessionId: 'cs_test_1' });
    const delivery = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(delivery.emailed).toBe(true);
    expect(delivery.presentation.sender).toBe(body.from);
    expect(JSON.stringify(delivery)).not.toContain('re_test_only');
    expect((await admin.query(api.offer_checkout.get, { offerId })).sender).toBe(body.from);
  });

  it('delivers both orders to the chosen address even when Link reports another payer', async () => {
    const { t, ids } = await campaign();
    const stripe = mockStripe();
    const resend = mockResend();
    vi.useFakeTimers();
    const attemptId = attempt();
    const { sessionId, total } = await startCheckout(t, { attemptId, elements: true, emailOnly: true, upsellProductIds: [ids.upsellA] });
    const selected = 'chosen@example.com';
    const contact = { sessionId, attemptId, email: selected };
    const save = patch => t.mutation(api.checkout.setDeliveryEmail, { ...contact, ...patch });
    expect(await save({ attemptId: attempt() })).toBe(false);
    expect(await save({ email: 'invalid' })).toBe(false);
    expect(await save({ email: 'previous@example.com' })).toBe(true);
    expect(await save({})).toBe(true);
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'late-draft@example.com' });
    expect(resend.emails).toHaveLength(0);

    const wallet = { customer_details: { email: 'wallet@example.com', name: 'Wallet Owner' } };
    const payment = paidSession(sessionId, total, wallet);
    await sendWebhook(t, payment);
    await sendWebhook(t, payment);
    expect(await save({ email: 'after@example.com' })).toBe(false);
    const post = await t.action(api.checkout.startPostPurchase, {
      parentSessionId: sessionId, attemptId: attempt(), via: 'path', elements: true,
    });
    expect(stripe.requests.at(-1).body.customer_email).toBe(selected);
    await sendWebhook(t, paidSession(post.sessionId, post.total, wallet));
    await settle(t);

    const orders = await rows(t, 'orders');
    expect(orders).toHaveLength(2);
    for (const order of orders) expect(order).toMatchObject({ status: 'paid', buyer: { email: selected, name: '' } });
    const deliveries = resend.emails.filter(m => m.headers['Idempotency-Key'].startsWith('paid-'));
    expect(deliveries.map(m => m.body.to)).toEqual([[selected], [selected]]);
    expect(deliveries.every(m => !m.body.html.includes('Wallet Owner'))).toBe(true);
  });

  it('retries an interrupted acknowledgment with the very same delivery key', async () => {
    const { t, admin, offerId } = await campaign();
    await onlyPurchase(admin, offerId);
    mockStripe();
    vi.useFakeTimers();
    const previous = globalThis.fetch;
    const keys = [];
    vi.stubGlobal('fetch', async (url, init) => {
      if (!String(url).startsWith('https://api.resend.com/')) return previous(url, init);
      keys.push(init.headers['Idempotency-Key']);
      return keys.length === 1 ? new Response('{"id":') : Response.json({ id: 'accepted' });
    });
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await settle(t);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect((await rows(t, 'transactions'))[0].email.status).toBe('sent');
  });

  it('retries temporary Resend failures and gives up on permanent ones', async () => {
    const { t, admin, offerId } = await campaign();
    await onlyPurchase(admin, offerId);
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend([500, 429, 200, 422]);
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await settle(t);
    expect(resend.emails).toHaveLength(3);
    expect(new Set(resend.emails.map(email => email.headers['Idempotency-Key'])).size).toBe(1);
    expect((await admin.query(api.orders.list, {}))[0].email.status).toBe('sent');

    await start(t);
    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await settle(t);
    expect(resend.emails).toHaveLength(4);
    expect((await admin.query(api.orders.list, {}))[0].email).toEqual({ status: 'failed', error: 'application_error' });
  });

  it('alerts the admins instead of the buyer when the charge needs review', async () => {
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 100));
    await settle(t);
    expect(resend.emails).toHaveLength(1);
    expect(resend.emails[0].body.to).toEqual(['owner@example.com', 'second@example.com']);
    expect(resend.emails[0].body.subject).toBe('Revisar cobro en Campaña inversión');
    expect(resend.emails[0].body.text).not.toContain('files.example.com');
  });

  it('does not email a purchase that was refunded before the email went out', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    await settle(t);
    expect(resend.emails).toHaveLength(0);
    expect((await admin.query(api.orders.list, {}))[0].email).toEqual({ status: 'skipped', error: 'status_changed' });
  });
});

describe('sale alerts on Discord and Pushover', () => {
  const HOOK = 'https://discord.com/api/webhooks/1/test-only';
  afterEach(() => { vi.useRealTimers(); });
  const settle = t => t.finishAllScheduledFunctions(vi.runAllTimers);

  function mockPushover(status = 200) {
    vi.stubEnv('PUSHOVER_API_TOKEN', 'test-app');
    vi.stubEnv('PUSHOVER_USER_KEY', 'test-user');
    const previousFetch = globalThis.fetch;
    const messages = [];
    vi.stubGlobal('fetch', async (url, init) => {
      if (String(url) !== 'https://api.pushover.net/1/messages.json') return previousFetch(url, init);
      messages.push({ method: init.method, ...Object.fromEntries(init.body) });
      return new Response(null, { status });
    });
    return messages;
  }

  it.each([true, false])('posts the offer, the market and the price once per paid sale (Discord enabled: %s)', async discordEnabled => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', discordEnabled ? HOOK : '');
    const { t, ids } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    const pushes = mockPushover();
    await start(t, [ids.upsellA]);
    const event = paidSession('cs_test_1', 3600);
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    await settle(t);

    expect(pushes).toEqual([{
      method: 'POST', token: 'test-app', user: 'test-user', title: '💸 Nueva venta',
      message: expect.stringMatching(/^Campaña inversión · 🇺🇸 Inglés · USD\s36\.00$/), sound: 'cashregister',
    }]);
    expect(discord.messages).toHaveLength(discordEnabled ? 1 : 0);
    if (!discordEnabled) return;
    const order = await t.run(async ctx => (await ctx.db.query('orders').collect())[0]);
    expect(discord.messages[0].content).toMatch(/^🔥 NUEVA VENTA 🔥 - Campaña inversión 🇺🇸 - USD\s36\.00$/);
    expect(discord.messages[0].embeds[0].fields.map(field => field.name)).toEqual(['Mercado', 'Cobrado']);
    const payload = JSON.stringify(discord.messages[0]);
    for (const item of order.items) expect(payload).not.toContain(item.name);
    expect(payload).not.toContain('buyer@example.com');
    expect(discord.messages[0].allowed_mentions).toEqual({ parse: [] });
  });

  it('names the market the sale came from, by its language', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t, admin, offerId } = await campaign({ language: 'pt' });
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    const pushes = mockPushover();
    await startCheckout(t, { country: 'US', operatingSystem: 'android', browser: 'chrome' });
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    // The alert reads the offer as it is called when it goes out.
    await admin.mutation(api.offers.update, { id: offerId, name: 'Horta em casa' });
    await settle(t);

    expect(discord.messages[0].content).toMatch(/^🔥 NUEVA VENTA 🔥 - Horta em casa 🇧🇷 - en 🇺🇸 a USD\s27\.00$/);
    expect(discord.messages[0].embeds[0].fields).toContainEqual({ name: 'Dispositivo', value: 'Android · Chrome', inline: true });
    expect(pushes.map(push => push.message)).toEqual([expect.stringMatching(/^Horta em casa · 🇧🇷 Portugués · USD\s27[.,]00$/)]);
  });

  it('labels the credited step on both channels and distinguishes assistance from a click', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t, storeId } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK), pushes = mockPushover();
    await start(t);
    const [{ _id: orderId }] = await rows(t, 'orders');
    const email = 'buyer@example.com';
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId: 'cs_test_1', email, name: 'Ana' });
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_1' }));
    const link = newEmailReturn('checkout');
    const sent = { storeId, emailKey: email, to: email, sentAt: Date.now(), delivery: { status: 'sent', updatedAt: Date.now(), attempts: 1 } };
    await t.run(ctx => ctx.db.insert('recoveryEmails', { ...sent, ...link, orderId, sequence: { orderId, step: 4 } }));
    expect(await t.mutation(api.email_returns.click, { subdomain: 'inversion', destination: 'checkout', flow: 'cart',
      token: link.returnToken, navigationId: crypto.randomUUID() })).toBe(true);
    await startCheckout(t, { returnToken: link.returnToken });
    await sendWebhook(t, { ...paidSession('cs_test_2', 2700), livemode: true });
    const [, parent] = await rows(t, 'orders');
    await t.run(ctx => ctx.db.insert('postPurchaseEmails', { ...sent, orderId: parent._id, step: 3 }));
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_2', attemptId: attempt(), via: 'path' });
    await sendWebhook(t, { ...paidSession('cs_test_3', 4700), livemode: true });
    await settle(t);
    const titles = ['♻️ Venta atribuida por email (carrito · 6 h)', '♻️ Venta asistida por email (post-compra · 12 h)'];
    expect(discord.messages.map(message => message.content.split(' - ')[0])).toEqual(['🔥 NUEVA VENTA 🔥', '🔥 NUEVA VENTA 🔥']);
    expect(discord.messages.map(message => message.embeds[0].fields.find(field => field.name === 'Recuperación')?.value)).toEqual(titles);
    expect(pushes.map(message => message.title)).toEqual(titles);
  });

  it('does not award credit based on the campaign or fromEmail alone', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    await startCheckout(t, { attribution: RECOVERY_CAMPAIGN });
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path', fromEmail: true });
    await sendWebhook(t, paidSession('cs_test_2', 4700));
    await settle(t);
    expect(discord.messages).toHaveLength(2);
    for (const message of discord.messages) expect(message.embeds[0].fields.map(field => field.name)).not.toContain('Recuperación');
  });

  it('labels a test payment on both channels from the signed event mode', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK), pushes = mockPushover();
    const { sessionId } = await start(t);
    await sendWebhook(t, { ...paidSession(sessionId, 2700, { livemode: true }), livemode: false });
    await settle(t);
    expect(discord.messages[0].content).toMatch(/^🧪 Venta de prueba - /);
    expect(pushes[0].title).toBe('🧪 Venta de prueba');
  });

  it('stays silent for held charges, failed alerts do not break the payment, and it is optional', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK, 500);
    const pushes = mockPushover(500);
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 100));
    await settle(t);
    expect(discord.messages).toHaveLength(0);
    expect(pushes).toHaveLength(0);

    await start(t, [], 'attempt-discord-2');
    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await settle(t);
    expect(discord.messages).toHaveLength(1);
    expect(pushes).toHaveLength(1);
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).toMatchObject({ status: 'paid' });
  });
});
