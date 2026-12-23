import { describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { mockStripe, rows, startCheckout } from './helpers';
import { campaign, campaignEnv, start } from './campaign-fixture';
import { newEmailReturn } from '../convex/lib/email_returns';
import { checkoutUrl, commercialUrl, postPurchaseEmail, postPurchaseUrl, recoveryEmail, unsubscribeUrls } from '../convex/lib/email_templates';
import { emailRedirect } from '../src/storefront/useEmailReturn.js';
import { CART_STEPS, POST_STEPS, POST_HELP_STEP } from '../shared/email-calendar.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';

campaignEnv();
const site = 'https://shop.example.com';
const subdomain = 'inversion';
const buyer = { email: 'Ana@Example.com', name: 'Ana' };
const emailKey = 'ana@example.com';
const sessionId = 'cs_test_1';
const resolve = (t, args) => t.query(api.email_returns.resolve, args);
const click = (t, args, destination, navigationId = crypto.randomUUID()) =>
  t.mutation(api.email_returns.click, { ...args, destination, navigationId });

async function sent(destination = 'checkout') {
  const setup = await campaign();
  const { t, ids, storeId } = setup;
  const post = destination === 'post';
  mockStripe();
  await start(t, [ids.upsellA]);
  const [{ _id: orderId }] = await rows(t, 'orders');
  const [{ _id: txId }] = await rows(t, 'transactions');
  const status = post ? 'paid' : 'expired';
  const link = newEmailReturn(destination);
  const emailId = await t.run(async ctx => {
    await ctx.db.patch(orderId, { buyer, buyerEmailKey: emailKey, status });
    await ctx.db.patch(txId, { status });
    const fields = { storeId, orderId, emailKey, to: buyer.email, ...link,
      delivery: { status: 'sent', attempts: 1, updatedAt: Date.now() }, sentAt: Date.now() };
    return post ? ctx.db.insert('postPurchaseEmails', { ...fields, step: 3 })
      : ctx.db.insert('recoveryEmails', { ...fields, sequence: { orderId, step: destination === 'offer' ? 5 : 1 } });
  });
  const args = { subdomain, flow: post ? 'post' : 'cart', token: link.returnToken, ...(post && { sessionId }) };
  return { ...setup, args, orderId, txId, link, emailId };
}

describe('commercial link resolution', () => {
  it('limits a cart to its own selection and contact and never counts a lookup', async () => {
    const { t, args, ids, emailId } = await sent();
    const view = { destination: 'checkout', buyer, upsellProductIds: [ids.upsellA], ended: false, downsell: false, finalDownsell: false };
    expect(await resolve(t, args)).toEqual(view);
    expect(await resolve(t, args)).toEqual(view);
    expect(await rows(t, 'orders')).toHaveLength(1);
    for (const change of [{ token: '' }, { token: emailId }, { token: 'nope' }, { subdomain: 'another' }, { flow: 'post', sessionId }]) {
      expect(await resolve(t, { ...args, ...change })).toBeNull();
      expect(await click(t, { ...args, ...change }, 'checkout')).toBe(false);
    }
    expect(await click(t, args, 'offer')).toBe(false);
    expect(await click(t, args, 'checkout', 'invalid')).toBe(false);
    expect(await rows(t, 'emailClicks')).toEqual([]);
    await t.run(ctx => ctx.db.patch(emailId, { expiresAt: Date.now() }));
    expect(await resolve(t, args)).toBeNull();
    expect(await click(t, args, 'checkout')).toBe(false);
  });

  it('counts one event per navigation, lets a new visit renew it and uses the recipient of the send', async () => {
    const { t, args, emailId, storeId } = await sent();
    const id = crypto.randomUUID();
    const now = Date.now();
    expect(await click(t, args, 'checkout', id)).toBe(true);
    expect(await click(t, args, 'checkout', id)).toBe(true);
    const [first] = await rows(t, 'emailClicks');
    expect(first).toMatchObject({ emailId, storeId, emailKey, flow: 'cart', step: 1, navigationId: id, destination: 'checkout' });
    expect(first.clickedAt).toBeGreaterThanOrEqual(now);
    expect(first).not.toHaveProperty('parentOrderId');
    await click(t, args, 'checkout');
    expect(await rows(t, 'emailClicks')).toHaveLength(2);
    await t.run(ctx => ctx.db.patch(emailId, { to: 'someone-else@example.com' }));
    expect(await resolve(t, args)).toBeNull();
  });

  it('checks restored products for the attempt holder without revealing them to other tabs', async () => {
    const { t, args, ids } = await sent();
    const attemptId = crypto.randomUUID();
    const { sessionId } = await startCheckout(t, { subdomain, elements: true, emailOnly: true, returnToken: args.token, attemptId, upsellProductIds: [ids.upsellA] });
    const status = (upsellProductIds, proof = attemptId) => t.query(api.checkout.sessionStatus, { sessionId, cart: { attemptId: proof, upsellProductIds } });
    expect(await status([ids.upsellA])).toBe('open');
    expect(await status([ids.upsellA], crypto.randomUUID())).toBeNull();
    await t.action(api.checkout.updateExtras, { sessionId, attemptId, upsellProductIds: [ids.upsellB] });
    expect(await status([ids.upsellA])).toBe('changed');
    expect(await status([ids.upsellB])).toBe('open');
  });

  it('retires a legacy session before renewing a restored cart and refuses a renewal when payment races it', async () => {
    const { t, args, ids } = await sent();
    const request = { subdomain, elements: true, returnToken: args.token, attemptId: crypto.randomUUID(), upsellProductIds: [ids.upsellA] };
    const { sessionId, orderId, total } = await startCheckout(t, request);
    const legacy = {
      id: sessionId, client_reference_id: orderId, client_secret: 'old_secret', amount_total: total, currency: 'usd',
      status: 'open', payment_status: 'unpaid', name_collection: { individual: { enabled: true, optional: false } },
    };
    const get = () => Response.json(legacy);
    const stripe = vi.fn().mockImplementationOnce(get).mockResolvedValueOnce(Response.json({ ...legacy, status: 'complete', payment_status: 'paid' }))
      .mockImplementationOnce(get).mockResolvedValueOnce(Response.json({ ...legacy, status: 'expired' }));
    vi.stubGlobal('fetch', stripe);
    const renew = () => startCheckout(t, { ...request, emailOnly: true });
    await expect(renew()).rejects.toThrow(/recuperar/);
    await expect(renew()).rejects.toThrow(/return_attempt_ended/);
    expect(stripe.mock.calls[1][0]).toBe('https://api.stripe.com/v1/checkout/sessions/' + sessionId + '/expire');
    expect(stripe.mock.calls[1][1].headers['Idempotency-Key']).toBe(stripe.mock.calls[3][1].headers['Idempotency-Key']);
    expect((await rows(t, 'orders')).filter(order => order.status === 'pending')).toHaveLength(1);
  });

  it('replaces a stale return attempt when an extra disappears or the Stripe deadline passes', async () => {
    const { t, args, storeId, prices, ids } = await sent();
    const request = { subdomain, returnToken: args.token, attemptId: crypto.randomUUID(), upsellProductIds: [ids.upsellA] };
    const opened = await startCheckout(t, { ...request, browser: 'safari', operatingSystem: 'ios' });
    expect((await rows(t, 'orders')).at(-1)).toMatchObject({ browser: 'safari', operatingSystem: 'ios' });
    expect(opened.total).toBe(3600);
    await t.run(ctx => ctx.db.patch(storeId, { prices: prices.filter(item => item.productId !== ids.upsellA) }));
    await expect(startCheckout(t, { ...request, upsellProductIds: [] })).rejects.toThrow(/return_attempt_ended/);
    const next = { ...request, upsellProductIds: [], attemptId: crypto.randomUUID() };
    expect((await startCheckout(t, next)).total).toBe(2700);
    const payment = (await rows(t, 'transactions')).at(-1);
    await t.run(ctx => ctx.db.patch(payment._id, { stripeSessionExpiresAt: Date.now() - 1 }));
    await expect(startCheckout(t, next)).rejects.toThrow(/return_attempt_ended/);
  });

  it('retains an accepted upgrade when the sequence later uses a newer abandoned cart', async () => {
    const { t, admin, args, offerId, emailId } = await sent('offer');
    await admin.mutation(api.offers.update, { id: offerId, downsell: { enabled: true, percent: 20 } });
    await startCheckout(t, { downsell: true, finalDownsell: true, browser: 'facebook', operatingSystem: 'android' });
    expect((await rows(t, 'orders')).at(-1)).toMatchObject({ browser: 'facebook', operatingSystem: 'android' });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId: 'cs_test_2', ...buyer });
    await startCheckout(t);
    const latest = (await rows(t, 'orders')).at(-1);
    await t.run(async ctx => {
      await ctx.db.patch(latest._id, { buyer, buyerEmailKey: emailKey, status: 'expired' });
      await ctx.db.patch(emailId, { orderId: latest._id });
    });
    expect(await resolve(t, args)).toMatchObject({ destination: 'offer', finalDownsell: true });
  });

  it('revalidates availability after sending, including a later final checkout and a retired promotion', async () => {
    const { t, admin, args, offerId, ids, prices, orderId, storeId } = await sent('offer');
    const promotion = enabled => admin.mutation(api.offers.update, { id: offerId, downsell: { enabled, percent: 20 } });
    await promotion(true);
    expect(await resolve(t, args)).toMatchObject({ destination: 'offer', upsellProductIds: [], finalDownsell: false });
    await startCheckout(t, { downsell: true, finalDownsell: true });
    await t.mutation(api.checkout.saveBuyerDraft, { sessionId: 'cs_test_2', ...buyer });
    expect(await resolve(t, args)).toMatchObject({ destination: 'offer', finalDownsell: true });
    await promotion(false);
    expect(await resolve(t, args)).toMatchObject({ destination: 'checkout', upsellProductIds: [ids.upsellA], ended: true, finalDownsell: false });
    await t.run(ctx => ctx.db.patch(storeId, { prices: prices.filter(item => item.productId !== ids.upsellA) }));
    expect(await resolve(t, args)).toMatchObject({ upsellProductIds: [], changed: true });
    await t.run(ctx => ctx.db.patch(orderId, { status: 'paid' }));
    expect(await resolve(t, args)).toBeNull();
    expect(await click(t, args, 'checkout')).toBe(false);
  });

  it('requires the exact paid parent session and stops measuring once the additional purchase is paid', async () => {
    const { t, args, orderId, emailId } = await sent('post');
    for (const change of [{ sessionId: undefined }, { sessionId: 'cs_wrong' }, { sessionId: 'preview' }, { flow: 'cart' }, { subdomain: 'other' }]) {
      expect(await resolve(t, { ...args, ...change })).toBeNull();
      expect(await click(t, { ...args, ...change }, 'post')).toBe(false);
    }
    expect(await resolve(t, args)).toEqual({ destination: 'post' });
    expect(await rows(t, 'emailClicks')).toEqual([]);
    expect(await click(t, args, 'post')).toBe(true);
    expect(await rows(t, 'emailClicks')).toMatchObject([{ emailId, parentOrderId: orderId, step: 3, flow: 'post', emailKey }]);
    await start(t);
    const [, child] = await rows(t, 'orders');
    await t.run(ctx => ctx.db.patch(child._id, { parentOrderId: orderId, status: 'paid' }));
    expect(await resolve(t, args)).toBeNull();
    expect(await click(t, args, 'post')).toBe(false);
    expect(await t.query(api.storefront.getDelivery, { sessionId })).toMatchObject({ status: 'paid', postPurchaseOffer: null });
    expect(await t.query(api.storefront.getDelivery, { sessionId: args.token })).toBeNull();
  });

  it('keeps unsubscribe separate, global, idempotent and valid past the return deadline', async () => {
    const { t, emailId: id, orderId, storeId } = await sent();
    await t.run(ctx => ctx.db.patch(id, { expiresAt: 0 }));
    const post = await t.run(ctx => ctx.db.insert('postPurchaseEmails', {
      orderId, storeId, to: buyer.email, step: 1, delivery: { status: 'sent', attempts: 1, updatedAt: 1 },
    }));
    expect(await t.query(api.post_purchase_emails.unsubscribePage, { id })).toMatchObject({ stopped: false });
    expect((await t.fetch('/api/email/unsubscribe?id=' + id, { method: 'POST' })).status).toBe(200);
    expect(await t.query(api.post_purchase_emails.unsubscribePage, { id: post })).toMatchObject({ stopped: true });
    expect(await t.mutation(api.post_purchase_emails.unsubscribe, { id })).toBe(true);
    expect(await rows(t, 'emailOptOuts')).toMatchObject([{ emailKey }]);
    expect(await rows(t, 'emailClicks')).toEqual([]);
  });
});

