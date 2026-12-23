import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, content, ADMIN } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { customAdjustPrompt, customLandingPrompt } from '../shared/custom-landing.js';
import { CHECKOUT_COLOR_ERROR, CHECKOUT_COLOR_PATH, checkoutColorPrompt, cleanCheckoutColor } from '../shared/checkout-content.js';
import { DEFAULT_ACCENT } from '../shared/purchase-theme.js';

const token = 'test-upload-token';
const HTML = '<div class="hero"><h1>Guía</h1><a href="/checkout">Comprar por {{price}}</a></div>';
const PURPLE = '#7c3aed';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('UPLOAD_TOKEN', token); });
afterEach(() => vi.unstubAllEnvs());

// An offer selling in Spanish through its checkout alone, at «guide».
async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId, prices } = await openStore(admin, { translated: true, name: 'Tienda', language: 'es', languages: ['es', 'pt'], subdomain: 'guide', main: { key: 'main', name: 'Guía', price: 1700 } });
  await openCheckout(admin, storeId);
  const headers = { authorization: `Bearer ${token}` };
  const checkout = () => admin.query(api.offer_checkout.get, { offerId });
  return {
    t, admin, offerId, storeId, prices, checkout,
    // The agent's command: the color, for the offer the address names.
    sendColor: (body, { offer = offerId, authorization = headers.authorization } = {}) => t.fetch(CHECKOUT_COLOR_PATH + offer, {
      method: 'POST', headers: { authorization, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    draftColor: async () => (await checkout()).draft.purchaseStyle.accentColor,
    saveCheckout: value => admin.mutation(api.offer_checkout.saveDraft, { offerId, content: value }),
    publish: () => admin.mutation(api.offer_checkout.publish, { offerId }),
    // What the buyer's checkout is painted with.
    accent: async (subdomain = 'guide') => (await t.query(api.storefront.getCheckout, { subdomain }))?.content.style.accentColor,
    // A second market of the offer, in Portuguese, with its checkout open too.
    openPortuguese: async () => {
      const pt = await admin.mutation(api.stores.create, { offerId, language: 'pt', status: 'active', subdomain: 'guide-pt', prices });
      await openCheckout(admin, pt);
      return pt;
    },
    publishQuiz: async color => {
      const quiz = createQuizTemplate('Guía');
      await admin.mutation(api.quizzes.save, { storeId, quiz: { ...quiz, identity: { ...quiz.identity, color } } });
      await admin.mutation(api.quizzes.publish, { storeId });
    },
    publishCustom: async (store = storeId) => {
      await admin.mutation(api.custom_landings.save, { storeId: store, html: HTML });
      await admin.mutation(api.custom_landings.publish, { storeId: store });
    },
  };
}

describe('the color sent to an offer’s checkout', () => {
  it('is saved in the draft, in lower case, and taken away with an empty one', async () => {
    const f = await fixture();
    await f.saveCheckout({ ...content, checkout: { showExit: false } });
    const response = await f.sendColor({ color: '#7C3AED' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: 'draft', color: PURPLE, live: false });
    expect(await f.draftColor()).toBe(PURPLE);
    // Only the color changes: the rest of the draft stays as its editor saved it, and nothing is published.
    expect(await f.checkout()).toMatchObject({ draft: { guarantee: { mode: 'lifetime' }, checkout: { showExit: false } }, published: null });
    expect(await (await f.sendColor({ color: ' #0055aa ' })).json()).toMatchObject({ ok: true, color: '#0055aa' });
    expect(await f.draftColor()).toBe('#0055aa');
    const cleared = await f.sendColor({ color: '' });
    expect(cleared.status).toBe(200);
    // Nothing is published yet, so the default color is what buyers already see.
    expect(await cleared.json()).toEqual({ ok: true, status: 'draft', color: '', live: true });
    expect(await f.draftColor()).toBe('');
    expect((await f.checkout()).draft.checkout).toEqual({ showExit: false });
  });

  it('needs the upload token', async () => {
    const f = await fixture();
    for (const authorization of ['', 'Bearer wrong-token', token]) {
      const response = await f.sendColor({ color: PURPLE }, { authorization });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: 'unauthorized' });
    }
    // Without a token configured, nothing is accepted.
    vi.stubEnv('UPLOAD_TOKEN', '');
    expect((await f.sendColor({ color: PURPLE })).status).toBe(401);
    expect(await f.draftColor()).toBe('');
  });

  it('answers 404 for an address that names no offer', async () => {
    const f = await fixture();
    for (const offer of ['not-an-offer', '', `${f.offerId}/extra`, f.storeId]) {
      const response = await f.sendColor({ color: PURPLE }, { offer });
      expect(response.status, offer).toBe(404);
      expect(await response.json()).toEqual({ error: 'offer_not_found' });
    }
    expect(await f.draftColor()).toBe('');
  });

  it('refuses what is not a six-digit hex', async () => {
    const f = await fixture();
    await f.sendColor({ color: PURPLE });
    for (const body of [{ color: '#RRGGBB' }, { color: '#fff' }, { color: '#7c3aedff' }, { color: '7c3aed' }, { color: 'purple' }, { color: 'rgb(1,2,3)' }, { color: 7 }, { color: null }, {}, 'not json', '']) {
      const response = await f.sendColor(body);
      expect(response.status, JSON.stringify(body)).toBe(422);
      expect(await response.json()).toEqual({ error: 'invalid_color', errors: [CHECKOUT_COLOR_ERROR] });
    }
    // The color the draft had stays.
    expect(await f.draftColor()).toBe(PURPLE);
  });

  it('reaches buyers only when the checkout is published, the same in every market of the offer', async () => {
    const f = await fixture();
    await f.openPortuguese();
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual([DEFAULT_ACCENT, DEFAULT_ACCENT]);
    await f.sendColor({ color: PURPLE });
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual([DEFAULT_ACCENT, DEFAULT_ACCENT]);
    await f.publish();
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual([PURPLE, PURPLE]);
    // The thank-you page is painted like the checkout.
    for (const subdomain of ['guide', 'guide-pt']) expect((await f.admin.query(api.storefront.previewDelivery, { subdomain })).presentation.accentColor).toBe(PURPLE);
    // The answer says whether buyers already see the color sent.
    expect(await (await f.sendColor({ color: PURPLE })).json()).toMatchObject({ color: PURPLE, live: true });
    expect(await (await f.sendColor({ color: '#0055aa' })).json()).toMatchObject({ color: '#0055aa', live: false });
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual([PURPLE, PURPLE]);
    await f.publish();
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual(['#0055aa', '#0055aa']);
    // Taken away and published, every market is back on the default color.
    expect(await (await f.sendColor({ color: '' })).json()).toMatchObject({ color: '', live: false });
    await f.publish();
    expect([await f.accent(), await f.accent('guide-pt')]).toEqual([DEFAULT_ACCENT, DEFAULT_ACCENT]);
  });

  it('is the only thing that paints the checkout: not the quiz, not a custom landing', async () => {
    const f = await fixture();
    await f.publishQuiz('#e83e8c');
    expect(await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).toMatchObject({ home: 'quiz', content: { style: { accentColor: DEFAULT_ACCENT } } });
    await f.publishCustom();
    expect(await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).toMatchObject({ home: 'custom', content: { style: { accentColor: DEFAULT_ACCENT } } });
    expect((await f.admin.query(api.storefront.previewDelivery, { subdomain: 'guide' })).presentation.accentColor).toBe(DEFAULT_ACCENT);
    // With a color of its own, whatever leads to it leaves it alone.
    await f.sendColor({ color: PURPLE });
    await f.publish();
    expect(await f.accent()).toBe(PURPLE);
    await f.admin.mutation(api.landings.unpublish, { storeId: f.storeId, kind: 'custom' });
    expect(await f.accent()).toBe(PURPLE);
    await f.admin.mutation(api.landings.unpublish, { storeId: f.storeId, kind: 'quiz' });
    expect(await f.accent()).toBe(PURPLE);
  });

  it('is set from the editor too, where only a hex is saved', async () => {
    const f = await fixture();
    for (const accentColor of ['pink', '#fff', '7c3aed', 'rgb(1,2,3)']) await expect(f.saveCheckout({ ...content, purchaseStyle: { accentColor } }), accentColor).rejects.toThrow('Color del checkout');
    expect(await f.draftColor()).toBe('');
    await f.saveCheckout({ ...content, purchaseStyle: { accentColor: PURPLE } });
    expect(await f.draftColor()).toBe(PURPLE);
    await f.publish();
    expect(await f.accent()).toBe(PURPLE);
    await f.saveCheckout({ ...content, purchaseStyle: { accentColor: '' } });
    await f.publish();
    expect(await f.accent()).toBe(DEFAULT_ACCENT);
  });
});

