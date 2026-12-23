import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { checkoutPending, normalizeCheckout, purchasePresentation, shownCheckout } from '../shared/checkout-content.js';
import { checkoutConfig, CHECKOUT_VERSION } from '../shared/checkout-copy.js';
import { productTextChanges } from '../shared/product-copy.js';
import { localizeContent, sourceKey } from '../shared/localize.js';
import { api, internal } from './api';
import { backend, signedIn, openStore, product, content, openCheckout } from './helpers';
const email = 'owner@example.com';
beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', email);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
async function setup(opts = {}) {
  const t = backend(),
    a = await signedIn(t, email);
  const o = await openStore(a, {
    language: 'es',
    languages: ['es', 'pt'],
    subdomain: 'source',
    main: {
      key: 'main',
      name: 'Guía',
      price: 1300,
      texts: { pt: { name: 'Guia', description: 'Guia traduzido' } },
    },
    ...opts,
  });
  const pt = async () =>
    a.mutation(api.stores.create, { offerId: o.offerId, language: 'pt', subdomain: 'portugal' });
  const live = (subdomain = 'source') => t.query(api.storefront.getCheckout, { subdomain });
  const save = (patch) =>
    a.mutation(api.offer_checkout.saveDraft, { offerId: o.offerId, content: { ...content, ...patch } });
  const publish = () => a.mutation(api.offer_checkout.publish, { offerId: o.offerId });
  return { ...o, t, a, pt, live, save, publish };
}
it('an active market that has never had a public route must wait for all bonuses before its first order', async () => {
  const f = await setup();
  const id = await f.pt();
  expect(await f.live('portugal')).toBeNull();
  const bonus = await f.a.mutation(api.products.create, {
    offerId: f.offerId,
    ...product('Bono', 'bonus', 'bonus', ['es', 'pt']),
  });
  await f.a.mutation(api.stores.setDirectCheckout, { id, enabled: true });
  const order = () => f.t.mutation(internal.checkout.createOrder, {
    subdomain: 'portugal', upsellProductIds: [], attemptId: 'review-first-charge-01',
  });
  expect(await f.live('portugal')).toBeNull();
  await expect(order()).rejects.toThrow('Esta oferta no está disponible.');
  await f.t.mutation(internal.translations.applyProductWork, {
    offerId: f.offerId, language: 'pt',
    products: [{ productId: bonus, name: 'Bônus', description: 'Descrição do bônus',
      source: { name: 'Bono', description: 'Descripción de Bono' } }],
  });
  const { orderId } = await order();
  const { items } = await f.t.run(ctx => ctx.db.get(orderId));
  expect(items.map(item => item.role)).toEqual(['main', 'bonus']);
  expect(items[1].name).toBe('Bônus');
});