describe('commercial email rendering and history', () => {
  it.each(['checkout', 'offer', 'post'])('clears private data and campaign parameters on %s and keeps old URLs unchanged', destination => {
    const link = newEmailReturn(destination);
    const url = new URL(commercialUrl(subdomain, link, sessionId, site));
    expect(url.href).not.toContain(buyer.email);
    expect(url.search).not.toContain(link.returnToken);
    expect(url.search).not.toContain(sessionId);
    const { to, state } = emailRedirect(url);
    expect(to).toEqual({ pathname: url.pathname, search: destination === 'post' ? '?from=email' : '', hash: '' });
    expect(state.emailReturn.token).toBe(link.returnToken);
    expect(state.purchaseSession).toBe(destination === 'post' ? sessionId : undefined);
    expect(emailRedirect(url).state.emailReturn.navigationId).not.toBe(state.emailReturn.navigationId);
    for (const old of [checkoutUrl(subdomain, site), postPurchaseUrl(subdomain, sessionId, site), unsubscribeUrls(subdomain, 'id', site).page]) {
      expect(emailRedirect(new URL(old))).toBeNull();
    }
  });

  const unsubscribe = unsubscribeUrls(subdomain, 'mail', site);
  const base = { to: buyer.email, name: buyer.name, storeName: 'Shop', unsubscribe };
  const cart = { ...base, checkoutUrl: site, items: [{ name: 'Main', role: 'main' }, { name: 'Audio', role: 'upsell' }] };
  const post = { ...base, product: { name: 'Second', description: 'New' }, url: site, kind: 'won', percent: 25, price: { currency: 'USD', total: 1500 } };
  it('renders server-controlled offer and combined help alongside the personal letter', () => {
    const copy = { subject: 'Subject', title: 'Title', intro: 'Hi Ana,\nIntro', focusTitle: 'Goals', focus: ['One & two'], ps: 'PS' };
    const promo = recoveryEmail({ ...cart, copy, step: 5, percent: 20 });
    const combined = postPurchaseEmail({ ...post, copy, step: 2, kind: 'final', includesHelp: true });
    for (const email of [promo, combined]) {
      expect(email.subject).toBe(copy.subject);
      expect(email.html).toContain('One &amp; two');
      expect(email.headers['List-Unsubscribe']).toBe('<' + unsubscribe.post + '>');
      for (const body of [email.html, email.text]) {
        for (const value of [copy.title, 'Intro', 'Goals', copy.ps, unsubscribe.page]) expect(body.toLowerCase()).toContain(value.toLowerCase());
      }
    }
    expect(promo.text).toContain('20%');
    expect(promo.text).not.toContain('Audio');
    const payment = postPurchaseEmail({ ...post, step: POST_HELP_STEP.step, kind: 'spin' });
    expect(payment.text).not.toContain('spin');
    expect(combined.text).toContain('25%');
    expect(combined.text).toContain('Your first purchase is confirmed');
  });

  it('has localized fallback subjects and usable links in every market language', () => {
    for (const language of STORE_LANGUAGE_CODES) {
      const carts = CART_STEPS.map(({ step }) => recoveryEmail({ ...cart, language, step }));
      const posts = [...POST_STEPS, POST_HELP_STEP].map(({ step, unlockFinal }) =>
        postPurchaseEmail({ ...post, language, step, kind: unlockFinal ? 'final' : 'won' }));
      const noDiscount = [...POST_STEPS, POST_HELP_STEP].map(({ step }) =>
        postPurchaseEmail({ ...post, language, step, kind: 'offer', percent: 0 }));
      for (const series of [carts, posts, noDiscount]) {
        expect(new Set(series.map(email => email.subject)).size, language).toBe(series.length);
        for (const email of series) {
          expect(email.subject).toBeTruthy();
          expect(email.text).not.toMatch(/undefined|\{\w+\}/);
        }
      }
    }
  });
});
