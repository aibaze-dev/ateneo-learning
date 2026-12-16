import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { mockStripe, mockResend, sendWebhook, stripeEvent, rows } from './helpers';
import { campaign, campaignEnv, attempt, start, paidSession } from './campaign-fixture';
import { postPurchaseEmail } from '../convex/lib/email_templates.ts';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { oldThanksRedirect } from '../src/storefront/store-paths.js';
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
  async function bought({ percent = 30, statuses, options } = {}) {
    const all = await campaign();
    const { t, admin, offerId } = all;
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, ...(percent ? { downsellPercent: percent } : {}) } });
    if (options) {
      await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { popupOptions: options } });
      await admin.mutation(api.offer_checkout.publish, { offerId });
    }
    mockStripe();
    vi.useFakeTimers();
    const resend = mockResend(statuses);
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await pass(t, 0);
    return { ...all, resend, stage: async () => (await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer?.stage };
  }
  const deliveries = async t => (await rows(t, 'postPurchaseEmails')).map(row => [row.step, row.delivery.status, row.delivery.error]);

  it('reminds the won price after a day and brings the last discount after two', async () => {
    const { t, admin, resend, stage } = await bought();
    await t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await pass(t, 23);
    expect(offers(resend)).toHaveLength(0);
    await pass(t, 1);
    const [first] = offers(resend);
    expect(first.body).toMatchObject({ to: ['buyer@example.com'], subject: 'Your 30% discount is still saved' });
    expect(first.body.html).toContain('/l/inversion/post-purchase?session_id=cs_test_1&amp;from=email');
    expect(first.body.text).toContain('Curso avanzado');
    expect(await stage()).toBe('downsell');
    await pass(t, 24);
    expect(offers(resend)).toHaveLength(2);
    expect(offers(resend)[1].body.subject).toBe('Our lowest price: 40% off');
    expect(await stage()).toBe('final');
    expect(await deliveries(t)).toEqual([[1, 'sent', undefined], [2, 'sent', undefined]]);
    const [order] = await admin.query(api.orders.list, {});
    expect(order.postEmails).toMatchObject({ bought: false, emails: [{ status: 'sent' }, { status: 'sent' }] });
    await pass(t, 24 * 30);
    expect(offers(resend)).toHaveLength(2);
  });

  it('invites who did not spin, and shows the plain offer without a discount', async () => {
    const spun = await bought();
    await pass(spun.t, 24);
    expect(offers(spun.resend)[0].body.subject).toBe('Your spin is still waiting');
    vi.useRealTimers(); vi.unstubAllGlobals();
    const plain = await bought({ percent: 0 });
    await pass(plain.t, 24);
    expect(offers(plain.resend)[0].body.subject).toBe('Add this to your purchase');
    await pass(plain.t, 24);
    expect(offers(plain.resend)[1].body.subject).toBe('Our lowest price: 10% off');
  });

  it('says nothing to who took the offer, was refunded or whose market stopped selling it', async () => {
    const taken = await bought();
    await taken.t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path' });
    await sendWebhook(taken.t, paidSession('cs_test_2', 4700));
    await pass(taken.t, 24);
    await pass(taken.t, 24);
    expect(offers(taken.resend)).toHaveLength(0);
    expect(await deliveries(taken.t)).toEqual([[1, 'skipped', 'status_changed'], [2, 'skipped', 'status_changed']]);

    vi.useRealTimers(); vi.unstubAllGlobals();
    const refunded = await bought();
    await sendWebhook(refunded.t, stripeEvent('charge.refunded', { id: 'ch_1', refunded: true, payment_intent: (await rows(refunded.t, 'transactions'))[0].stripePaymentIntentId }));
    await pass(refunded.t, 24);
    expect(await deliveries(refunded.t)).toEqual([[1, 'skipped', 'refunded']]);

    vi.useRealTimers(); vi.unstubAllGlobals();
    const off = await bought();
    await off.admin.mutation(api.offers.update, { id: off.offerId, postPurchase: { enabled: false } });
    await pass(off.t, 24);
    await off.admin.mutation(api.stores.setStatus, { id: off.storeId, status: 'draft' });
    await pass(off.t, 24);
    expect(await deliveries(off.t)).toEqual([[1, 'skipped', 'offer_inactive'], [2, 'skipped', 'store_inactive']]);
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

  it('unlocks the last discount without Resend, and not while it is switched off', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const { t, stage } = await bought();
    await pass(t, 24);
    await pass(t, 24);
    expect(await deliveries(t)).toEqual([[1, 'skipped', 'not_configured'], [2, 'skipped', 'not_configured']]);
    expect(await stage()).toBe('final');
    vi.useRealTimers(); vi.unstubAllGlobals();
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    const noFinal = await bought({ options: { postFinal: false } });
    await noFinal.t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await pass(noFinal.t, 24);
    await pass(noFinal.t, 24);
    expect(offers(noFinal.resend).map(email => email.body.subject)).toEqual(Array(2).fill('Your 30% discount is still saved'));
  });

  it('retries a temporary failure with the same key', async () => {
    const { t, resend } = await bought({ statuses: [200, 500, 200] });
    await pass(t, 24);
    expect(await deliveries(t)).toEqual([[1, 'pending', expect.any(String)]]);
    await pass(t, 1);
    expect(await deliveries(t)).toEqual([[1, 'sent', undefined]]);
    const keys = offers(resend).map(email => email.headers['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
  });

  it('stops for good from the page or from the button of the mail client', async () => {
    const { t, resend } = await bought();
    await pass(t, 24);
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
    await pass(t, 24);
    expect(await deliveries(t)).toEqual([[1, 'sent', undefined], [2, 'skipped', 'opted_out']]);
    // Their page still has the last discount, and an unknown link changes nothing.
    expect((await rows(t, 'orders'))[0].postFinalAt).toBeTruthy();
    expect(await t.query(api.post_purchase_emails.unsubscribePage, { id: 'nope' })).toBeNull();
    expect((await t.fetch('/api/email/unsubscribe?id=nope', { method: 'POST' })).status).toBe(404);
  });

  it('checks again between tries, and says why it gave up', async () => {
    const { t, resend } = await bought({ statuses: [200, 500] });
    await pass(t, 24);
    const [{ _id }] = await rows(t, 'postPurchaseEmails');
    await t.mutation(api.post_purchase_emails.unsubscribe, { id: _id });
    await pass(t, 1);
    expect(await deliveries(t)).toEqual([[1, 'skipped', 'opted_out']]);
    expect(offers(resend)).toHaveLength(1);
  });

  it('is written in every language, without loose placeholders and escaping what people typed', () => {
    for (const language of STORE_LANGUAGE_CODES) for (const kind of ['spin', 'won', 'offer', 'final']) {
      const { subject, html, text } = postPurchaseEmail({
        to: 'a@example.com', name: '<b>Ana</b>', storeName: 'Tienda', language, kind, percent: 30,
        product: { name: 'Curso & más', description: '<i>Hola</i>' }, url: 'https://example.com/p', unsubscribe: { page: 'https://example.com/baja?id=1', post: 'https://example.com/api' },
      });
      expect(`${subject}${html}${text}`, `${language} ${kind}`).not.toMatch(/\{(producto|porcentaje|tienda|nombre)\}|undefined/);
      expect(html).not.toMatch(/<b>Ana|<i>Hola/);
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