describe('the checkout color helpers', () => {
  it('accept a six-digit hex or nothing', () => {
    expect(cleanCheckoutColor(' #7C3AED ')).toBe(PURPLE);
    expect(cleanCheckoutColor('')).toBe('');
    expect(cleanCheckoutColor('  ')).toBe('');
    for (const value of ['#RRGGBB', '#fff', 'purple', '7c3aed', 'rgb(1,2,3)', null, undefined, 7]) expect(cleanCheckoutColor(value)).toBeNull();
  });

  it('prepare a prompt of its own, with the command for that offer', () => {
    const upload = { url: 'https://example.convex.site/api/landings/assets', token: 'token-for-test' };
    const prompt = checkoutColorPrompt({ upload, offerId: 'offer123', offerName: 'Guía' });
    expect(prompt).toContain(`curl -sS -X POST "https://example.convex.site${CHECKOUT_COLOR_PATH}offer123" -H "Authorization: Bearer token-for-test" -H "Content-Type: application/json" --data '{"color":"#RRGGBB"}'`);
    expect(prompt).toContain('«Guía»');
    // It is saved as a draft: publishing stays with the seller.
    expect(prompt).toContain('no se publica solo');
    expect(checkoutColorPrompt({ upload, offerId: 'offer123' })).not.toContain('«');
    // Without upload access, or without an offer, there is no command to give.
    for (const missing of [{ offerId: 'offer123' }, { upload: { ...upload, token: '' }, offerId: 'offer123' }, { upload: { ...upload, url: '' }, offerId: 'offer123' }, { upload }]) {
      expect(() => checkoutColorPrompt(missing)).toThrow('Faltan los datos de subida');
    }
    // The prompts of the custom landing send no color.
    for (const landing of [customLandingPrompt({ productName: 'Guía', upload, storeId: 'store123' }), customAdjustPrompt({ productName: 'Guía', upload, storeId: 'store123' })]) {
      expect(landing).not.toContain(CHECKOUT_COLOR_PATH);
      expect(landing).not.toContain('COLOR DEL CHECKOUT');
    }
  });
});
