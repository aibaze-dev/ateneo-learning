import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, openCheckout, content, ADMIN } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { customAdjustPrompt, customLandingPrompt } from '../shared/custom-landing-prompt.js';
import { CHECKOUT_COLOR_ERROR, CHECKOUT_COLOR_PATH, COLOR_LABELS, checkoutColorPrompt, cleanCheckoutColor, cleanPurchaseStyle } from '../shared/checkout-content.js';
import { COLOR_ROLES, DEFAULT_ACCENT, contrast, purchaseColors, purchaseTheme } from '../shared/purchase-theme.js';
import { deliveryEmail } from '../convex/lib/email_templates.ts';

const token = 'test-upload-token';
const HTML = '<div class="hero"><h1>Guía</h1><a href="/checkout">Comprar por {{price}}</a></div>';
const PURPLE = '#7c3aed';
// A checkout's colors as its editor reads them: every category, empty while not set.
const colors = set => ({ ...Object.fromEntries(COLOR_ROLES.map(role => [role, ''])), ...set });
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
    for (const accentColor of ['pink', '#fff', '7c3aed', 'rgb(1,2,3)']) await expect(f.saveCheckout({ ...content, purchaseStyle: { accentColor } }), accentColor).rejects.toThrow('Color principal: usá un color hexadecimal');
    expect(await f.draftColor()).toBe('');
    await f.saveCheckout({ ...content, purchaseStyle: { accentColor: PURPLE } });
    expect(await f.draftColor()).toBe(PURPLE);
    await f.publish();
    expect(await f.accent()).toBe(PURPLE);
    await f.saveCheckout({ ...content, purchaseStyle: { accentColor: '' } });
    await f.publish();
    expect(await f.accent()).toBe(DEFAULT_ACCENT);
  });

  it('saves a color per category, each optional, and reaches buyers only when published', async () => {
    const f = await fixture();
    const shown = async () => (await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).content.style;
    const style = { accentColor: PURPLE, buttonColor: '#0B7A75', bandColor: '', highlightColor: '#16a34a', backgroundColor: '#f3ead7', darkColor: '#102040' };
    await f.saveCheckout({ ...content, purchaseStyle: style });
    // Lower case; a category left empty is not saved and follows the main color.
    const draft = { accentColor: PURPLE, buttonColor: '#0b7a75', highlightColor: '#16a34a', backgroundColor: '#f3ead7', darkColor: '#102040' };
    const saved = colors(draft);
    expect((await f.checkout()).draft.purchaseStyle).toEqual(draft);
    expect(await shown()).toEqual(purchaseColors());
    await f.publish();
    expect(await shown()).toEqual(saved);
    // Every page and email around the purchase is dressed with the same colors.
    expect((await f.t.query(api.contact_requests.page, { subdomain: 'guide' })).presentation.colors).toEqual(saved);

    // The color the seller's agent sends is the main one: the categories stay.
    expect((await f.sendColor({ color: '#2040A0' })).status).toBe(200);
    expect((await f.checkout()).draft.purchaseStyle).toEqual({ ...draft, accentColor: '#2040a0' });
    expect((await shown()).accentColor).toBe(PURPLE);
  });

  it('refuses a category that is not a hex, and a page background too dark for its text', async () => {
    const f = await fixture();
    for (const [role, label] of Object.entries(COLOR_LABELS)) {
      await expect(f.saveCheckout({ ...content, purchaseStyle: { accentColor: PURPLE, [role]: 'teal' } }), role).rejects.toThrow(`${label}: usá un color hexadecimal`);
    }
    for (const backgroundColor of ['#111827', '#f56b20', '#808080']) {
      await expect(f.saveCheckout({ ...content, purchaseStyle: { backgroundColor } }), backgroundColor).rejects.toThrow('Fondos: elegí un tono claro');
    }
    expect((await f.checkout()).draft.purchaseStyle).toEqual(colors());
    // Saved, only the main color and the categories that were set take room.
    expect(cleanPurchaseStyle({ backgroundColor: '#F3EAD7' })).toEqual({ style: { accentColor: '', backgroundColor: '#f3ead7' } });
    expect(cleanPurchaseStyle()).toEqual({ style: { accentColor: '' } });
  });

  it('paints the buttons of an email like the ones of the pages, with text that reads on them', () => {
    const mixes = [
      { accentColor: '#fde047' }, { accentColor: '#0e8f46', bandColor: '#fde047' },
      { accentColor: '#1d4ed8', bandColor: '#fde68a', highlightColor: '#111827' },
      { accentColor: '#0e8f46', buttonColor: '#d9480f', bandColor: '#5b21b6', highlightColor: '#0369a1' },
      { accentColor: '#2040a0', buttonColor: '#ffe45c', bandColor: '#111827' },
    ];
    for (const mix of mixes) {
      const { html } = deliveryEmail({
        status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Tienda', buyer: { email: 'a@example.com', name: '' },
        currency: 'USD', total: 2000, charged: null, reviewReason: 'amount', paymentIntentId: '', presentation: { language: 'es', accentColor: mix.accentColor, colors: mix },
        items: [{ name: 'Ebook', role: 'main', price: 2000 }, { name: 'Bono', role: 'bonus', price: 0 }],
        deliveries: [{ productName: 'Ebook', title: 'PDF', url: 'https://files.example.com/book.pdf', kind: 'file', role: 'main' }, { productName: 'Bono', title: 'Sitio', url: 'https://example.com/bono', kind: 'link', role: 'bonus' }],
      });
      const theme = purchaseTheme(mix);
      const solid = [...html.matchAll(/bgcolor="(#[0-9a-f]{6})" style="border-radius:12px;background-image:linear-gradient\(135deg,(#[0-9a-f]{6}),(#[0-9a-f]{6})\);[^>]*><a [^>]*?[;"]color:(#[0-9a-f]{6})/g)];
      expect(solid.length).toBeGreaterThan(0);
      for (const [, fallback, start, end, text] of solid) {
        // The same button as `.purchase-open` on the thanks page, never the band's tones under
        // a text measured against another color.
        expect([fallback, start, end, text]).toEqual([theme['--purchase-cta-start'], theme['--purchase-cta-start'], theme['--purchase-cta-end'], theme['--purchase-cta-text']]);
        expect(contrast(text, fallback)).toBeGreaterThanOrEqual(3);
        expect(contrast(text, end)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('shows the admin the delivery email with the colors being edited, without saving or sending', async () => {
    const f = await fixture();
    const style = { accentColor: '#2040a0', bandColor: '#0b7a75', backgroundColor: '#f3ead7' };
    const args = { offerId: f.offerId, storeId: f.storeId, style, sample: { storeName: 'Tienda', productName: 'Guía práctica', price: 2700 } };
    const html = await f.admin.query(api.offer_checkout.previewEmail, args);
    const theme = purchaseTheme(style);
    // The header in the band color, the canvas in the chosen background, the links in the accent.
    for (const tone of ['#0b7a75', '#f3ead7', theme['--purchase-action'], theme['--purchase-ink']]) expect(html).toContain(tone);
    expect(html).toContain('Guía práctica');
    // No tone of the default orange is left in an email of another color.
    expect(html).not.toMatch(/fffaf5|fff5eb|30251f|71635a|f0e3d7|27170e|743407|f56b20/i);
    await expect(f.t.query(api.offer_checkout.previewEmail, args)).rejects.toThrow();
    expect((await f.checkout()).draft.purchaseStyle.accentColor).toBe('');
  });

  it('keeps the band color of a published checkout painting only the band, as it did', async () => {
    const f = await fixture();
    await f.saveCheckout({ ...content, checkout: { ...content.checkout, urgencyColor: '#AA5500' } });
    await f.publish();
    const shown = (await f.t.query(api.storefront.getCheckout, { subdomain: 'guide' })).content;
    expect(shown.checkout.urgencyColor).toBe('#aa5500');
    // The headers of the pages after it are not a category the seller set: they follow the main color.
    expect(shown.style.bandColor).toBe('');
    expect(purchaseTheme(shown.style)).toEqual(purchaseTheme());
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