it('a new market must not show untranslated post-purchase benefits', async () => {
  const f = await setup({
    post: {
      key: 'post',
      name: 'Curso',
      price: 2000,
      texts: { pt: { name: 'Curso PT', description: 'Descrição' } },
    },
  });
  const copy = {
    postPurchaseVideo: { enabled: true, title: 'Ver el curso', url: 'https://example.com/preview.mp4' },
    postPurchaseBenefits: {
      enabled: true,
      title: 'Beneficios',
      subtitle: '',
      items: [{ title: 'Aprendé español', description: 'Solo en castellano', icon: 'check' }],
    },
  };
  await f.save(copy);
  await f.publish();
  await f.a.mutation(api.stores.setDirectCheckout, { id: f.storeId, enabled: true });
  const storeId = await f.pt();
  const order = await f.t.mutation(internal.checkout.createOrder, {
    subdomain: 'portugal',
    upsellProductIds: [],
    attemptId: 'review-first-charge-02',
  });
  await f.t.run(async (ctx) => {
    await ctx.db.patch(order.orderId, { status: 'paid' });
    await ctx.db.patch(order.transactionId, { status: 'paid', stripeCheckoutSessionId: 'cs_test_review' });
  });
  const delivery = () => f.t.query(api.storefront.getDelivery, { sessionId: 'cs_test_review' });
  const preview = async () => {
    const row = await f.a.query(api.offer_checkout.preview, { offerId: f.offerId, storeId });
    return localizeContent(copy, { source: 'es', texts: new Map(row.texts), media: new Map(row.media) });
  };
  const translate = (source, text) => f.a.mutation(api.translations.saveText, {
    offerId: f.offerId, language: 'pt', key: sourceKey(source), text,
  });
  const before = await delivery();
  expect(before.presentation.language).toBe('pt');
  expect(before.postPurchaseOffer.name).toBe('Curso PT');
  expect(before.postPurchaseOffer.content.postPurchaseBenefits.items).toEqual([]);
  expect(before.postPurchaseOffer.content.postPurchaseVideo.title).not.toBe('Ver el curso');
  expect((await preview()).postPurchaseBenefits).toBeUndefined();
  expect((await f.live()).content.postPurchaseBenefits.items[0].title).toBe('Aprendé español');

  await translate('Ver el curso', 'Ver o curso');
  await translate('Beneficios', 'Benefícios');
  await translate('Aprendé español', 'Aprenda espanhol');
  const partial = (await delivery()).postPurchaseOffer.content;
  expect(partial.postPurchaseVideo.title).toBe('Ver o curso');
  expect(partial.postPurchaseBenefits.items).toEqual([]);
  expect((await preview()).postPurchaseBenefits).toBeUndefined();

  await translate('Solo en castellano', 'Somente em espanhol');
  const ready = (await delivery()).postPurchaseOffer.content;
  expect(ready.postPurchaseBenefits.items[0]).toMatchObject({
    title: 'Aprenda espanhol', description: 'Somente em espanhol',
  });
  expect((await preview()).postPurchaseBenefits.items).toEqual(ready.postPurchaseBenefits.items);
});

it('stale product form does not overwrite a newer translation when only changing cover', async () => {
  const f = await setup({ main: { key: 'main', name: 'Guía', price: 1300 } });
  // The new market opens with the checkout of the original one, already on its own.
  await openCheckout(f.a, f.storeId, 'source');
  await f.pt();
  await f.t.mutation(internal.translations.applyProductWork, {
    offerId: f.offerId,
    language: 'pt',
    products: [
      {
        productId: f.ids.main,
        name: 'Guia',
        description: 'Guia traduzido',
        source: { name: 'Guía', description: 'Descripción de Guía' },
      },
    ],
  });
  const args = {
    id: f.ids.main,
    ...product('Guía nueva', 'main', 'main', ['es', 'pt'], {
      texts: { pt: { name: 'Guia', description: 'Guia traduzido' } },
    }),
  };
  await f.a.mutation(api.products.update, args);
  await f.t.mutation(internal.translations.applyProductWork, {
    offerId: f.offerId,
    language: 'pt',
    products: [
      {
        productId: f.ids.main,
        name: 'Guia novo',
        description: 'Nova descrição',
        source: { name: 'Guía nueva', description: 'Descripción de Guía nueva' },
      },
    ],
  });
  expect((await f.live('portugal')).offer.main.name).toBe('Guia novo');
  await f.a.mutation(api.products.update, { ...args, coverUrl: 'https://example.com/cover.jpg' });
  const saved = () => f.t.run(ctx => ctx.db.get(f.ids.main));
  expect((await saved()).texts.pt.source.name).toBe('Guía nueva');
  expect((await f.live('portugal')).offer.main.name).toBe('Guia novo');

  // Current panel sends only the changed field, even with a stale description in the form.
  const { texts, ...fields } = args;
  expect(productTextChanges(texts, texts)).toEqual({});
  const textChanges = productTextChanges(texts, { pt: { ...texts.pt, name: 'Título manual' } });
  expect(textChanges).toEqual({ pt: { name: 'Título manual' } });
  await f.a.mutation(api.products.update, { ...fields, textChanges, coverUrl: 'https://example.com/other.jpg' });
  expect((await saved()).texts.pt).toEqual({
    name: 'Título manual', description: 'Nova descrição', source: { description: 'Descripción de Guía nueva' },
  });
  expect((await f.live('portugal')).offer.main.name).toBe('Título manual');
});

