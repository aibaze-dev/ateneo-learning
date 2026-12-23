import { describe, it, expect, vi } from 'vitest';
import { api } from './api';
import { backend, mockStripe, stripeEvent, sendWebhook, content, product, rows } from './helpers';
import { campaign, campaignEnv, start, paidSession } from './campaign-fixture';

campaignEnv();

describe('stripe webhook and delivery', () => {
  it('accepts a signed dispute once, including when Stripe redelivers the original snapshot', async () => {
    const t = backend();
    const dispute = { id: 'dp_test', status: 'needs_response' };
    const event = stripeEvent('charge.dispute.created', dispute);
    const stripeApi = vi.fn()
      .mockResolvedValueOnce(Response.json(dispute))
      .mockResolvedValueOnce(Response.json({ ...dispute, status: 'lost' }))
      .mockResolvedValueOnce(Response.json({ ...dispute, status: 'lost' }));
    vi.stubGlobal('fetch', stripeApi);
    expect((await sendWebhook(t, event, { secret: 'whsec_wrong' })).status).toBe(400);
    expect(stripeApi).not.toHaveBeenCalled();
    expect((await sendWebhook(t, event)).status).toBe(200);
    expect((await sendWebhook(t, event)).status).toBe(200);
    const url = 'https://api.stripe.com/v1/disputes/dp_test';
    expect(stripeApi.mock.calls.map(([path, init]) => [init.method, path])).toEqual([
      ['GET', url], ['POST', url + '/close'], ['GET', url],
    ]);
    expect(new Headers(stripeApi.mock.calls[1][1].headers).get('Idempotency-Key')).toBe('accept-dispute-dp_test');
  });

  it('skips inquiries and lets Stripe retry a failed dispute closure', async () => {
    const t = backend();
    const dispute = { id: 'dp_test', status: 'needs_response' };
    const event = stripeEvent('charge.dispute.created', dispute);
    const stripeApi = vi.fn()
      .mockResolvedValueOnce(Response.json(dispute))
      .mockResolvedValueOnce(Response.json({ error: { message: 'Permission denied' } }, { status: 403 }))
      .mockResolvedValueOnce(Response.json(dispute))
      .mockResolvedValueOnce(Response.json({ ...dispute, status: 'lost' }));
    vi.stubGlobal('fetch', stripeApi);
    const inquiry = stripeEvent('charge.dispute.created', { ...dispute, status: 'warning_needs_response' });
    expect((await sendWebhook(t, inquiry)).status).toBe(200);
    expect(stripeApi).not.toHaveBeenCalled();
    expect((await sendWebhook(t, event)).status).toBe(502);
    expect((await sendWebhook(t, event)).status).toBe(200);
  });

  it.each([
    ['buyer@example.com', 'Ana'],
    ['other@example.com', ''],
  ])('uses a known name only for its own payment email %s', async (email, name) => {
    const { t } = await campaign();
    mockStripe();
    const { sessionId, total } = await t.action(api.checkout.start, {
      subdomain: 'inversion', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', elements: true, emailOnly: true,
    });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'Buyer@example.com', name: 'Ana' });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'buyer@example.com' });
    const event = paidSession(sessionId, total, { customer_details: { email } });
    await sendWebhook(t, event);
    await sendWebhook(t, event);
    expect(await rows(t, 'orders')).toMatchObject([{ buyer: { email, name }, status: 'paid' }]);
    expect(await rows(t, 'webhookEvents')).toHaveLength(1);
    expect((await t.query(api.storefront.getDelivery, { sessionId })).deliveries).toHaveLength(2);
  });

  it('shows links only after a verified payment and applies a repeated event once', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    const pending = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(pending).toMatchObject({ status: 'pending', deliveries: [], postPurchaseOffer: null });

    const event = paidSession('cs_test_1', 2700);
    expect((await sendWebhook(t, event)).status).toBe(200);
    expect((await sendWebhook(t, event)).status).toBe(200);
    expect(await rows(t, 'webhookEvents')).toHaveLength(1);

    const paid = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(paid.status).toBe('paid');
    expect(paid.deliveries.map(link => link.url)).toEqual(['https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf']);
    expect(paid.postPurchaseOffer).toMatchObject({ name: 'Curso avanzado', price: 4700 });
    expect(JSON.stringify(paid.postPurchaseOffer)).not.toContain('files.example.com');

    const [order] = await admin.query(api.orders.list, {});
    expect(order).toMatchObject({ status: 'paid', total: 2700, buyer: { email: 'buyer@example.com', name: 'Compradora' }, stripePaymentIntentId: 'pi_cs_test_1' });
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_unknown' })).toBeNull();
    expect(await t.query(api.storefront.getDelivery, { sessionId: '' })).toBeNull();
  });

  it('delivers the current links of an edited product to past buyers, keeping the sold names', async () => {
    const { t, admin, ids } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await admin.mutation(api.products.update, { id: ids.main, ...product('Renombrado', 'nuevo') });

    const paid = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(paid.deliveries.map(link => link.url)).toEqual(['https://files.example.com/nuevo.pdf', 'https://files.example.com/bonus.pdf']);
    expect(paid.deliveries[0].productName).toBe('Ebook principal');
    expect(paid.items[0].name).toBe('Ebook principal');
    const [order] = await admin.query(api.orders.list, {});
    expect(order.deliveries[0].url).toBe('https://files.example.com/nuevo.pdf');
  });

  it('the thank-you page is dressed with the published checkout, not its draft, and keeps what was sold', async () => {
    const { t, admin, ids, offerId } = await campaign();
    const save = (accentColor, brandName) => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, purchaseStyle: { accentColor }, footer: { brandName, termsUrl: `https://example.com/${brandName}`, privacyUrl: '' } } });
    await save('#0055aa', 'Azul');
    await admin.mutation(api.offer_checkout.publish, { offerId });
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const page = () => t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    const sold = { status: 'paid', storeName: 'Azul', items: [{ name: 'Ebook principal', role: 'main', price: 2700 }, { name: 'Plantillas', role: 'bonus', price: 0 }] };
    const soldNames = ['Ebook principal', 'Plantillas'];
    expect(await page()).toMatchObject({ ...sold, presentation: { language: 'en', accentColor: '#0055aa', brandName: 'Azul', termsUrl: 'https://example.com/Azul', privacyUrl: '' } });

    // A draft nobody published and a product renamed after the sale change nothing of it.
    await save('#aa5500', 'Naranja');
    await admin.mutation(api.products.update, { id: ids.main, ...product('Renombrado', 'main') });
    const drafted = await page();
    expect(drafted).toMatchObject({ ...sold, presentation: { accentColor: '#0055aa', brandName: 'Azul', termsUrl: 'https://example.com/Azul' } });
    expect(drafted.deliveries.map(link => link.productName)).toEqual(soldNames);

    // Once published the page is dressed anew; what it says was sold stays.
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const published = await page();
    expect(published).toMatchObject({ ...sold, storeName: 'Naranja', presentation: { language: 'en', accentColor: '#aa5500', brandName: 'Naranja', termsUrl: 'https://example.com/Naranja' } });
    expect(published.deliveries.map(link => link.productName)).toEqual(soldNames);
  });

  it('rejects unsigned, wrongly signed and stale events without changing the order', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    const event = paidSession('cs_test_1', 2700);
    expect((await sendWebhook(t, event, { secret: 'whsec_wrong' })).status).toBe(400);
    expect((await sendWebhook(t, event, { timestamp: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(400);
    expect((await t.fetch('/api/stripe/webhook', { method: 'POST', body: JSON.stringify(event) })).status).toBe(400);
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    expect((await sendWebhook(t, event)).status).toBe(503);
    expect((await rows(t, 'orders'))[0].status).toBe('pending');
    expect(await rows(t, 'webhookEvents')).toHaveLength(0);
  });

  it('waits for delayed payments and confirms them once Stripe reports them paid', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700, { payment_status: 'unpaid' }));
    expect((await rows(t, 'orders'))[0].status).toBe('pending');
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_succeeded', paidSession('cs_test_1', 2700).data.object));
    expect((await rows(t, 'orders'))[0].status).toBe('paid');
    expect((await rows(t, 'webhookEvents')).map(event => event.status)).toEqual(['ignored', 'processed']);
  });

  it('marks declined delayed payments as failed instead of leaving them pending', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700, { payment_status: 'unpaid' }));
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: 'cs_test_1', payment_status: 'unpaid', payment_intent: 'pi_cs_test_1', amount_total: 2700, currency: 'usd' }));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'failed', deliveries: [] });
    expect((await admin.query(api.orders.list, {}))[0].status).toBe('failed');
  });

  it.each([false, true])('holds a late success on the same failed payment intent and reconciles an earlier refund (%s)', async refunded => {
    const { t, admin, storeId } = await campaign();
    mockStripe();
    const { sessionId } = await start(t);
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId, email: 'buyer@example.com', name: 'Ana' });
    const paid = paidSession(sessionId, 2700).data.object;
    const payment_intent = paid.payment_intent;
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_failed', { id: sessionId, payment_intent }));
    if (refunded) await sendWebhook(t, stripeEvent('charge.refunded', { payment_intent, refunded, currency: 'usd', amount_refunded: 2700 }));
    await sendWebhook(t, stripeEvent('checkout.session.async_payment_succeeded', paid));
    await sendWebhook(t, stripeEvent('checkout.session.completed', paid));
    const status = refunded ? 'refunded' : 'needs_review';
    expect(await t.query(api.storefront.getDelivery, { sessionId })).toMatchObject({ status, deliveries: [] });
    const [tx] = await rows(t, 'transactions');
    expect(tx).toMatchObject({ status, reviewReason: 'late', charged: { amount: 2700, currency: 'USD' } });
    expect(tx.emailCredit).toBeUndefined();
    const timeline = await admin.query(api.recovery_report.detail, { storeId, flow: 'cart', orderId: tx.orderId });
    expect(timeline.bought).toBe(true);
    expect((await rows(t, 'webhookEvents')).at(-1).status).toBe('ignored');
  });

  it('holds charges that differ from the order for review until they are refunded', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 100));
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const review = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(review).toMatchObject({ status: 'needs_review', deliveries: [], postPurchaseOffer: null });
    const [order] = await admin.query(api.orders.list, {});
    expect(order).toMatchObject({ status: 'needs_review', charged: { amount: 100, currency: 'USD' }, stripePaymentIntentId: 'pi_cs_test_1', buyer: { email: 'buyer@example.com' }, email: { status: 'skipped', error: 'not_configured' } });
    expect((await rows(t, 'webhookEvents')).map(event => event.status)).toEqual(['rejected', 'ignored']);

    await start(t);
    await sendWebhook(t, paidSession('cs_test_2', 2700, { currency: 'eur' }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).status).toBe('needs_review');

    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).status).toBe('refunded');
  });

  it('expires abandoned sessions and hides links again after a full refund', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await start(t);
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_1', payment_status: 'unpaid' }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).status).toBe('expired');

    await sendWebhook(t, paidSession('cs_test_2', 2700));
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_2', refunded: false }));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).deliveries).toHaveLength(2);
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_2', refunded: true }));
    const refunded = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' });
    expect(refunded).toMatchObject({ status: 'refunded', deliveries: [], postPurchaseOffer: null });
  });
});

describe('stripe events out of order', () => {
  it('applies a refund that arrives before its payment instead of delivering the links', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: true }));
    expect((await rows(t, 'orders'))[0].status).toBe('pending');
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'refunded', deliveries: [], postPurchaseOffer: null });
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ status: 'refunded', stripePaymentIntentId: 'pi_cs_test_1', buyer: { email: 'buyer@example.com' }, email: null });
    expect((await rows(t, 'webhookEvents')).map(event => event.status)).toEqual(['processed', 'processed']);
  });

  it('ignores partial refunds without an amount and refunds of other payments that arrive first', async () => {
    const { t } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_1', payment_intent: 'pi_cs_test_1', refunded: false }));
    await sendWebhook(t, stripeEvent('charge.refunded', { id: 'ch_2', payment_intent: 'pi_other', refunded: true }));
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).status).toBe('paid');
  });

  it('holds a payment reported for an order that had already expired', async () => {
    const { t, admin } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_1', payment_status: 'unpaid' }));
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'needs_review', deliveries: [] });
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ reviewReason: 'late', charged: { amount: 2700, currency: 'USD' } });
  });
});
