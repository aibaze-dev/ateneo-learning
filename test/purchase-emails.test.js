import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, content, startCheckout } from './helpers';
import { checkoutUrl } from '../convex/lib/email_templates.ts';
import { parseAttribution } from '../shared/attribution.js';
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
    expect(body.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(body.html).not.toContain('<b>Ana</b>');
    expect((await admin.query(api.orders.list, {}))[0].email).toEqual({ status: 'sent', error: '' });
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).emailed).toBe(true);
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
    expect(discord.messages[0].content).toMatch(/^🔥 NUEVA VENTA 🔥 - Campaña inversión - 🇺🇸 Inglés - USD\s36\.00$/);
    for (const item of order.items) expect(discord.messages[0].content).not.toContain(item.name);
    expect(discord.messages[0].allowed_mentions).toEqual({ parse: [] });
  });

  it('names the market the sale came from, by its language', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t, admin, offerId } = await campaign({ language: 'pt' });
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    const pushes = mockPushover();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    // The alert reads the offer as it is called when it goes out.
    await admin.mutation(api.offers.update, { id: offerId, name: 'Horta em casa' });
    await settle(t);

    expect(discord.messages.map(message => message.content)).toEqual([expect.stringMatching(/^🔥 NUEVA VENTA 🔥 - Horta em casa - 🇧🇷 Portugués - USD\s27[.,]00$/)]);
    expect(pushes.map(push => push.message)).toEqual([expect.stringMatching(/^Horta em casa · 🇧🇷 Portugués · USD\s27[.,]00$/)]);
  });

  it('says when an email brought the sale back, and which one', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    const said = async () => { await settle(t); return discord.messages.at(-1).content; };
    // The campaign of the link in the emails of a failed checkout, as the browser reads it.
    const attribution = parseAttribution(new URL(checkoutUrl('inversion', 'https://shop.example.com')).search);
    await startCheckout(t, { attribution });
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await said()).toMatch(/^♻️ VENTA RECUPERADA POR EMAIL \(checkout fallido\) ♻️ - Campaña inversión - 🇺🇸 Inglés - USD\s27\.00$/);

    // The post-purchase order repeats that campaign: only its own email makes it a recovered one.
    const startPost = extra => t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path', ...extra });
    await startPost();
    // The same pending order, paid after coming back from the email.
    await startPost({ fromEmail: true });
    await sendWebhook(t, paidSession('cs_test_2', 4700));
    expect(await said()).toMatch(/^♻️ VENTA RECUPERADA POR EMAIL \(post-compra\) ♻️ - /);
  });

  it('does not call recovered a post-purchase sale taken right after the first one', async () => {
    vi.stubEnv('DISCORD_SALE_BOT_URL', HOOK);
    const { t } = await campaign();
    mockStripe();
    vi.useFakeTimers();
    const discord = mockDiscord(HOOK);
    await startCheckout(t, { attribution: RECOVERY_CAMPAIGN });
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path' });
    await sendWebhook(t, paidSession('cs_test_2', 4700));
    await settle(t);
    expect(discord.messages.map(message => message.content.split(' - ')[0])).toEqual(['♻️ VENTA RECUPERADA POR EMAIL (checkout fallido) ♻️', '🔥 NUEVA VENTA 🔥']);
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