it('upgrades legacy versions independently in the preview and live markets without writing on read', async () => {
  const f = await setup();
  await openCheckout(f.a, f.storeId, 'source');
  await f.pt();
  const original = {
    checkout: {
      showActivity: false, showProductHeader: false, showGuarantee: false, showTrust: false,
      showTimer: false, showUrgencyBar: false, showTrustGrid: false, numberedSteps: false,
      compactSummary: false, showSpots: true, urgencyMinutes: 9, notifications: true,
      showExit: false, urgencyColor: '#112233',
    },
    guarantee: { enabled: false, days: 30, text: '30 días' },
    purchaseStyle: { accentColor: '#234567' },
    popupOptions: { backCheckout: false },
    postOptions: { showTrust: false },
  };
  const draft = { ...original, purchaseStyle: { accentColor: '#ff3377' } };
  const read = () => f.a.query(api.offer_checkout.get, { offerId: f.offerId });
  const raw = () => f.t.run(ctx => ctx.db.get(f.offerId));
  await f.t.run(ctx => ctx.db.patch(f.offerId, { purchasePublished: original, purchaseDraft: draft }));
  const editor = await read();
  expect(editor).toMatchObject({ draft: { version: CHECKOUT_VERSION }, published: { version: CHECKOUT_VERSION } });
  expect(checkoutPending(editor.draft, editor.published)).toBe(true);
  expect(checkoutPending(editor.published, original)).toBe(false);
  expect(normalizeCheckout(editor.published, 'es')).toEqual(normalizeCheckout(original, 'es'));
  const markets = ['source', 'portugal'];
  for (const subdomain of markets) {
    const view = await f.live(subdomain);
    const { language } = view.store;
    const preview = shownCheckout(normalizeCheckout(original, language), language);
    expect(view.content).toMatchObject({
      guarantee: { mode: 'lifetime', enabled: true, text: '' }, style: { accentColor: '#234567' },
      postOptions: original.postOptions, popupOptions: original.popupOptions,
    });
    expect(checkoutConfig(view)).toEqual(checkoutConfig({ store: view.store, content: preview }));
    expect(checkoutConfig(view)).toMatchObject({
      showActivity: true, showProductHeader: true, showGuarantee: true, showTrust: true,
      showTimer: true, showUrgencyBar: true, showTrustGrid: true, numberedSteps: true,
      compactSummary: true, showSpots: false, notifications: false, showExit: false, urgencyColor: '#112233',
    });
  }
  expect(checkoutConfig(await f.live()).lifetimeGuarantee).not.toEqual(checkoutConfig(await f.live('portugal')).lifetimeGuarantee);
  expect(await raw()).toMatchObject({ purchasePublished: original, purchaseDraft: draft });
  // The legacy draft can be published directly, without opening or saving the editor.
  await f.publish();
  expect((await raw()).purchasePublished).toEqual(editor.draft);
  expect((await f.live('portugal')).content.style.accentColor).toBe('#ff3377');
  expect(checkoutPending((await read()).draft, (await read()).published)).toBe(false);
});

it('keeps the verified statement descriptor unchanged in every language and localizes refund links', async () => {
  const f = await setup();
  await openCheckout(f.a, f.storeId, 'source');
  await f.pt();
  const original = 'https://example.com/devoluciones';
  const localized = 'https://example.com/reembolsos';
  const footer = { brandName: '', privacyUrl: '', termsUrl: '', statementDescriptor: 'TEST SHOP', refundUrl: original };
  await f.save({ footer });
  await f.publish();
  const view = await f.live('portugal');
  const translated = localizeContent(view.content, {
    source: 'es', texts: new Map([[sourceKey('TEST SHOP'), 'LOJA']]), media: new Map([[sourceKey(original), localized]]),
  });
  expect(purchasePresentation(translated, 'pt')).toMatchObject({ statementDescriptor: 'TEST SHOP', refundUrl: localized });
  expect(purchasePresentation((await f.live()).content, 'es')).toMatchObject({ statementDescriptor: 'TEST SHOP', refundUrl: original });
});
