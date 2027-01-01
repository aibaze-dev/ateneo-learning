import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { api } from './api';
import { backend, signedIn, mockStripe, mockResend, mockDiscord, stripeEvent, sendWebhook, openStore, openCheckout, WEBHOOK_SECRET, ADMIN } from './helpers';
import { installSteps, mainIsApp } from '../shared/app-install.js';
import { storeProductDeliverables } from '../shared/product-copy.js';
import { postLabels } from '../shared/purchase-copy.js';
import { deliveryEmail } from '../convex/lib/email_templates';
import { PurchaseResult } from '../src/storefront/PostPurchaseContent.jsx';

// «Install the app on your phone»: shown on the purchase page and in the delivery email of a
// purchase whose main product is an app.

const APP_URL = 'https://app.example.com/entrar';
const appLink = (role = 'main') => ({ productName: 'Mi App', title: 'Mi App', url: APP_URL, kind: 'link', app: true, role });
const bookLink = (role = 'main') => ({ productName: 'Ebook', title: 'Online reader', url: 'https://reader.example.com/book', kind: 'link', role });
const en = postLabels({}, 'en');

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('the rule: the main product of the purchase is an app', () => {
  it('holds for a main app only', () => {
    expect(mainIsApp([appLink(), bookLink('bonus')])).toBe(true);
    // An e-book delivered as a link is not an app.
    expect(mainIsApp([bookLink()])).toBe(false);
    // An app bought as an extra or in the post-purchase offer, with no main product.
    expect(mainIsApp([appLink('upsell'), appLink('post_purchase')])).toBe(false);
    expect(mainIsApp([bookLink(), appLink('bonus')])).toBe(false);
    expect(mainIsApp([])).toBe(false);
    expect(mainIsApp()).toBe(false);
  });

  it('gives the steps of the buyer\'s phone, or both when it is not known', () => {
    expect(installSteps(en, 'android')).toEqual([en.installAndroid]);
    expect(installSteps(en, 'ios')).toEqual([en.installIphone]);
    expect(installSteps(en, 'ipados')).toEqual([en.installIphone]);
    expect(installSteps(en, 'windows')).toEqual([en.installAndroid, en.installIphone]);
    expect(installSteps(en)).toEqual([en.installAndroid, en.installIphone]);
  });
});

describe('the purchase page', () => {
  const AGENTS = {
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  };
  const page = (deliveries, { device = 'desktop', ...props } = {}) => {
    vi.stubGlobal('navigator', { userAgent: AGENTS[device] });
    return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/post-purchase'] },
      createElement(PurchaseResult, { status: 'paid', presentation: { language: 'en' }, storeName: 'Guide', deliveries, ...props })));
  };

  it('explains how to install a main app, and says nothing for an e-book', () => {
    const html = page([appLink(), bookLink('bonus')]);
    expect(html).toContain('install-guide');
    expect(html).toContain(en.installTitle);
    expect(html).toContain(en.installText);
    expect(html).toContain(en.installNote);
    expect(html.indexOf('install-guide')).toBeGreaterThan(html.indexOf('thanks-row is-main'));
    expect(html.indexOf('install-guide')).toBeLessThan(html.indexOf('thanks-group is-bonus'));
    for (const deliveries of [[bookLink()], [bookLink(), appLink('bonus')], [appLink('upsell')]]) expect(page(deliveries)).not.toContain('install-guide');
  });

  it('shows the steps of the device: Android, iPhone, or both on a computer', () => {
    const android = page([appLink()], { device: 'android' });
    expect(android).toContain(en.installAndroid);
    expect(android).not.toContain(en.installIphone);
    const iphone = page([appLink()], { device: 'iphone' });
    expect(iphone).toContain(en.installIphone);
    expect(iphone).not.toContain(en.installAndroid);
    const desktop = page([appLink()]);
    expect(desktop).toContain(en.installAndroid);
    expect(desktop).toContain(en.installIphone);
  });

  it('keeps it next to the accesses while the post-purchase offer is the page, and in the store language', () => {
    const html = page([appLink()], { offer: createElement('div'), presentation: { language: 'es' } });
    expect(html).toContain(postLabels({}, 'es').installTitle);
  });

  it('is only for a paid purchase', () => {
    for (const status of ['pending', 'needs_review', 'failed', 'refunded']) expect(page([appLink()], { status })).not.toContain('install-guide');
  });
});

