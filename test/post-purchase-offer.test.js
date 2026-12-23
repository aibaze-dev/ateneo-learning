import { describe, it, expect } from 'vitest';
import { api } from './api';
import { normalizeCheckout } from '../shared/checkout-content.js';
import { mockStripe, stripeEvent, sendWebhook, content, rows } from './helpers';
import { campaign, campaignEnv, attempt, start, paidSession, repriced } from './campaign-fixture';

campaignEnv();

describe('post-purchase offer', () => {
  const startPost = (t, parentSessionId, attemptId = attempt()) =>
    t.action(api.checkout.startPostPurchase, { parentSessionId, attemptId, via: 'path' });

  it('validates a market comparison price and keeps it separate from the amount charged', async () => {
    const { t, admin, storeId, offerId, prices, ids } = await campaign();
    const save = reference => admin.mutation(api.stores.setPrices, {
      id: storeId, prices: repriced(prices, ids.post, { reference }),
    });
    await expect(save(4700)).rejects.toThrow('mayor al precio de venta');
    await save(7900);
    const preview = await admin.query(api.offer_checkout.preview, { offerId, storeId });
    expect(preview.sale.postPurchase).toMatchObject({ price: 4700, compareAtPrice: 7900 });
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const delivery = () => t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect((await delivery()).postPurchaseOffer).toMatchObject({ price: 4700, compareAtPrice: 7900 });
    expect((await startPost(t, 'cs_test_1')).total).toBe(4700);
    await admin.mutation(api.stores.setPrices, { id: storeId, prices });
    expect((await delivery()).postPurchaseOffer.compareAtPrice).toBeUndefined();
  });

  it('is a second order linked to the first one that never alters the first purchase', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await start(t);
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
    await sendWebhook(t, paidSession('cs_test_1', 2700));

    const payment = await startPost(t, 'cs_test_1');
    expect(payment).toMatchObject({ clientSecret: 'secret_2', sessionId: 'cs_test_2' });
    expect(stripe.requests[1].body['line_items[0][price_data][unit_amount]']).toBe('4700');
    const [parent, child] = await rows(t, 'orders');
    expect(payment.orderId).toBe(child._id);
    expect(child).toMatchObject({ parentOrderId: parent._id, status: 'pending', total: 4700 });
    expect(child.items.map(item => item.role)).toEqual(['post_purchase']);
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).deliveries).toEqual([]);

    // Abandoning the second checkout leaves the first purchase and its links untouched.
    await sendWebhook(t, stripeEvent('checkout.session.expired', { id: 'cs_test_2', payment_status: 'unpaid' }));
    const first = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(first.status).toBe('paid');
    expect(first.deliveries).toHaveLength(2);
    expect(first.postPurchaseOffer).not.toBeNull();

    await startPost(t, 'cs_test_1');
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    const second = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_3' });
    expect(second).toMatchObject({ status: 'paid', isPostPurchase: true, postPurchaseOffer: null });
    expect(second.deliveries.map(link => link.url)).toEqual([
      'https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf', 'https://files.example.com/post.pdf',
    ]);
    // The emails and the browser lead back to the first purchase: it hands over everything too.
    const back = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(back.postPurchaseOffer).toBeNull();
    expect(back.deliveries).toEqual(second.deliveries);
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
    await expect(startPost(t, 'cs_test_3')).rejects.toThrow();
  });

  it('opens a Payment Element session that reuses the buyer of the first purchase', async () => {
    const { t, admin } = await campaign();
    const stripe = mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path', elements: true });
    const { body } = stripe.requests[1];
    expect(body).toMatchObject({ ui_mode: 'elements', customer_email: 'buyer@example.com' });
    expect(body['name_collection[individual][enabled]']).toBeUndefined();
    expect(body['phone_number_collection[enabled]']).toBeUndefined();

    // Stripe does not ask the name again, so the order keeps the one from the first purchase.
    await sendWebhook(t, paidSession('cs_test_2', 4700, { customer_details: { email: 'buyer@example.com', name: null } }));
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ isPostPurchase: true, status: 'paid', buyer: { email: 'buyer@example.com', name: 'Compradora' } });
  });

  it('only asks for email when the original payment did not return one', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    const parent = await start(t);
    await sendWebhook(t, paidSession(parent.sessionId, parent.total, { customer_details: { email: null, name: null } }));
    const child = await t.action(api.checkout.startPostPurchase, {
      parentSessionId: parent.sessionId, attemptId: attempt(), via: 'path', elements: true,
    });
    const { body } = stripe.requests[1];
    expect(body.customer_email).toBeUndefined();
    expect(body['name_collection[individual][enabled]']).toBeUndefined();
    await sendWebhook(t, paidSession(child.sessionId, child.total, { customer_details: { email: 'new@example.com' } }));
    const [original, extra] = await rows(t, 'orders');
    expect(original.buyer.email).toBe('');
    expect(extra).toMatchObject({ parentOrderId: original._id, status: 'paid', buyer: { email: 'new@example.com', name: '' } });
  });

  it('shares one order between tabs so the offer can only be paid once', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const first = await startPost(t, 'cs_test_1');
    expect(await startPost(t, 'cs_test_1')).toEqual(first);
    expect((await rows(t, 'orders')).filter(order => order.parentOrderId)).toHaveLength(1);
    expect(stripe.requests.slice(1).map(request => request.method)).toEqual(['POST', 'GET']);
    expect(stripe.requests[2].url).toBe('https://api.stripe.com/v1/checkout/sessions/' + first.sessionId);
  });

  it('rechecks the current price and availability before reusing an open post checkout', async () => {
    const { t, admin, storeId, ids, prices, offerId } = await campaign();
    mockStripe();
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const id = attempt();
    await startPost(t, 'cs_test_1', id);
    await t.run(ctx => ctx.db.patch(storeId, { prices: repriced(prices, ids.post, { price: 3100 }) }));
    await expect(startPost(t, 'cs_test_1', id)).rejects.toThrow();
    expect((await startPost(t, 'cs_test_1')).total).toBe(3100);
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
  });

  it('holds overlapping purchases of the same additional product from two different receipts', async () => {
    const { t } = await campaign();
    mockStripe();
    for (const id of ['cs_test_1', 'cs_test_2']) {
      await start(t);
      await sendWebhook(t, paidSession(id, 2700));
    }
    await startPost(t, 'cs_test_1');
    await startPost(t, 'cs_test_2');
    await sendWebhook(t, paidSession('cs_test_3', 4700));
    await sendWebhook(t, paidSession('cs_test_4', 4700));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_4' })).toMatchObject({ status: 'needs_review', deliveries: [] });
    const original = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' });
    expect(original.status).toBe('paid');
    expect(original.deliveries).toHaveLength(2);
  });

  it('holds for review a second paid order of the same offer instead of delivering it again', async () => {
    const { t, admin, offerId } = await campaign();
    mockStripe();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 50 } });
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await startPost(t, 'cs_test_1');
    await t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
    await t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: attempt(), via: 'path', downsell: true });
    await sendWebhook(t, paidSession('cs_test_2', 4700));
    await sendWebhook(t, paidSession('cs_test_3', 2350));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' })).status).toBe('paid');
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_3' })).toMatchObject({ status: 'needs_review', deliveries: [] });
    const held = (await admin.query(api.orders.list, {})).find(order => order.status === 'needs_review');
    expect(held).toMatchObject({ downsell: true, reviewReason: 'duplicate', charged: { amount: 2350, currency: 'USD' } });
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
  });

  it('is not offered when the store has it disabled', async () => {
    const { t, admin, offerId } = await campaign();
    mockStripe();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
    await start(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    await expect(startPost(t, 'cs_test_1')).rejects.toThrow();
  });
});

