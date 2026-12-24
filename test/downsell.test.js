import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api } from './api';
import { backend, signedIn, mockStripe, stripeEvent, sendWebhook, openStore, openCheckout, WEBHOOK_SECRET, ADMIN, rows, paidSession, startCheckout } from './helpers';
import { watchBackIntent } from '../src/storefront/exit-intent.js';
import { discountedPrice, WHEEL_WIN_INDEX, wheelSegments } from '../shared/post-purchase.js';
import { canSpin, claimReopen, initialFunnel, openingStage, wheelRotation } from '../src/storefront/post-purchase-funnel.js';

beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', ADMIN);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// Main ebook $27 with one bonus and one extra, 25% downsell; post-purchase $47 with 30%.
async function campaign() {
  const t = backend();
  const admin = await signedIn(t, ADMIN);
  const downsell = { enabled: true, percent: 25 };
  const store = await openStore(admin, {
    name: 'Campaña', subdomain: 'inversion', downsell,
    bonuses: [{ key: 'bonus', name: 'Plantillas' }],
    upsells: [{ key: 'upsell', name: 'Audiolibro', price: 900 }],
    post: { key: 'post', name: 'Curso avanzado', price: 4700, downsellPercent: 30 },
  });
  await openCheckout(admin, store.storeId);
  return { t, admin, downsell, ...store };
}

const startPost = (t, extra = {}) => t.action(api.checkout.startPostPurchase, { parentSessionId: 'cs_test_1', attemptId: crypto.randomUUID(), via: 'path', ...extra });

const spin = t => t.mutation(api.post_purchase.spin, { sessionId: 'cs_test_1' });
// What the second email does (post_purchase_emails.ts), without waiting for it.
const unlockFinal = t => t.run(async ctx => { const order = (await ctx.db.query('orders').collect()).find(row => !row.parentOrderId); await ctx.db.patch(order._id, { postFinalAt: Date.now() }); });