describe('the delivery email', () => {
  const order = {
    status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Ateneo', buyer: { email: 'a@example.com', name: 'Ana' },
    currency: 'USD', total: 2700, charged: null, reviewReason: 'amount', paymentIntentId: '',
  };
  const texts = [en.installTitle, en.installText, en.installAndroid, en.installIphone, en.installNote];

  it('carries the steps of both phones for a main app, in HTML and in plain text', () => {
    const { html, text } = deliveryEmail({ ...order, items: [{ name: 'Mi App', role: 'main', price: 2700 }], deliveries: [appLink()] });
    for (const line of texts) expect(html).toContain(line);
    expect(text).toContain([en.installTitle.toUpperCase(), en.installText, `- ${en.installAndroid}`, `- ${en.installIphone}`, en.installNote].join('\n'));
    expect(text.indexOf(en.installNote)).toBeLessThan(text.indexOf(en.summaryTitle.toUpperCase()));
    expect(deliveryEmail({ ...order, presentation: { language: 'es' }, items: [], deliveries: [appLink()] }).html).toContain(postLabels({}, 'es').installIphone);
  });

  it('says nothing for an e-book, nor for an added order without a main product', () => {
    const book = deliveryEmail({ ...order, items: [{ name: 'Ebook', role: 'main', price: 2700 }], deliveries: [bookLink(), appLink('bonus')] });
    const added = deliveryEmail({ ...order, items: [{ name: 'Mi App', role: 'post_purchase', price: 2700 }], deliveries: [appLink('post_purchase')] });
    for (const { html, text } of [book, added]) {
      for (const line of texts) {
        expect(html).not.toContain(line);
        expect(text).not.toContain(line);
      }
    }
  });
});

describe('the delivery of a product', () => {
  beforeEach(() => {
    vi.stubEnv('ADMIN_EMAILS', ADMIN);
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_only');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET);
  });

  it('says an app is one, and never an e-book with a link', () => {
    expect(storeProductDeliverables({ type: 'app', name: 'Mi App', appUrl: APP_URL }, 'en')).toEqual([{ title: 'Mi App', url: APP_URL, kind: 'link', app: true }]);
    const link = { title: 'Online reader', url: 'https://reader.example.com/book', kind: 'link' };
    expect(storeProductDeliverables({ type: 'ebook', name: 'Ebook', files: [{ language: 'en', deliverables: [link] }] }, 'en')).toEqual([link]);
  });

  it('reaches the buyer\'s page and the admin preview; a deleted app leaves its copied link unmarked', async () => {
    const t = backend();
    const admin = await signedIn(t, ADMIN);
    const { storeId, ids } = await openStore(admin, {
      name: 'App', subdomain: 'miapp',
      main: { key: 'main', name: 'Mi App', price: 2700, description: 'Una web-app externa', type: 'app', appUrl: APP_URL, files: undefined },
      post: { key: 'post', name: 'Curso', price: 4700, enabled: false },
    });
    await openCheckout(admin, storeId, 'miapp');
    mockStripe(); mockResend(); mockDiscord();
    const { sessionId } = await t.action(api.checkout.start, { subdomain: 'miapp', upsellProductIds: [], attemptId: crypto.randomUUID(), via: 'path', elements: true });
    await sendWebhook(t, stripeEvent('checkout.session.completed', {
      id: sessionId, payment_status: 'paid', payment_intent: `pi_${sessionId}`, amount_total: 2700, currency: 'usd',
      customer_details: { email: 'dev+app-install@aibaze.agency', name: 'Ana' },
    }));
    const [transaction] = await t.run(ctx => ctx.db.query('transactions').collect());
    // The copy saved with the order stays as it was.
    expect(transaction.deliveries).toEqual([{ productName: 'Mi App', title: 'Mi App', url: APP_URL }]);
    const delivered = (await t.query(api.storefront.getDelivery, { sessionId })).deliveries;
    expect(delivered).toMatchObject([{ url: APP_URL, kind: 'link', app: true, role: 'main' }]);
    expect(mainIsApp(delivered)).toBe(true);
    expect(mainIsApp((await admin.query(api.storefront.previewDelivery, { subdomain: 'miapp' })).deliveries)).toBe(true);

    await t.run(ctx => ctx.db.delete(ids.main));
    const copied = (await t.query(api.storefront.getDelivery, { sessionId })).deliveries;
    expect(copied).toMatchObject([{ url: APP_URL, role: 'main' }]);
    expect(mainIsApp(copied)).toBe(false);
  });
});