describe('post-purchase checkout content', () => {
  it('previews drafts but delivers only published post-purchase content after a confirmed payment', async () => {
    const { t, admin, storeId, offerId } = await campaign();
    const draft = normalizeCheckout(content);
    draft.postOptions = { showCover: false, showPaymentNote: true };
    draft.popupOptions = { backCheckout: false, postOnReturn: false, postFinal: false };
    draft.postPurchaseBenefits = { enabled: true, title: 'Tu siguiente paso', subtitle: '', items: [{ title: 'Profundizá', description: 'Contenido adicional', icon: 'book' }] };
    draft.postPurchaseVideo = { enabled: true, format: 'reel', title: 'Presentación del curso', url: 'https://example-123.convex.cloud/api/storage/4e364f57-c5e6-4e8f-a3cb-0d97e097b5dc' };
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: draft });
    // The editor previews the draft with what the store sells after the purchase.
    const preview = () => admin.query(api.offer_checkout.preview, { offerId, storeId });
    expect((await preview()).sale.postPurchase).toMatchObject({ enabled: true, productId: expect.any(String), price: 4700 });
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft).toMatchObject({ postPurchaseVideo: draft.postPurchaseVideo, postPurchaseBenefits: draft.postPurchaseBenefits });
    mockStripe();
    await start(t);
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const beforePublish = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    expect(beforePublish.postPurchaseOffer).toMatchObject({ name: 'Curso avanzado', price: 4700 });
    expect(beforePublish.postPurchaseOffer.content.postPurchaseVideo.enabled).toBe(false);
    expect(beforePublish.postPurchaseOffer.content.postPurchaseBenefits.items).toEqual([]);
    expect(beforePublish.postPurchaseOffer.content.popupOptions).toEqual({});
    expect(JSON.stringify(beforePublish.postPurchaseOffer)).not.toContain('files.example.com');
    await admin.mutation(api.offer_checkout.publish, { offerId });
    const afterPublish = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' });
    // The texts of the offer card are fixed: publishing changes what the seller wrote.
    expect(afterPublish.postPurchaseOffer.content.postPurchase).toEqual(beforePublish.postPurchaseOffer.content.postPurchase);
    expect(afterPublish.postPurchaseOffer.content.postPurchaseVideo).toEqual(draft.postPurchaseVideo);
    expect(afterPublish.postPurchaseOffer.content.postPurchaseBenefits).toMatchObject(draft.postPurchaseBenefits);
    expect(afterPublish.postPurchaseOffer.price).toBe(4700);
    for (const key of ['postOptions', 'popupOptions']) expect(afterPublish.postPurchaseOffer.content[key]).toEqual(draft[key]);
    const publicView = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(publicView.content.popupOptions).toEqual(draft.popupOptions);
    expect(publicView.offer.main.price).toBe(2700);
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: false } });
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toBeNull();
    expect((await preview()).sale.postPurchase.enabled).toBe(false);
  });

  it('validates popup options and protects draft updates', async () => {
    const { t, admin, offerId } = await campaign();
    const save = (client, patch) => client.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, ...patch } });
    for (const patch of [
      { popupOptions: { postEnabled: 'false' } }, { postOptions: { showCover: null } },
      // The checkout has no popup of a landing and no texts of its own: they follow each market's language.
      { popupOptions: { landingExit: false } }, { popupOptions: { backLanding: false } },
      { postLabels: { paidTitle: 'Gracias' } }, { landingExit: { exitTitle: 'Antes de salir' } }, { backPopup: { modalTitle: 'Un precio para vos' } },
    ]) await expect(save(admin, patch)).rejects.toThrow();
    await expect(save(t, { popupOptions: { postEnabled: false } })).rejects.toThrow();
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).content.popupOptions).toEqual({});
    await save(admin, { popupOptions: { postEnabled: false }, postOptions: { showCover: false } });
    expect((await admin.query(api.offer_checkout.get, { offerId })).draft).toMatchObject({ popupOptions: { postEnabled: false }, postOptions: { showCover: false } });
  });

  it('rejects invalid video settings and overlong copy without publishing changes', async () => {
    const { t, admin, offerId } = await campaign();
    const draft = normalizeCheckout(content);
    const live = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    const save = patch => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...draft, ...patch } });
    for (const url of ['', 'javascript:alert(1)', 'https://example.com/page', 'http://example.com/video.mp4', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ']) {
      await expect(save({ postPurchaseVideo: { enabled: true, title: '', url } })).rejects.toThrow();
    }
    await expect(save({ postPurchaseBenefits: { ...draft.postPurchaseBenefits, title: 'x'.repeat(121) } })).rejects.toThrow();
    await expect(save({ postPurchaseBenefits: { ...draft.postPurchaseBenefits, items: Array(7).fill({ title: 'a', description: '', icon: 'check' }) } })).rejects.toThrow();
    await expect(save({ postPurchaseVideo: { enabled: false, title: '', url: 'https://example.com/video.mp4' } })).resolves.toBeDefined();
    expect(await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).toEqual(live);
  });
});
