import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { api } from './api';
import { backend, signedIn, openStore, content } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { CUSTOM_COLOR_PATH, CUSTOM_UPLOAD_PATH, cleanCustomColor, customAdjustPrompt, customLandingPrompt, customPending } from '../shared/custom-landing.js';
import { customLandingColor, purchaseAccent } from '../shared/purchase-content.js';
import { CLASSIC_ACCENT } from '../shared/classic-design.js';
import { CustomLandingEditor } from '../src/panel/CustomLandingPage.jsx';
import { LandingsView } from '../src/panel/LandingsPage.jsx';
import { StoreDashboardView } from '../src/panel/StoreDashboardPage.jsx';
import { automaticAccent } from '../src/panel/StoreCheckoutPage.jsx';

const ADMIN = 'owner@example.com';
const token = 'test-upload-token';
const HTML = '<div class="hero"><h1>Guía</h1><a href="/checkout">Comprar por {{price}}</a></div>';
const PURPLE = '#7c3aed';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('UPLOAD_TOKEN', token); });
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId, prices } = await openStore(admin, { translated: true, name: 'Tienda', language: 'es', languages: ['es', 'pt'], subdomain: 'guide', main: { key: 'main', name: 'Guía', price: 1700 } });
  const headers = { authorization: `Bearer ${token}` };
  return {
    t, admin, offerId, storeId, prices,
    upload: (html = HTML) => t.fetch(CUSTOM_UPLOAD_PATH + storeId, { method: 'POST', headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' }, body: html }),
    // The agent's second command: the color, apart from the file.
    sendColor: (body, { store = storeId, authorization = headers.authorization } = {}) => t.fetch(CUSTOM_COLOR_PATH + store, {
      method: 'POST', headers: { authorization, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    editor: () => admin.query(api.custom_landings.get, { storeId }),
    publish: () => admin.mutation(api.custom_landings.publish, { storeId }),
    // What the buyer's checkout is painted with, and what the checkout's editor previews.
    accent: async (subdomain = 'guide') => (await t.query(api.storefront.getCheckout, { subdomain }))?.content.style.accentColor,
    saveCheckout: accentColor => admin.mutation(api.landings.savePurchaseDraft, { storeId, content: { ...content, purchaseStyle: { accentColor } } }),
    publishCheckout: () => admin.mutation(api.stores.publishCheckoutTexts, { id: storeId }),
    publishQuiz: async color => {
      const quiz = createQuizTemplate('Guía');
      await admin.mutation(api.quizzes.save, { storeId, quiz: { ...quiz, identity: { ...quiz.identity, color } } });
      await admin.mutation(api.quizzes.publish, { storeId });
    },
  };
}

describe('the color a custom landing gives the checkout', () => {
  it('orders it after the checkout’s own color and before the quiz’s', () => {
    const colors = { customColor: PURPLE, quizColor: '#222222', landingAccent: '#333333' };
    expect(purchaseAccent({ own: '#111111', ...colors })).toEqual({ accentColor: '#111111', source: 'own' });
    expect(purchaseAccent(colors)).toEqual({ accentColor: PURPLE, source: 'custom' });
    expect(purchaseAccent({ ...colors, customColor: 'violeta' })).toEqual({ accentColor: '#222222', source: 'quiz' });
    expect(purchaseAccent({ ...colors, customColor: null, quizColor: null })).toEqual({ accentColor: '#333333', source: 'landing' });
  });

  it('counts only while that landing is what the store shows', () => {
    const draft = { customDraftId: 'h1', customDraftColor: PURPLE };
    const live = { ...draft, customPublicationId: 'h1', customPublicationColor: '#0055aa' };
    expect(customLandingColor(null)).toBeNull();
    // Buyers: the published color, never the draft's.
    expect(customLandingColor(draft)).toBeNull();
    expect(customLandingColor(live)).toBe('#0055aa');
    expect(customLandingColor({ ...live, customPublicationColor: undefined })).toBeNull();
    // The checkout's draft: the draft's color, unless a classic landing holds the address.
    expect(customLandingColor(live, { draft: true })).toBe(PURPLE);
    expect(customLandingColor(draft, { draft: true })).toBe(PURPLE);
    expect(customLandingColor(draft, { draft: true, classicLive: true })).toBeNull();
    expect(customLandingColor(live, { draft: true, classicLive: true })).toBe(PURPLE);
  });

  it('accepts a six-digit hex or nothing', () => {
    expect(cleanCustomColor(' #7C3AED ')).toBe(PURPLE);
    expect(cleanCustomColor('')).toBe('');
    for (const value of ['#RRGGBB', '#fff', 'purple', '7c3aed', 'rgb(1,2,3)', null, undefined, 7]) expect(cleanCustomColor(value)).toBeNull();
  });

  it('is something to publish when it differs from the published one', () => {
    expect(customPending(null)).toBe(false);
    expect(customPending({ customDraftId: 'h1', customDraftColor: PURPLE })).toBe(false);
    expect(customPending({ customDraftId: 'h1', customPublicationId: 'h1' })).toBe(false);
    expect(customPending({ customDraftId: 'h2', customPublicationId: 'h1' })).toBe(true);
    expect(customPending({ customDraftId: 'h1', customPublicationId: 'h1', customDraftColor: PURPLE })).toBe(true);
    expect(customPending({ customDraftId: 'h1', customPublicationId: 'h1', customDraftColor: PURPLE, customPublicationColor: PURPLE })).toBe(false);
  });

  it('is asked for in both prompts, as a command of its own', () => {
    const upload = { url: 'https://example.convex.site/api/landings/assets', token: 'token-for-test' };
    const command = `curl -sS -X POST "https://example.convex.site${CUSTOM_COLOR_PATH}store123" -H "Authorization: Bearer token-for-test" -H "Content-Type: application/json" --data '{"color":"#RRGGBB"}'`;
    const first = customLandingPrompt({ productName: 'Guía', upload, storeId: 'store123' });
    expect(first).toContain('COLOR DEL CHECKOUT (otro comando, después de subir la landing)');
    expect(first).toContain(command);
    expect(first).toContain('sin tocar el HTML');
    // After the landing's own upload, and reported back.
    expect(first.indexOf('CÓMO SUBIR LA LANDING')).toBeLessThan(first.indexOf('COLOR DEL CHECKOUT'));
    expect(first).toContain('qué color mandaste para el checkout');
    const adjust = customAdjustPrompt({ productName: 'Guía', upload, storeId: 'store123' });
    expect(adjust).toContain('COLOR DEL CHECKOUT (solo si te lo pido o si un cambio toca el color principal de la landing)');
    expect(adjust).toContain(command);
    // The changes the seller writes stay last.
    expect(adjust.trimEnd().endsWith('CAMBIOS QUE TE PIDO\n-')).toBe(true);
  });

  it('is saved with the draft by its own command and reaches buyers when the landing is published', async () => {
    const f = await fixture();
    await f.upload();
    const response = await f.sendColor({ color: '#7C3AED' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: 'draft', color: PURPLE, live: false, pending: false });
    expect(await f.editor()).toMatchObject({ html: HTML, color: PURPLE, live: false, pending: false });
    await f.publish();
    expect(await f.accent()).toBe(PURPLE);
    expect((await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).content.style.buttonColor).toBe('');
    // A new color waits for the next publication; the HTML is not touched.
    expect(await (await f.sendColor({ color: '#0055aa' })).json()).toMatchObject({ ok: true, color: '#0055aa', live: true, pending: true });
    expect(await f.editor()).toMatchObject({ html: HTML, color: '#0055aa', live: true, pending: true });
    expect(await f.accent()).toBe(PURPLE);
    await f.publish();
    expect(await f.accent()).toBe('#0055aa');
    expect((await f.editor()).pending).toBe(false);
    // Taking it away leaves the checkout on its automatic color again: the default orange here.
    expect(await (await f.sendColor({ color: '' })).json()).toMatchObject({ ok: true, color: '', pending: true });
    await f.publish();
    expect(await f.accent()).toBe(CLASSIC_ACCENT);
  });

  it('leaves a store without it as it was, and gives way to the checkout’s own color', async () => {
    const f = await fixture();
    await f.publishQuiz('#e83e8c');
    await f.upload();
    await f.publish();
    // No color sent: the quiz's, as before.
    expect(await f.accent()).toBe('#e83e8c');
    await f.sendColor({ color: PURPLE });
    await f.publish();
    expect(await f.accent()).toBe(PURPLE);
    // The color chosen in Checkout wins; back to automatic, the landing's returns.
    await f.saveCheckout('#0055aa');
    await f.publishCheckout();
    expect(await f.accent()).toBe('#0055aa');
    expect((await f.editor()).checkoutColor).toBe('#0055aa');
    await f.saveCheckout('');
    await f.publishCheckout();
    expect(await f.accent()).toBe(PURPLE);
    expect((await f.editor()).checkoutColor).toBe('');
    // Unpublished, the landing no longer paints the checkout; published again, it does.
    await f.admin.mutation(api.landings.unpublish, { storeId: f.storeId, type: 'custom' });
    expect(await f.accent()).toBe('#e83e8c');
    await f.publish();
    expect(await f.accent()).toBe(PURPLE);
  });

  it('paints the thank-you page, and every other market of the offer until its own landing sends a color', async () => {
    const f = await fixture();
    const pt = await f.admin.mutation(api.stores.create, { offerId: f.offerId, language: 'pt', status: 'active', subdomain: 'guide-pt', prices: f.prices });
    const custom = storeId => f.admin.query(api.custom_landings.get, { storeId });
    await f.publishQuiz('#e83e8c');
    await f.upload();
    await f.sendColor({ color: PURPLE });
    // Not published yet: buyers still see the quiz's, and the other market's editor says nothing of it.
    expect(await f.accent('guide-pt')).toBe('#e83e8c');
    expect((await custom(pt)).originalColor).toBe('');
    await f.publish();
    expect((await f.admin.query(api.storefront.previewDelivery, { subdomain: 'guide' })).presentation.accentColor).toBe(PURPLE);
    // A market opened in another language is painted like the original one, with or without a landing of its own.
    expect(await f.accent('guide-pt')).toBe(PURPLE);
    expect((await f.admin.query(api.storefront.previewDelivery, { subdomain: 'guide-pt' })).presentation.accentColor).toBe(PURPLE);
    expect(await custom(pt)).toMatchObject({ color: '', originalColor: PURPLE });
    expect((await f.editor()).originalColor).toBe('');
    await f.admin.mutation(api.custom_landings.save, { storeId: pt, html: HTML });
    await f.admin.mutation(api.custom_landings.publish, { storeId: pt });
    expect(await f.accent('guide-pt')).toBe(PURPLE);
    // Its own landing's color wins there, and stays out of the original market.
    await f.admin.mutation(api.custom_landings.setColor, { storeId: pt, color: '#0055aa' });
    expect(await custom(pt)).toMatchObject({ color: '#0055aa', originalColor: '' });
    await f.admin.mutation(api.custom_landings.publish, { storeId: pt });
    expect(await f.accent('guide-pt')).toBe('#0055aa');
    expect(await f.accent()).toBe(PURPLE);
    // The checkout's own color is the offer's: it paints every market.
    await f.saveCheckout('#112233');
    await f.publishCheckout();
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual(['#112233', '#112233']);
    await f.saveCheckout('');
    await f.publishCheckout();
    // Without the original's landing, a market is left with its own color or the automatic one.
    await f.admin.mutation(api.landings.unpublish, { storeId: f.storeId, type: 'custom' });
    expect(await f.accent('guide-pt')).toBe('#0055aa');
    await f.admin.mutation(api.landings.unpublish, { storeId: pt, type: 'custom' });
    expect(await f.accent('guide-pt')).toBe('#e83e8c');
  });

  it('refuses what is not a color, a wrong token, another store and a store without a landing', async () => {
    const f = await fixture();
    // The landing goes first: the color is saved next to its draft.
    const early = await f.sendColor({ color: PURPLE });
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe('no_draft');
    await f.upload();
    for (const body of [{ color: '#RRGGBB' }, { color: 'purple' }, { color: 7 }, {}, 'not json', '']) {
      const response = await f.sendColor(body);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ error: 'invalid_color' });
    }
    for (const authorization of ['', 'Bearer wrong-token', token]) expect((await f.sendColor({ color: PURPLE }, { authorization })).status).toBe(401);
    for (const store of ['not-a-store', '', `${f.storeId}/extra`]) expect((await f.sendColor({ color: PURPLE }, { store })).status).toBe(404);
    expect((await f.editor()).color).toBe('');
  });

  it('is set from the panel by admins only', async () => {
    const f = await fixture();
    await expect(f.admin.mutation(api.custom_landings.setColor, { storeId: f.storeId, color: PURPLE })).rejects.toThrow('Guardá el HTML');
    await f.upload();
    await expect(f.t.mutation(api.custom_landings.setColor, { storeId: f.storeId, color: PURPLE })).rejects.toThrow();
    await expect((await signedIn(f.t, 'someone@example.com')).mutation(api.custom_landings.setColor, { storeId: f.storeId, color: PURPLE })).rejects.toThrow();
    await expect(f.admin.mutation(api.custom_landings.setColor, { storeId: f.storeId, color: 'purple' })).rejects.toThrow('hex');
    expect(await f.admin.mutation(api.custom_landings.setColor, { storeId: f.storeId, color: PURPLE })).toEqual({ color: PURPLE, live: false, pending: false });
    expect((await f.editor()).color).toBe(PURPLE);
  });
});

describe('the custom landing’s color in the panel', () => {
  const inRouter = element => renderToStaticMarkup(createElement(MemoryRouter, null, element));
  const row = { _id: 'c', template: 'custom', draft: {}, customDraftId: 'h1' };
  const data = { landing: row, html: HTML, color: '', checkoutColor: '', live: false, pending: false, language: 'es', subdomain: 'guide', store: { id: 's', language: 'es', currency: 'USD' }, productName: 'Guía', bonuses: [], price: 1700, compareAtPrice: 4700 };
  const editor = extra => inRouter(createElement(CustomLandingEditor, { data: { ...data, ...extra }, base: '/panel/tiendas/s', onSave: async () => {}, onColor: async () => {}, onPublish: async () => {} }));

  it('tells a market without a color of its own that it takes the original market’s', () => {
    expect(editor({ originalColor: PURPLE })).toContain(`Sin color propio: el checkout usa el del mercado original (${PURPLE}).`);
    expect(editor({ color: '#0055aa', originalColor: '' })).not.toContain('mercado original');
  });

  it('shows the color the landing sent, or that it sent none', () => {
    const none = editor();
    expect(none).toContain('Color del checkout');
    expect(none).toContain('Sin color: el checkout usa el automático');
    expect(none).not.toContain('Quitar color');
    const sent = editor({ color: PURPLE });
    expect(sent).toContain(PURPLE);
    expect(sent).toContain('Así quedan los botones');
    expect(sent).toContain('Quitar color');
    expect(sent).not.toContain('color propio');
    // Nothing to attach a color to before the landing is saved.
    expect(editor({ landing: null, html: '' })).toContain('Guardá primero el HTML de la landing');
  });

  it('warns that the checkout’s own color wins', () => {
    const page = editor({ color: PURPLE, checkoutColor: '#0055aa' });
    expect(page).toContain('El checkout tiene un color propio (#0055aa)');
    expect(page).toContain('/panel/tiendas/s/checkout#checkoutColor');
  });

  it('counts a new color as changes to publish in the list of landings', () => {
    const listing = rows => inRouter(createElement(LandingsView, { storeId: 's', rows, quiz: null, address: 'guide', onPublish: async () => {}, onUnpublish: async () => {} }));
    const live = { ...row, customPublicationId: 'h1', publishedAt: 1, customDraftColor: PURPLE, customPublicationColor: PURPLE };
    expect(listing([live])).not.toContain('con cambios');
    expect(listing([{ ...live, customDraftColor: '#0055aa' }])).toContain('Publicada · con cambios');
    // The store's home says the same.
    const store = { _id: 's', name: 'Tienda', status: 'active', subdomain: 'guide', currency: 'USD', offer: { mainProductId: 'p', price: 1700, bonuses: [], upsells: [] }, postPurchase: { enabled: false, price: 0 }, tracking: { metaPixelIds: [] } };
    const home = custom => inRouter(createElement(StoreDashboardView, { store, summary: null, landing: null, custom, quiz: null, orders: [], products: [] }));
    expect(home(live)).not.toContain('cambios guardados sin publicar');
    expect(home({ ...live, customDraftColor: '#0055aa' })).toContain('cambios guardados sin publicar');
  });

  it('previews the checkout with it, as the server paints the draft', () => {
    const quiz = { template: 'quiz', quizDraft: { identity: { color: '#e83e8c' } } };
    const classic = { template: 'classic', published: { style: { accentColor: '#c15f3c' } } };
    const custom = { ...row, customDraftColor: PURPLE };
    expect(purchaseAccent(automaticAccent([quiz, custom]))).toEqual({ accentColor: PURPLE, source: 'custom' });
    expect(purchaseAccent(automaticAccent([quiz, row]))).toEqual({ accentColor: '#e83e8c', source: 'quiz' });
    // A custom draft behind a published classic landing does not paint the checkout yet.
    expect(purchaseAccent(automaticAccent([classic, custom]))).toEqual({ accentColor: '#c15f3c', source: 'landing' });
    expect(purchaseAccent(automaticAccent([classic, { ...custom, customPublicationId: 'h1', customPublicationColor: PURPLE, customDraftColor: '#ff0000' }]))).toEqual({ accentColor: PURPLE, source: 'custom' });
  });
});