describe('main product downsell', () => {
  it('publishes the discounted price only while the store has it on', async () => {
    const { t, admin, downsell, offerId } = await campaign();
    const view = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(view.downsell).toMatchObject({ percent: 25, price: 2025 });
    // The texts of the popup are fixed: the offer keeps none, also when a panel opened before
    // this change still sends them.
    expect(view.downsell.modalTitle).toBeUndefined();
    await admin.mutation(api.offers.update, { id: offerId, downsell: { ...downsell, modalTitle: 'Un regalo' } });
    expect((await t.run(ctx => ctx.db.get(offerId))).downsell).toEqual(downsell);
    expect(view.offer.main.price).toBe(2700);
    // An offer saved when it still kept those texts: they never reach a page, and the next save drops them.
    await t.run(ctx => ctx.db.patch(offerId, { downsell: { ...downsell, modalTitle: 'Un regalo', pageSubtitle: '' } }));
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).downsell).not.toHaveProperty('modalTitle');
    await admin.mutation(api.offers.update, { id: offerId, downsell });
    expect((await t.run(ctx => ctx.db.get(offerId))).downsell).toEqual(downsell);
    await admin.mutation(api.offers.update, { id: offerId, downsell: { ...downsell, enabled: false } });
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).downsell).toBeNull();
    await expect(startCheckout(t, { downsell: true })).rejects.toThrow();
    expect(await rows(t, 'orders')).toHaveLength(0);
  });

  it('charges the discounted main product with its bonuses and never with extras', async () => {
    const { t, admin, ids } = await campaign();
    const stripe = mockStripe();
    await expect(startCheckout(t, { downsell: true, upsellProductIds: [ids.upsell] })).rejects.toThrow();
    await startCheckout(t, { downsell: true });
    expect(stripe.requests[0].body['line_items[0][price_data][unit_amount]']).toBe('2025');
    const [order] = await rows(t, 'orders');
    expect(order).toMatchObject({ downsell: true, total: 2025 });
    expect(order.items.map(item => [item.role, item.price])).toEqual([['main', 2025], ['bonus', 0]]);

    // A charge at the regular price does not deliver the discounted order: it is held for review.
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect(await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).toMatchObject({ status: 'needs_review', deliveries: [] });
    await startCheckout(t, { downsell: true });
    await sendWebhook(t, paidSession('cs_test_2', 2025));
    const delivery = await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_2' });
    expect(delivery.deliveries.map(link => link.url)).toEqual(['https://files.example.com/main.pdf', 'https://files.example.com/bonus.pdf']);
    expect((await admin.query(api.orders.list, {}))[0]).toMatchObject({ downsell: true, total: 2025, status: 'paid' });
  });

  it('opens the discounted order in a Payment Element session that asks for contact details', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    // A browser still running the previous form sends a name, and is told the session needs it.
    const legacy = { downsell: true, elements: true, attemptId: crypto.randomUUID() };
    expect(await startCheckout(t, legacy)).toMatchObject({ requireName: true });
    expect(stripe.requests[0].body).toMatchObject({ ui_mode: 'elements', 'name_collection[individual][enabled]': 'true', 'line_items[0][price_data][unit_amount]': '2025' });
    expect(stripe.requests[0].body.customer_email).toBeUndefined();
    // The same order reopened by the email-only form keeps its session, so the form must ask for the name.
    expect(await startCheckout(t, { ...legacy, emailOnly: true })).toMatchObject({ sessionId: 'cs_test_1', requireName: true });
  });

  it('opens the discounted order with only an email, like the main checkout', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    const args = { downsell: true, elements: true, emailOnly: true, attemptId: crypto.randomUUID() };
    const first = await startCheckout(t, args);
    expect(first).toMatchObject({ requireName: false });
    expect(stripe.requests[0].body).toMatchObject({ ui_mode: 'elements', 'line_items[0][price_data][unit_amount]': '2025' });
    expect(stripe.requests[0].body['name_collection[individual][enabled]']).toBeUndefined();
    expect(await startCheckout(t, args)).toEqual(first);
  });

  it('delivers the discounted order to the address its own attempt chose before paying', async () => {
    const { t } = await campaign();
    mockStripe();
    const attemptId = crypto.randomUUID();
    const { sessionId } = await startCheckout(t, { downsell: true, elements: true, emailOnly: true, attemptId });
    const save = patch => t.mutation(api.checkout.setDeliveryEmail, { sessionId, attemptId, email: 'chosen@example.com', ...patch });
    // /oferta does not charge when this is refused: only the attempt that opened the order can choose.
    expect(await save({ attemptId: crypto.randomUUID() })).toBe(false);
    expect(await save({})).toBe(true);
    await sendWebhook(t, paidSession(sessionId, 2025, { customer_details: { email: 'wallet@example.com', name: 'Wallet Owner' } }));
    expect((await rows(t, 'orders'))[0]).toMatchObject({ status: 'paid', downsell: true, buyer: { email: 'chosen@example.com' } });
    expect(await save({ email: 'late@example.com' })).toBe(false);
  });

  it('charges the main product at the final price shown on /oferta', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    const { downsell } = await t.query(api.storefront.getCheckout, { subdomain: 'inversion' });
    expect(downsell).toMatchObject({ percent: 25, price: 2025, finalPercent: 35, finalPrice: 1755 });
    const attemptId = crypto.randomUUID();
    await startCheckout(t, { downsell: true, finalDownsell: true, attemptId });
    expect(stripe.requests[0].body['line_items[0][price_data][unit_amount]']).toBe('1755');
    expect((await rows(t, 'orders'))[0]).toMatchObject({ total: 1755, finalDownsell: true });
    await expect(startCheckout(t, { downsell: true, attemptId })).rejects.toThrow();
    await expect(startCheckout(t, { finalDownsell: true })).rejects.toThrow();
    expect(await rows(t, 'orders')).toHaveLength(1);
  });

  it('leaves the regular checkout at full price', async () => {
    const { t } = await campaign();
    mockStripe();
    await startCheckout(t);
    const [order] = await rows(t, 'orders');
    expect(order.total).toBe(2700);
    expect(order.downsell).toBeUndefined();
  });

  it('validates the percentage and keeps the saved downsell when an update omits it', async () => {
    const { admin, downsell, offerId } = await campaign();
    const update = change => admin.mutation(api.offers.update, { id: offerId, ...change });
    for (const percent of [0, 91, 12.5]) await expect(update({ downsell: { ...downsell, percent } })).rejects.toThrow();
    await expect(update({ postPurchase: { enabled: true, downsellPercent: 95 } })).rejects.toThrow();
    await update({ tracking: { metaPixelIds: [] } });
    expect((await admin.query(api.offers.get, { id: offerId })).downsell).toMatchObject({ enabled: true, percent: 25 });
    await expect(update({ downsell: { ...downsell, enabled: false, percent: 0 } })).resolves.toBeTruthy();
  });
});

