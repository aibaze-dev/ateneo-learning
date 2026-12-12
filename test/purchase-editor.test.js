import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, content } from './helpers';
import { createQuizTemplate } from '../shared/quiz.js';
import { normalizeContent } from '../src/templates/content.js';
import { purchaseFields } from '../convex/schema';
import { PURCHASE_KEYS, purchaseAccent, purchasePending, withPurchase } from '../shared/purchase-content.js';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId } = await openStore(admin, { name: 'Tienda', main: { key: 'main', name: 'Guía', price: 2700 } });
  const f = { t, admin, offerId, storeId };
  return { ...f,
    // The checkout texts are the offer's.
    offer: () => admin.query(api.offers.get, { id: offerId }),
    live: () => t.query(api.storefront.getCheckout, { subdomain: 'guide' }),
    saveLanding: (draft = content, extra = {}) => admin.mutation(api.landings.saveDraft, { storeId, subdomain: 'guide', template: 'classic', draft, ...extra }),
    publishLanding: () => admin.mutation(api.landings.publish, { storeId }),
    saveCheckout: (value, extra = {}) => admin.mutation(api.landings.savePurchaseDraft, { storeId, content: value, ...extra }),
    publishCheckout: () => admin.mutation(api.stores.publishCheckoutTexts, { id: storeId }),
    publishQuiz: async (color = '#e83e8c') => {
      const quiz = createQuizTemplate('Guía');
      await admin.mutation(api.quizzes.save, { storeId, subdomain: 'guide', quiz: { ...quiz, identity: { ...quiz.identity, color } } });
      await admin.mutation(api.quizzes.publish, { storeId });
    },
  };
}
const withPay = (pay, extra = {}) => ({ ...content, ...extra, checkout: { pay } });

