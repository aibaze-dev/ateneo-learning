import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { claudeReply, mockStripe, mockResend, sendWebhook, stripeEvent, rows, startCheckout } from './helpers';
import { buyerAmount, paidTotal } from '../shared/currencies.js';
import { campaign, campaignEnv, attempt, start, paidSession, repriced } from './campaign-fixture';
import { postPurchaseEmail } from '../convex/lib/email_templates.ts';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { oldThanksRedirect } from '../src/storefront/store-paths.js';
import { openingModal, canSpin } from '../src/storefront/post-purchase-funnel.js';
import { pixelTracked, trackPixelOnce } from '../src/lib/pixel.js';

campaignEnv();
const HOUR = 3_600_000;

describe('emails of the post-purchase offer', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>');
  });
  afterEach(() => { vi.useRealTimers(); });

  const offers = resend => resend.emails.filter(email => email.headers['Idempotency-Key'].startsWith('post-purchase-'));
  // Moves the clock and lets what came due finish, retries included.
  async function pass(t, hours) {
    vi.advanceTimersByTime(hours * HOUR);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
  // A paid first purchase of an offer with a 30% wheel, and what each test looks at.
  async function bought({ percent = 30, statuses, options, language, euroRate } = {}) {
    const all = await campaign({ language });
    const { t, admin, offerId } = all;
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, ...(percent ? { downsellPercent: percent } : {}) } });
    if (options) {
      await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { popupOptions: options } });
      await admin.mutation(api.offer_checkout.publish, { offerId });
    }
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend(statuses);
    if (euroRate) await t.run(ctx => ctx.db.insert('fxRates', {
      base: 'USD', date: '2026-12-13', fetchedAt: Date.now(), rates: { EUR: euroRate }, chargeable: ['EUR'],
    }));
    const session = await startCheckout(t, euroRate ? { currency: 'EUR' } : {});
    await sendWebhook(t, paidSession('cs_test_1', session.total, { currency: session.currency.toLowerCase() }));
    await pass(t, 0);
    return { ...all, resend, stage: async () => (await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer?.stage };
  }
  const deliveries = async t => (await rows(t, 'postPurchaseEmails')).map(row => [row.step, row.delivery.status, row.delivery.error]);

  it('separates the purchase delivery from the promotional follow-up and keeps the same reply address', async () => {
    vi.stubEnv('EMAIL_MARKETING_FROM', 'Tienda <hello@news.example.com>');
    vi.stubEnv('EMAIL_REPLY_TO', 'ayuda@example.com');
    const { t, resend } = await bought();
    expect(resend.emails[0].body).toMatchObject({ from: 'Tienda <ventas@example.com>', reply_to: 'ayuda@example.com' });
    await pass(t, 12);
    expect(offers(resend)[0].body).toMatchObject({ from: 'Tienda <hello@news.example.com>', reply_to: 'ayuda@example.com' });
  });

  it('reminds the won price after a day and brings the last discount after two', async () => {
    vi.stubEnv('EMAIL_MARKETING_FROM', '  ');
    const { t, admin, resend, stage } = await bought();
    await t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await pass(t, 11);
    expect(offers(resend)).toHaveLength(0);
    await pass(t, 1);
    expect(offers(resend)[0].body.subject).toBe('Something to complement your purchase');
    expect(offers(resend)[0].body.from).toBe('Tienda <ventas@example.com>');
    await pass(t, 12);
    const [, first] = offers(resend);
    expect(first.body).toMatchObject({ to: ['buyer@example.com'], subject: 'Your 30% discount is still saved' });
    const [, reminder] = await rows(t, 'postPurchaseEmails');
    expect(reminder).toMatchObject({ emailKey: 'buyer@example.com', destination: 'post', messageId: expect.any(String), sentAt: expect.any(Number), copy: 'fixed' });
    expect(first.body.html).toContain(`/l/inversion/post-purchase?from=email#return=${reminder.returnToken}&amp;session_id=cs_test_1`);
    expect(first.body.text).toContain('Curso avanzado');
    expect(first.body.text).toContain('$47.00 → $32.90 USD');
    expect(await stage()).toBe('downsell');
    await pass(t, 24);
    expect(offers(resend)).toHaveLength(3);
    expect(offers(resend)[2].body.subject).toBe('Our lowest price: 40% off');
    expect(await stage()).toBe('final');
    expect(await deliveries(t)).toEqual([[3, 'sent', undefined], [1, 'sent', undefined], [2, 'sent', undefined]]);
    const [order] = await admin.query(api.orders.list, {});
    expect(order.postEmails).toMatchObject({ bought: false, emails: [
      { step: 3, status: 'sent' }, { step: 1, status: 'sent' }, { step: 2, status: 'sent' },
      { step: 4, status: null }, { step: 5, error: 'not_triggered' },
    ] });
    await pass(t, 71);
    expect(offers(resend)).toHaveLength(3);
    await pass(t, 1);
    expect(offers(resend)[3].body.subject).toBe('Still interested in this add-on?');
    await pass(t, 24 * 30);
    expect(offers(resend)).toHaveLength(4);
  });

  it('invites who did not spin, and shows the plain offer without a discount', async () => {
    const spun = await bought();
    await pass(spun.t, 12);
    await pass(spun.t, 12);
    expect(offers(spun.resend)[1].body.subject).toBe('Your spin is still waiting');
    expect(offers(spun.resend)[1].body.text).toContain('$47.00 USD');
    expect(offers(spun.resend)[1].body.html).not.toContain('<del');
    expect(offers(spun.resend)[1].body.text).not.toMatch(/30%|32\.90/);
    vi.useRealTimers(); vi.unstubAllGlobals();
    const plain = await bought({ percent: 0 });
    await pass(plain.t, 12);
    await pass(plain.t, 12);
    expect(offers(plain.resend)[1].body.subject).toBe('Add this to your purchase');
    expect(offers(plain.resend)[1].body.text).toContain('$47.00 USD');
    await pass(plain.t, 24);
    expect(offers(plain.resend)[2].body.subject).toBe('Our lowest price: 10% off');
    expect(offers(plain.resend)[2].body.text).toContain('$47.00 → $42.30 USD');
  });

  it('says nothing to who took the offer, was refunded or whose market stopped selling it', async () => {
    const taken = await bought();
    await taken.t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path' });
    await sendWebhook(taken.t, paidSession('cs_test_2', 4700));
    await pass(taken.t, 24);
    await pass(taken.t, 24);
    expect(offers(taken.resend)).toHaveLength(0);
    expect(await deliveries(taken.t)).toEqual([[3, 'skipped', 'status_changed'], [1, 'skipped', 'status_changed'], [2, 'skipped', 'status_changed']]);

    vi.useRealTimers(); vi.unstubAllGlobals();
    const refunded = await bought();
    await sendWebhook(refunded.t, stripeEvent('charge.refunded', { id: 'ch_1', refunded: true, payment_intent: (await rows(refunded.t, 'transactions'))[0].stripePaymentIntentId }));
    const [cancelled] = await refunded.admin.query(api.orders.list, {});
    expect(cancelled.postEmails.emails.filter(email => email.error === 'refunded')).toHaveLength(4);
    await pass(refunded.t, 24);
    expect(await deliveries(refunded.t)).toEqual([[3, 'skipped', 'refunded'], [1, 'skipped', 'refunded']]);

    vi.useRealTimers(); vi.unstubAllGlobals();
    const off = await bought();
    await off.admin.mutation(api.offers.update, { id: off.offerId, postPurchase: { enabled: false } });
    await pass(off.t, 24);
    await off.admin.mutation(api.stores.setStatus, { id: off.storeId, status: 'draft' });
    await pass(off.t, 24);
    expect(await deliveries(off.t)).toEqual([[3, 'skipped', 'offer_inactive'], [1, 'skipped', 'offer_inactive'], [2, 'skipped', 'store_inactive']]);
    expect((await rows(off.t, 'orders'))[0].postFinalAt).toBeUndefined();
  });

  it('plans one sequence per person and offer, and none while the checkout has them off', async () => {
    const { t } = await bought();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_2', 2700));
    expect((await rows(t, 'orders')).map(order => Boolean(order.postEmailsStartedAt))).toEqual([true, false]);
    vi.useRealTimers(); vi.unstubAllGlobals();
    const off = await bought({ options: { postEmails: false } });
    expect((await rows(off.t, 'orders'))[0].postEmailsStartedAt).toBeUndefined();
  });

  it('can pause only promotions without blocking delivery or replaying missed sends', async () => {
    vi.stubEnv('PROMOTIONAL_EMAILS_PAUSED', 'post');
    const { t, resend, stage } = await bought();
    expect(resend.emails.length).toBeGreaterThan(0);
    await pass(t, 48);
    expect(offers(resend)).toHaveLength(0);
    expect((await deliveries(t)).map(row => row[2])).toEqual(Array(3).fill('promotions_paused'));
    expect(await stage()).toBe('final');
    vi.stubEnv('PROMOTIONAL_EMAILS_PAUSED', '');
    await pass(t, 72);
    expect(offers(resend)).toHaveLength(1);
  });

  it('unlocks the last discount without Resend, and not while it is switched off', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const { t, stage } = await bought();
    await pass(t, 24);
    await pass(t, 24);
    expect(await deliveries(t)).toEqual([[3, 'skipped', 'not_configured'], [1, 'skipped', 'not_configured'], [2, 'skipped', 'not_configured']]);
    expect(await stage()).toBe('final');
    vi.useRealTimers(); vi.unstubAllGlobals();
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    const noFinal = await bought({ options: { postFinal: false } });
    await noFinal.t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await pass(noFinal.t, 12);
    await pass(noFinal.t, 12);
    await pass(noFinal.t, 24);
    expect(offers(noFinal.resend)[1].body.subject).toBe('Your 30% discount is still saved');
    expect(offers(noFinal.resend)[2].body.subject).not.toBe(offers(noFinal.resend)[1].body.subject);
    expect(await noFinal.stage()).toBe('downsell');
  });

  it('retries a temporary failure with the same key', async () => {
    const { t, resend } = await bought({ statuses: [200, 500, 200] });
    await pass(t, 12);
    expect(await deliveries(t)).toEqual([[3, 'pending', expect.any(String)]]);
    await pass(t, 1);
    expect(await deliveries(t)).toEqual([[3, 'sent', undefined]]);
    const keys = offers(resend).map(email => email.headers['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(offers(resend)[1].body).toEqual(offers(resend)[0].body);
  });

  it('stops for good from the page or from the button of the mail client', async () => {
    const { t, resend, admin } = await bought();
    await pass(t, 12);
    await pass(t, 12);
    const { headers } = offers(resend)[0].body;
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const url = new URL(headers['List-Unsubscribe'].slice(1, -1));
    const id = url.searchParams.get('id');
    expect(offers(resend)[0].body.html).toContain(`/l/inversion/baja?id=${id}`);
    expect(await t.query(api.post_purchase_emails.unsubscribePage, { id })).toMatchObject({ stopped: false, presentation: { language: 'en' } });
    // Opening the address is not enough: mail scanners do it on their own.
    expect((await t.fetch(url.pathname + url.search, { method: 'GET' })).status).toBe(404);
    expect((await t.fetch(url.pathname + url.search, { method: 'POST' })).status).toBe(200);
    expect(await t.query(api.post_purchase_emails.unsubscribePage, { id })).toMatchObject({ stopped: true });
    expect(await t.mutation(api.post_purchase_emails.unsubscribe, { id })).toBe(true);
    expect(await rows(t, 'emailOptOuts')).toHaveLength(1);
    const [parent] = await admin.query(api.orders.list, {});
    expect(parent.postEmails.emails.find(email => email.step === 2)).toMatchObject({ status: 'skipped', error: 'opted_out' });
    expect(parent.postEmails.emails.filter(email => email.status === 'sent')).toHaveLength(2);
    await pass(t, 24);
    expect(await deliveries(t)).toEqual([[3, 'sent', undefined], [1, 'sent', undefined], [2, 'skipped', 'opted_out']]);
    // Their page still has the last discount, and an unknown link changes nothing.
    expect((await rows(t, 'orders'))[0].postFinalAt).toBeTruthy();
    expect(await t.query(api.post_purchase_emails.unsubscribePage, { id: 'nope' })).toBeNull();
    expect((await t.fetch('/api/email/unsubscribe?id=nope', { method: 'POST' })).status).toBe(404);
  });

  it('checks again between tries, and says why it gave up', async () => {
    const { t, resend } = await bought({ statuses: [200, 500] });
    await pass(t, 12);
    const [{ _id }] = await rows(t, 'postPurchaseEmails');
    await t.mutation(api.post_purchase_emails.unsubscribe, { id: _id });
    await pass(t, 1);
    expect(await deliveries(t)).toEqual([[3, 'skipped', 'opted_out']]);
    expect(offers(resend)).toHaveLength(1);
  });

  const child = (t, options = {}) => t.action(api.checkout.startPostPurchase, {
    parentSessionId: 'cs_test_1', via: 'path', elements: true, attemptId: attempt(), ...options,
  });
  const expire = (t, id = 'cs_test_2') => sendWebhook(t, stripeEvent('checkout.session.expired', { id }));
  const receipt = t => t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
  const help = 'Your first purchase is confirmed. You can resume payment for the additional product.';

  it('quotes the same French 35% offer as the page and checkout in the original payment currency', async () => {
    const { t, resend } = await bought({ percent: 25, language: 'fr', euroRate: 0.92 });
    await pass(t, 12);
    await pass(t, 12);
    await pass(t, 24);
    const { postPurchaseOffer, currency } = await receipt(t);
    expect(currency).toBe('EUR');
    expect(postPurchaseOffer).toMatchObject({ stage: 'final', price: 4700, finalPrice: 3055, finalPercent: 35 });
    const payment = await child(t, { fromEmail: true, downsell: true, finalDownsell: true });
    expect(payment).toMatchObject({ currency: 'EUR', total: 2800 });
    const { html, text } = offers(resend)[2].body;
    const amount = paidTotal(payment);
    expect(text).toContain('35\u00a0%');
    expect(text).toContain(`${buyerAmount(4300, 'EUR')} → ${amount}`);
    expect(html).toContain('<del');
    expect(html).toContain(`>${amount}</strong>`);
    expect(html).not.toContain('USD');
  });

  it('shows the local comparison price without implying the wheel was won', async () => {
    const { t, admin, storeId, prices, ids, resend } = await bought({ euroRate: 0.92 });
    await admin.mutation(api.stores.setPrices, { id: storeId, prices: repriced(prices, ids.post, { reference: 7900 }) });
    await pass(t, 12);
    await pass(t, 12);
    const { subject, html, text } = offers(resend)[1].body;
    expect(subject).toBe('Your spin is still waiting');
    expect(html).toContain('>' + buyerAmount(7200, 'EUR') + '</del>');
    expect(text).toContain(paidTotal({ total: 4300, currency: 'EUR' }));
    expect(text).not.toContain('30%');
  });

  it('omits a nominal discount when rounding leaves the payable price unchanged', async () => {
    const { t, resend } = await bought({ percent: 1, euroRate: 0.93 });
    await t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await pass(t, 12);
    const { html, text } = offers(resend)[0].body;
    expect(text).toContain(paidTotal({ total: 4300, currency: 'EUR' }));
    expect(text).not.toContain('1%');
    expect(html).not.toContain('<del');
  });

  it('uses the checkout fallback when rates expire before the email is sent', async () => {
    const { t, resend } = await bought({ euroRate: 0.92 });
    const [rate] = await rows(t, 'fxRates');
    await t.run(ctx => ctx.db.patch(rate._id, { fetchedAt: Date.now() - 8 * 24 * HOUR }));
    await pass(t, 12);
    const payment = await child(t, { fromEmail: true });
    expect(payment).toMatchObject({ currency: 'USD', total: 4700 });
    expect(offers(resend)[0].body.text).toContain(paidTotal(payment));
  });

  it('records a visible offer once and only offers help after a confirmed child failure', async () => {
    const { t, resend } = await bought();
    const session = { sessionId: 'cs_test_1' };
    const first = (await receipt(t)).postPurchaseOffer;
    expect(openingModal(first, true)).toEqual({ stage: 'offer', pay: false, open: false });
    expect(canSpin(first)).toBe(true);
    expect((await rows(t, 'orders'))[0].postViewedAt).toBeUndefined();
    await t.mutation(api.post_purchase.viewed, { sessionId: 'preview' });
    await t.mutation(api.post_purchase.viewed, session);
    const viewed = Date.now();
    await pass(t, 1);
    await t.mutation(api.post_purchase.viewed, session);
    await t.mutation(api.post_purchase.spin, session);
    await pass(t, 1);
    expect(offers(resend)).toHaveLength(0);
    expect((await rows(t, 'orders'))[0]).toMatchObject({ postViewedAt: viewed, postSpunAt: expect.any(Number) });
    expect(openingModal((await receipt(t)).postPurchaseOffer, true)).toEqual({ stage: 'downsell', pay: false, open: false });

    const opened = Date.now();
    await child(t, { downsell: true });
    const [mother, abandoned] = await rows(t, 'orders');
    expect(mother.postPaymentStartedAt).toBe(opened);
    expect(abandoned.buyer).toBeUndefined();
    await pass(t, 31 / 60);
    await expire(t);
    await expire(t);
    await pass(t, 8 / 60);
    expect(offers(resend)).toHaveLength(0);
    await pass(t, 1 / 60);
    const [row] = await rows(t, 'postPurchaseEmails');
    expect(row).toMatchObject({ orderId: mother._id, attemptOrderId: abandoned._id, step: 5, dueAt: opened + 40 * 60_000,
      emailKey: mother.buyerEmailKey, delivery: { status: 'sent' } });
    expect(offers(resend)[0].body.text).toContain(help);
    expect(offers(resend)[0].body.to).toEqual([mother.buyer.email]);
    expect(await rows(t, 'recoveryEmails')).toHaveLength(0);
    expect((await receipt(t)).deliveries.length).toBeGreaterThan(0);
    await child(t, { downsell: true });
    await expire(t, 'cs_test_3');
    await pass(t, 1);
    expect(offers(resend)).toHaveLength(1);
  });

  it('waits on another open payment, then handles a late failed webhook only once', async () => {
    const { t, resend } = await bought();
    await child(t);
    await expire(t);
    await pass(t, 10 / 60);
    await child(t);
    await pass(t, 1);
    expect(offers(resend)).toHaveLength(0);
    const job = (await rows(t, 'orders'))[0].postSchedule.find(job => job.step === 5);
    expect(job.dueAt).toBeGreaterThan(Date.now());
    const event = stripeEvent('checkout.session.async_payment_failed', { id: 'cs_test_3', payment_intent: 'pi_test' });
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    await pass(t, 0);
    expect(offers(resend)).toHaveLength(1);
    expect(offers(resend)[0].body.text).toContain(help);
    await pass(t, 1);
    expect(offers(resend)).toHaveLength(1);
    expect((await rows(t, 'postPurchaseEmails'))[0].attemptOrderId).toBe((await rows(t, 'orders'))[2]._id);
  });

  it.each([40, 85])('combines one payment reminder with the final unlock (checkout %i minutes before)', async minutes => {
    const { t, resend, admin, stage } = await bought();
    await pass(t, 12);
    await pass(t, 12);
    const [earlier] = await rows(t, 'postPurchaseEmails');
    await pass(t, 24 - minutes / 60);
    await t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await child(t, { downsell: true });
    await pass(t, 31 / 60);
    await expire(t);
    await pass(t, 9 / 60);
    if (minutes > 40) {
      expect(offers(resend)).toHaveLength(2);
      const { postSchedule } = (await rows(t, 'orders'))[0];
      expect(postSchedule.find(e => e.step === 5).dueAt).toEqual(postSchedule.find(e => e.step === 2).dueAt);
      const parent = (await admin.query(api.orders.list, {})).find(item => !item.isPostPurchase);
      expect(parent.postEmails.emails.find(email => email.step === 5)).toMatchObject({ status: 'skipped', error: 'combining' });
      await pass(t, (minutes - 40) / 60);
    }
    expect(await stage()).toBe('final');
    expect(offers(resend)).toHaveLength(3);
    const combined = offers(resend)[2].body;
    expect(combined.text).toContain(help);
    expect(combined.subject).toBe('Our lowest price: 40% off');
    expect(combined.text).toContain('$47.00 → $28.20 USD');
    const logs = await rows(t, 'postPurchaseEmails');
    expect(logs).toHaveLength(3);
    expect(logs[2]).toMatchObject({ step: 2, includesHelp: true, attemptOrderId: expect.any(String) });
    const parent = (await admin.query(api.orders.list, {})).find(item => !item.isPostPurchase);
    expect(parent.postEmails.emails.find(email => email.step === 5)).toMatchObject({ error: 'combined', status: 'skipped' });
    const link = await t.query(api.email_returns.resolve, { token: earlier.returnToken, flow: 'post', sessionId: 'cs_test_1', subdomain: 'inversion' });
    expect(link).toEqual({ destination: 'post' });
    const offer = (await receipt(t)).postPurchaseOffer;
    expect(offer).toMatchObject({ buyer: { email: 'buyer@example.com', name: 'Compradora' }, resumePayment: true, finalPrice: 2820 });
    expect(openingModal(offer, true)).toEqual({ open: true, pay: true, stage: 'final' });
    expect((await rows(t, 'orders'))).toHaveLength(2);
    const options = { fromEmail: true, downsell: true, finalDownsell: true };
    const tabs = await Promise.all([child(t, options), child(t, options)]);
    expect(tabs[0].total).toBe(2820);
    expect(tabs[0].sessionId).toBe(tabs[1].sessionId);
    expect((await rows(t, 'orders'))).toHaveLength(3);
    await sendWebhook(t, paidSession(tabs[0].sessionId, 2820));
    expect((await receipt(t)).postPurchaseOffer).toBeNull();
    expect((await receipt(t)).deliveries.length).toBeGreaterThan(1);
    await pass(t, 72);
    expect(offers(resend)).toHaveLength(3);
  });

  it('defers payment help until an hour after a recent send, even with the wheel off', async () => {
    const { t, resend } = await bought({ options: { postDownsell: false } });
    expect(canSpin((await receipt(t)).postPurchaseOffer)).toBe(false);
    await pass(t, 12);
    await child(t);
    await expire(t);
    await pass(t, 40 / 60);
    expect(offers(resend)).toHaveLength(1);
    await pass(t, 20 / 60);
    expect(offers(resend)).toHaveLength(2);
    const [first, last] = await rows(t, 'postPurchaseEmails');
    expect(last.sentAt - first.sentAt).toBeGreaterThanOrEqual(HOUR);
    expect(last.step).toBe(5);
    expect(openingModal((await receipt(t)).postPurchaseOffer, true)).toEqual({ pay: true, open: true, stage: 'offer' });
  });

  it('shows the real due time when a reminder retry finds an active payment', async () => {
    const { t, admin } = await bought({ statuses: [200, 500] });
    await child(t);
    await expire(t);
    await pass(t, 40 / 60);
    const [retry] = await rows(t, 'postPurchaseEmails');
    expect(retry.dueAt).toBe(retry.delivery.updatedAt + 60_000);
    await child(t);
    await pass(t, 2 / 60);
    const [delayed] = await rows(t, 'postPurchaseEmails');
    expect(delayed.dueAt).toBe(delayed.delivery.updatedAt + HOUR);
    const parent = (await admin.query(api.orders.list, {})).find(item => !item.isPostPurchase);
    expect(parent.postEmails.emails.find(email => email.step === 5)).toMatchObject({ status: 'pending', dueAt: delayed.dueAt });
  });

  it('stops a payment retry when the buyer completes a different attempt', async () => {
    const { t, resend } = await bought({ statuses: [200, 500] });
    await child(t);
    await expire(t);
    await pass(t, 40 / 60);
    expect(await deliveries(t)).toEqual([[5, 'pending', expect.any(String)]]);
    await child(t);
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    await pass(t, 1);
    expect(await deliveries(t)).toEqual([[5, 'skipped', 'status_changed']]);
    expect(offers(resend)).toHaveLength(1);
  });

  function generate(onRequest) {
    const previous = globalThis.fetch;
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-only');
    const calls = [];
    vi.stubGlobal('fetch', async (url, init) => {
      if (!String(url).includes('anthropic.com')) return previous(url, init);
      calls.push(JSON.parse(JSON.parse(init.body).messages[0].content));
      await onRequest?.();
      const copy = { subject: 'Complement your purchase', title: 'Learn more', intro: 'Explore Curso avanzado.', focusTitle: '', focus: [], ps: '' };
      return claudeReply(JSON.stringify({ language: 'en', copiesByStep: { 3: copy, 1: { ...copy, subject: 'Another idea' } } }));
    });
    return calls;
  }

  it('caches copies by step through retries and uses the localized fallback for a missing step', async () => {
    const { t, resend } = await bought({ statuses: [200, 500, 200] });
    const calls = generate();
    await pass(t, 12);
    await pass(t, 1);
    await pass(t, 11);
    await pass(t, 24);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ post: { name: 'Curso avanzado' }, product: { name: 'Ebook principal' } });
    expect(JSON.stringify(calls)).not.toContain('buyer@example.com');
    expect(offers(resend).map(email => email.body.subject)).toEqual([
      'Complement your purchase', 'Complement your purchase', 'Another idea', 'Our lowest price: 40% off',
    ]);
    expect(offers(resend)[1].body).toEqual(offers(resend)[0].body);
    expect(offers(resend)[1].body.text).toContain('$47.00 USD');
    expect(offers(resend)[3].body.text).toContain('$47.00 → $28.20 USD');
    expect((await rows(t, 'postPurchaseEmails')).map(email => email.copy?.subject ?? email.copy)).toEqual([
      'Complement your purchase', 'Another idea', 'fixed',
    ]);
  });

  it('checks consent again after generation', async () => {
    const { t, resend } = await bought();
    generate(async () => {
      const [row] = await rows(t, 'postPurchaseEmails');
      await t.mutation(api.post_purchase_emails.unsubscribe, { id: row._id });
    });
    await pass(t, 12);
    expect(offers(resend)).toHaveLength(0);
    expect(await deliveries(t)).toEqual([[3, 'skipped', 'opted_out']]);
  });

  it('does not offer or sell the same add-on again on another receipt', async () => {
    const { t, resend, storeId, admin } = await bought();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await child(t, { parentSessionId: 'cs_test_2' });
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    const original = await receipt(t);
    expect(original.postPurchaseOffer).toBeNull();
    const { page } = await admin.query(api.recovery_report.page, {
      storeId, flow: 'post', from: 0, through: Date.now(), series: 'sequence', cursor: null,
    });
    expect(page).toHaveLength(1);
    expect(page[0].states.map(row => row.state)).toEqual(['bought', 'bought', 'bought', 'bought', 'omitted']);
    const first = await admin.query(api.recovery_report.detail, { storeId, flow: 'post', orderId: page[0].orderId });
    expect(first.bought).toBe(true);
    expect(JSON.stringify(original.deliveries)).not.toContain('Curso avanzado');
    await expect(child(t)).rejects.toThrow();
    await pass(t, 12);
    expect(offers(resend)).toHaveLength(0);
    expect(await deliveries(t)).toEqual([[3, 'skipped', 'status_changed']]);
  });

  it('does not reuse a Resend key for a changed discount', async () => {
    const { t, resend, admin, offerId } = await bought({ statuses: [200, 500] });
    await t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await pass(t, 12);
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 20 } });
    await pass(t, 1);
    expect(offers(resend)).toHaveLength(1);
    expect(await deliveries(t)).toEqual([[3, 'skipped', 'content_changed']]);
    await pass(t, 11);
    expect(offers(resend)[1].body.subject).toBe('Your 20% discount is still saved');
  });

  it('does not resend a different converted price under the same key', async () => {
    const { t, resend } = await bought({ euroRate: 0.92, statuses: [200, 500] });
    await pass(t, 12);
    const [rate] = await rows(t, 'fxRates');
    await t.run(ctx => ctx.db.patch(rate._id, { rates: { EUR: 0.88 } }));
    await pass(t, 1);
    expect(offers(resend)).toHaveLength(1);
    expect(await deliveries(t)).toEqual([[3, 'skipped', 'content_changed']]);
    await pass(t, 11);
    expect(offers(resend)[1].body.text).toContain(paidTotal({ total: 4100, currency: 'EUR' }));
  });

  it('preserves the final unlock when a late reminder retry delays the commercial email', async () => {
    const { t, resend, stage } = await bought({ statuses: [200, 200, 200, 500, 200] });
    await pass(t, 12);
    await pass(t, 12);
    await pass(t, 22 + 19 / 60);
    await child(t);
    await expire(t);
    await pass(t, 40 / 60);
    await pass(t, 2 / 60);
    expect(offers(resend)).toHaveLength(4);
    await pass(t, 59 / 60);
    expect(await stage()).toBe('final');
    expect(offers(resend)).toHaveLength(4);
    await pass(t, 2 / 60);
    expect(offers(resend)[4].body.subject).toBe('Our lowest price: 40% off');
    const [, , reminder, final] = await rows(t, 'postPurchaseEmails');
    expect(final.sentAt - reminder.sentAt).toBeGreaterThanOrEqual(HOUR);
  });

  it('is written in every language, without loose placeholders and escaping what people typed', () => {
    for (const language of STORE_LANGUAGE_CODES) for (const kind of ['spin', 'won', 'offer', 'final']) {
      const { subject, html, text } = postPurchaseEmail({
        to: 'a@example.com', name: '<b>Ana</b>', storeName: 'Tienda', language, kind, percent: 30,
        price: { total: 2100, currency: 'USD' },
        product: { name: 'Curso & más', description: '<i>Hola</i>' }, url: 'https://example.com/p', unsubscribe: { page: 'https://example.com/baja?id=1', post: 'https://example.com/api' },
      });
      expect(`${subject}${html}${text}`, `${language} ${kind}`).not.toMatch(/\{(producto|porcentaje|tienda|nombre)\}|undefined/);
      expect(html).not.toMatch(/<b>Ana|<i>Hola/);
      expect(html).toContain('$21.00 USD');
      expect(text).toContain('$21.00 USD');
    }
  });
});

describe('the buyer’s page across visits', () => {
  it('counts the sale once for Meta, whichever device opens it first', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    const claim = () => t.mutation(api.post_purchase.claimPurchaseEvent, { sessionId: 'cs_test_1' });
    expect(await claim()).toBe(false);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect([await claim(), await claim()]).toEqual([true, false]);
    expect(await t.mutation(api.post_purchase.claimPurchaseEvent, { sessionId: 'preview' })).toBe(false);
  });

  it('knows in the browser which events it already sent', () => {
    const saved = new Map();
    const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    vi.stubGlobal('localStorage', storage); vi.stubGlobal('sessionStorage', storage);
    vi.stubGlobal('window', { fbq: vi.fn() });
    expect(pixelTracked('purchase-x')).toBe(false);
    trackPixelOnce('purchase-x', ['1'], 'Purchase', {});
    expect(pixelTracked('purchase-x')).toBe(true);
  });

  it('sends the old address to the new one with its session', () => {
    expect(oldThanksRedirect({ search: '?session_id=cs_1' })).toEqual({ pathname: '../post-purchase', search: '?session_id=cs_1', hash: '' });
  });
});