describe('post-purchase downsell', () => {
  it('offers the discount after the first payment and charges it only when asked', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await startCheckout(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toMatchObject({ price: 4700, downsellPercent: 30, downsellPrice: 3290 });

    await startPost(t);
    // The browser cannot ask for a discount nobody unlocked.
    await expect(startPost(t, { downsell: true })).rejects.toThrow(/todavía no está disponible/);
    expect(await spin(t)).toEqual({ percent: 30 });
    await startPost(t, { downsell: true });
    expect(stripe.requests.slice(1).map(request => request.body['line_items[0][price_data][unit_amount]'])).toEqual(['4700', '3290']);
    const [, regular, discounted] = await rows(t, 'orders');
    expect(regular.downsell).toBeUndefined();
    expect(discounted).toMatchObject({ downsell: true, total: 3290 });
    expect(discounted.items.map(item => [item.role, item.price])).toEqual([['post_purchase', 3290]]);
  });

  it('has no discounted price when the store did not set one', async () => {
    const { t, admin, offerId } = await campaign();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true } });
    mockStripe();
    await startCheckout(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const offer = (await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer;
    expect(offer).toMatchObject({ price: 4700 });
    expect(offer.downsellPrice).toBeUndefined();
    await expect(spin(t)).rejects.toThrow();
    await expect(startPost(t, { downsell: true })).rejects.toThrow();
  });
});

describe('the wheel', () => {
  it('keeps the discount on the purchase, once, for any device that opens it', async () => {
    const { t } = await campaign();
    mockStripe();
    await startCheckout(t);
    await expect(spin(t)).rejects.toThrow();
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    const stage = async () => (await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer.stage;
    expect(await stage()).toBe('offer');
    await spin(t);
    expect(await stage()).toBe('downsell');
    const { postSpunAt } = (await rows(t, 'orders'))[0];
    await spin(t);
    expect((await rows(t, 'orders'))[0].postSpunAt).toBe(postSpunAt);
    await unlockFinal(t);
    expect(await stage()).toBe('final');
    await expect(t.mutation(api.post_purchase.spin, { sessionId: 'preview' })).rejects.toThrow();
  });

  it('cannot be spun while the checkout has it off, and a discount already won stays', async () => {
    const { t, admin, offerId } = await campaign();
    const publish = async on => {
      await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { popupOptions: { postDownsell: on } } });
      await admin.mutation(api.offer_checkout.publish, { offerId });
    };
    mockStripe();
    await startCheckout(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    await publish(false);
    await expect(spin(t)).rejects.toThrow();
    await publish(true);
    await spin(t);
    await publish(false);
    await expect(startPost(t, { downsell: true })).resolves.toBeTruthy();
  });

  it('never shows a number above the one it stops at', () => {
    expect(wheelSegments(50)).toEqual([10, 25, 5, 50, 15, 30, 20, 40]);
    for (let percent = 1; percent <= 90; percent++) {
      const segments = wheelSegments(percent);
      expect(segments[WHEEL_WIN_INDEX]).toBe(percent);
      expect(segments.every(value => Number.isInteger(value) && value >= 1 && value <= percent)).toBe(true);
    }
  });

  it('always stops inside the winning slice', () => {
    for (const random of [0, .5, 1]) {
      // The slice under the pointer once the wheel turned that far.
      const at = ((-wheelRotation(WHEEL_WIN_INDEX, 8, random) % 360) + 360) % 360;
      expect(Math.floor(at / 45)).toBe(WHEEL_WIN_INDEX);
    }
  });
});

describe('downsell prices', () => {
  it('rounds to the minor unit', () => {
    expect(discountedPrice(1699000, 25)).toBe(1274250);
    expect(discountedPrice(999, 25)).toBe(749);
  });
});