describe('the checkout has its own editor, apart from the landing', () => {
  it('names the same parts as the schema', () => {
    expect([...PURCHASE_KEYS].sort()).toEqual(Object.keys(purchaseFields).sort());
  });

  it('is saved by admins only and reads nothing of the landing from what it is sent', async () => {
    const f = await fixture();
    await f.saveLanding();
    await expect(f.t.mutation(api.landings.savePurchaseDraft, { storeId: f.storeId, content })).rejects.toThrow();
    const other = await signedIn(f.t, 'someone@example.com');
    await expect(other.mutation(api.landings.savePurchaseDraft, { storeId: f.storeId, content })).rejects.toThrow();
    // A landing section that would not pass its own checks does not stop the checkout's save.
    const faq = { title: 'Preguntas', items: Array.from({ length: 21 }, (_, i) => ({ question: `¿${i}?`, answer: 'Sí.' })) };
    await f.saveCheckout(withPay('Pagar {importe}', { faq, hero: { ...content.hero, title: 'Otro título' } }));
    const { purchaseDraft } = await f.offer();
    expect(purchaseDraft.checkout.pay).toBe('Pagar {importe}');
    expect(purchaseDraft.hero.title).toBe(content.hero.title);
    expect(purchaseDraft.faq.items).toHaveLength(1);
    expect((await f.admin.query(api.landings.getForStore, { storeId: f.storeId })).draft.hero.title).toBe(content.hero.title);
    await expect(f.saveCheckout({ ...content, purchaseStyle: { accentColor: 'pink' } })).rejects.toThrow();
  });

  it('works for a store that has no landing at all', async () => {
    const f = await fixture();
    await f.publishQuiz();
    await f.saveCheckout(withPay('Pagar {importe}'));
    expect(await f.t.run(ctx => ctx.db.query('landings').collect())).toHaveLength(1);
    expect((await f.live()).content.checkout.pay).toBeUndefined();
    await f.publishCheckout();
    expect((await f.live()).content.checkout.pay).toBe('Pagar {importe}');
  });

  it('keeps its texts when the landing is saved from a form opened before they changed', async () => {
    const f = await fixture();
    await f.saveLanding(withPay('Primero'));
    expect((await f.offer()).purchaseDraft.checkout.pay).toBe('Primero');
    await f.saveCheckout(withPay('Desde checkout'));
    await f.saveLanding(withPay('Formulario viejo', { hero: { ...content.hero, title: 'Título nuevo' } }));
    const { purchaseDraft } = await f.offer();
    expect(purchaseDraft.checkout.pay).toBe('Desde checkout');
    expect(purchaseDraft.hero.title).toBe('Título nuevo');
    expect((await f.admin.query(api.landings.preview, { storeId: f.storeId })).content.checkout.pay).toBe('Desde checkout');
    // Generating or importing writes the whole content, the checkout’s texts too.
    await f.saveLanding(withPay('Importado'), { withPurchase: true });
    expect((await f.offer()).purchaseDraft.checkout.pay).toBe('Importado');
  });

  it('goes live from Checkout: the landing publishes it only the first time', async () => {
    const f = await fixture();
    await f.saveLanding(withPay('Primero'));
    await f.publishLanding();
    expect((await f.live()).content.checkout.pay).toBe('Primero');
    await f.saveCheckout(withPay('Segundo'));
    await f.saveLanding({ ...content, hero: { ...content.hero, title: 'Título nuevo' } });
    await f.publishLanding();
    const live = await f.live();
    expect(live.content.hero.title).toBe('Título nuevo');
    expect(live.content.checkout.pay).toBe('Primero');
    await f.publishCheckout();
    expect((await f.live()).content.checkout.pay).toBe('Segundo');
  });

  it('does not take an unpublished landing draft live with it', async () => {
    const f = await fixture();
    await f.saveLanding();
    await f.publishLanding();
    await f.saveLanding({ ...content, hero: { ...content.hero, title: 'Borrador' }, style: { accentColor: '#112233' } });
    await f.saveCheckout(withPay('Segundo'));
    await f.publishCheckout();
    const live = await f.live();
    expect(live.content.checkout.pay).toBe('Segundo');
    expect(live.content.hero.title).toBe(content.hero.title);
    expect(live.content.style.accentColor).toBe(content.style.accentColor);
  });

  it('owns the guarantee and the legal links only while no landing is published', async () => {
    const f = await fixture();
    await f.saveLanding();
    const edited = { ...content, guarantee: { title: 'Garantía', text: '30 días.', days: 30 }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms', privacyUrl: '' } };
    await f.saveCheckout(edited);
    expect((await f.offer()).purchaseDraft).toMatchObject({ guarantee: { text: '30 días.', days: 30 }, footer: { brandName: 'Marca' } });
    // The landing draft shows the same values the day it is edited.
    expect((await f.admin.query(api.landings.getForStore, { storeId: f.storeId })).draft).toMatchObject({ guarantee: { days: 30 }, footer: { brandName: 'Marca' } });
    await f.publishLanding();
    await f.saveCheckout({ ...content, guarantee: { title: 'Garantía', text: '1 día.', days: 1 }, footer: { brandName: 'Otra', termsUrl: '', privacyUrl: '' } });
    expect((await f.offer()).purchaseDraft).toMatchObject({ guarantee: { days: 30 }, footer: { brandName: 'Marca' } });
    await f.publishCheckout();
    expect((await f.live()).content).toMatchObject({ guarantee: { days: 30 }, footer: { brandName: 'Marca' } });
    expect((await f.t.query(api.storefront.getLanding, { subdomain: 'guide' })).content.guarantee.days).toBe(30);
  });

  it('takes its own color before the quiz’s and the landing’s', async () => {
    const f = await fixture();
    await f.publishQuiz('#e83e8c');
    expect((await f.live()).content.style.accentColor).toBe('#e83e8c');
    await f.saveCheckout({ ...content, purchaseStyle: { accentColor: '#0055aa' } });
    await f.publishCheckout();
    expect((await f.live()).content.style).toEqual({ accentColor: '#0055aa', buttonColor: '' });
    await f.saveLanding({ ...content, style: { accentColor: '#c15f3c', buttonColor: '#112233' } });
    await f.publishLanding();
    expect((await f.live()).content.style.accentColor).toBe('#0055aa');
    // Without a color of its own it follows the published landing, its buttons included.
    await f.saveCheckout({ ...content, purchaseStyle: { accentColor: '' } });
    await f.publishCheckout();
    expect((await f.live()).content.style).toEqual({ accentColor: '#c15f3c', buttonColor: '#112233' });
  });
});

describe('purchase content helpers', () => {
  const landing = normalizeContent({ ...content, checkout: { pay: 'A' }, promotion: { message: 'Oferta', timerLabel: 'Landing' } });
  const purchase = normalizeContent({ hero: { title: 'Otro' }, checkout: { pay: 'B' }, guarantee: { text: 'Compra' }, promotion: { message: 'Otra', timerLabel: 'Checkout' } });

  it('lays the checkout’s parts over a landing document', () => {
    const merged = withPurchase(landing, purchase);
    expect(merged.checkout.pay).toBe('B');
    expect(merged.hero.title).toBe(content.hero.title);
    expect(merged.promotion).toMatchObject({ message: 'Oferta', timerLabel: 'Checkout' });
    expect(merged.guarantee.text).toBe(content.guarantee.text);
    expect(withPurchase(landing, purchase, { shared: true }).guarantee.text).toBe('Compra');
    expect(withPurchase(landing, undefined)).toBe(landing);
    expect(landing.checkout.pay).toBe('A');
  });

  it('tells pending checkout changes apart from the landing’s', () => {
    expect(purchasePending(undefined, landing)).toBe(false);
    expect(purchasePending(landing, undefined)).toBe(true);
    expect(purchasePending({ ...landing, hero: { title: 'Cambió' }, style: { accentColor: '#000000' } }, landing)).toBe(false);
    expect(purchasePending({ ...landing, checkout: { pay: 'C' } }, landing)).toBe(true);
    expect(purchasePending({ ...landing, promotion: { ...landing.promotion, timerLabel: 'Otro' } }, landing)).toBe(true);
    const guarantee = { ...landing.guarantee, text: 'Cambió' };
    expect(purchasePending({ ...landing, guarantee }, landing)).toBe(false);
    expect(purchasePending({ ...landing, guarantee }, landing, { shared: true })).toBe(true);
  });

  it('orders the colors', () => {
    expect(purchaseAccent({ own: '#111111', quizColor: '#222222', landingAccent: '#333333' })).toEqual({ accentColor: '#111111', source: 'own' });
    expect(purchaseAccent({ own: '', quizColor: '#222222', landingAccent: '#333333' })).toEqual({ accentColor: '#222222', source: 'quiz' });
    expect(purchaseAccent({ own: 'red', quizColor: null, landingAccent: '#333333' })).toEqual({ accentColor: '#333333', source: 'landing' });
  });
});