describe('back intent', () => {
  function fakeWindow(hasBeenActive) {
    const listeners = new Map();
    const win = {
      navigator: hasBeenActive === undefined ? {} : { userActivation: { hasBeenActive } },
      history: { state: { idx: 3 }, pushed: [], pushState(state, title) { this.pushed.push([state, title]); } },
      addEventListener: (name, handler) => listeners.set(name, handler),
      removeEventListener: (name, handler) => { if (listeners.get(name) === handler) listeners.delete(name); },
      fire: name => listeners.get(name)?.(),
      listeners,
    };
    return win;
  }

  it('adds one entry for the same address and reports the first back only', () => {
    const win = fakeWindow(true);
    const onBack = vi.fn();
    watchBackIntent(win, onBack);
    expect(win.history.pushed).toEqual([[{ idx: 3, offerExitGuard: true }, '']]);
    win.fire('popstate');
    win.fire('popstate');
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(win.listeners.size).toBe(0);
  });

  it('waits for the first interaction before adding the entry', () => {
    const win = fakeWindow(false);
    const onBack = vi.fn();
    watchBackIntent(win, onBack);
    win.fire('pointerdown');
    win.fire('popstate');
    expect(win.history.pushed).toHaveLength(0);
    expect(onBack).not.toHaveBeenCalled();
    win.navigator.userActivation.hasBeenActive = true;
    win.fire('pointerup');
    win.fire('keydown');
    expect(win.history.pushed).toHaveLength(1);
    win.fire('popstate');
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('works without the activation API and stops listening on cleanup', () => {
    const win = fakeWindow();
    const onBack = vi.fn();
    const stop = watchBackIntent(win, onBack);
    expect(win.history.pushed).toHaveLength(1);
    stop();
    expect(win.listeners.size).toBe(0);
  });
});

describe('post-purchase last discount', () => {
  it('charges 10 more points than the downsell in its own order', async () => {
    const { t } = await campaign();
    const stripe = mockStripe();
    await startCheckout(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toMatchObject({ finalPercent: 40, finalPrice: 2820 });

    await spin(t);
    await startPost(t, { downsell: true });
    await expect(startPost(t, { downsell: true, finalDownsell: true })).rejects.toThrow();
    await unlockFinal(t);
    await startPost(t, { downsell: true, finalDownsell: true });
    // Asking again for the same step reuses its pending order.
    await startPost(t, { downsell: true, finalDownsell: true });
    expect(stripe.requests.slice(1, 3).map(request => request.body['line_items[0][price_data][unit_amount]'])).toEqual(['3290', '2820']);
    const children = (await rows(t, 'orders')).filter(order => order.parentOrderId);
    expect(children.map(order => [order.total, Boolean(order.downsell), Boolean(order.finalDownsell)])).toEqual([[3290, true, false], [2820, true, true]]);
  });

  it('takes 10% off the regular price when the store set no downsell', async () => {
    const { t, admin, offerId } = await campaign();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true } });
    mockStripe();
    await startCheckout(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toMatchObject({ finalPercent: 10, finalPrice: 4230 });
    await unlockFinal(t);
    await startPost(t, { downsell: true, finalDownsell: true });
    expect((await rows(t, 'orders')).find(order => order.finalDownsell)).toMatchObject({ total: 4230 });
  });

  it('never goes above 90% off', async () => {
    const { t, admin, offerId } = await campaign();
    await admin.mutation(api.offers.update, { id: offerId, postPurchase: { enabled: true, downsellPercent: 85 } });
    mockStripe();
    await startCheckout(t);
    await sendWebhook(t, paidSession('cs_test_1', 2700));
    expect((await t.query(api.storefront.getDelivery, { sessionId: 'cs_test_1' })).postPurchaseOffer).toMatchObject({ finalPercent: 90, finalPrice: 470 });
  });
});

describe('post-purchase page steps', () => {
  const withWheel = { price: 4700, downsellPrice: 3290, downsellPercent: 30, finalPrice: 2820 };
  const withoutWheel = { price: 4700, finalPrice: 4230 };

  it('opens on the full price, with a wheel for the page to show after it', () => {
    expect(openingStage(withWheel)).toBe('offer');
    expect(canSpin(withWheel)).toBe(true);
  });

  it('has no wheel when the store set no discount', () => {
    expect(openingStage(withoutWheel)).toBe('offer');
    expect(canSpin(withoutWheel)).toBe(false);
    expect(claimReopen(withoutWheel, initialFunnel(), 'visibility')).toBeNull();
  });

  it('leaves who already has a discount with the page, and opens no modal for who comes from an email', () => {
    for (const stage of ['downsell', 'final']) {
      expect(openingStage({ ...withWheel, stage })).toBeNull();
      expect(canSpin({ ...withWheel, stage })).toBe(false);
      expect(claimReopen({ ...withWheel, stage }, initialFunnel(), 'mouse')).toBeNull();
    }
    expect(openingStage(withWheel, true)).toBeNull();
    expect(canSpin(withWheel)).toBe(true);
    expect(openingStage(withoutWheel, true)).toBeNull();
  });

  it('reopens once when the buyer comes back to the tab and twice when the mouse leaves', () => {
    let funnel = claimReopen(withWheel, initialFunnel(), 'visibility');
    expect(claimReopen(withWheel, funnel, 'visibility')).toBeNull();
    funnel = claimReopen(withWheel, funnel, 'mouse');
    funnel = claimReopen(withWheel, funnel, 'mouse');
    expect(funnel.reopens).toEqual({ visibility: 1, mouse: 2 });
    expect(claimReopen(withWheel, funnel, 'mouse')).toBeNull();
  });
});

describe('downsell offer video', () => {
  it('saves an optional VSL and rejects links that are not a known player or video', async () => {
    const { t, admin, downsell, offerId } = await campaign();
    const save = videoUrl => admin.mutation(api.offers.update, { id: offerId, downsell: { ...downsell, videoUrl } });
    await save(' https://youtu.be/dQw4w9WgXcQ ');
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).downsell.videoUrl).toBe('https://youtu.be/dQw4w9WgXcQ');
    await expect(save('https://example.com/page')).rejects.toThrow(/Video de la oferta/);
    await save('');
    expect((await t.query(api.storefront.getCheckout, { subdomain: 'inversion' })).downsell.videoUrl).toBeUndefined();
  });
});
