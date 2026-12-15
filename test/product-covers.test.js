import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './api';
import { ADMIN, mockResend, mockTranslator } from './helpers';
import { checkout, open, spanishOffer, translate } from './translate-fixture';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('ANTHROPIC_API_KEY', 'test-only'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const ES = 'https://cdn.example.com/tapa-es.jpg';
const PT = 'https://cdn.example.com/capa-pt.jpg';
const BONUS_ES = 'https://cdn.example.com/bono-es.jpg';
const BONUS_PT = 'https://cdn.example.com/bonus-pt.jpg';

const fixture = extra => spanishOffer(['es', 'pt'])({
  translated: true, main: { key: 'main', name: 'Ebook', price: 2700, coverUrl: ES, ...extra },
  bonuses: [{ key: 'bonus', name: 'Cuaderno', coverUrl: BONUS_ES, covers: { pt: BONUS_PT } }],
});
const product = f => f.t.run(ctx => ctx.db.get(f.main));
// The product form sends every field back; `change` is what the seller edits in it.
async function edit(f, change) {
  const { _id, _creationTime, offerId, position, shortDescription, previousTexts, pendingBonusStores, ...saved } = await product(f);
  await f.admin.mutation(api.products.update, { id: f.main, ...saved, ...change });
}
const cover = async (f, subdomain) => (await checkout(f, subdomain)).offer.main.coverUrl;

describe('the cover of a product', () => {
  it('is the one of each market in its checkout, its delivery and the images of its custom landing', async () => {
    const f = await fixture({ covers: { pt: PT } });
    const pt = await open(f, 'pt');
    for (const [subdomain, storeId, main, bonus] of [['tienda', f.storeId, ES, BONUS_ES], ['tienda-pt', pt, PT, BONUS_PT]]) {
      const { offer } = await checkout(f, subdomain);
      expect([offer.main.coverUrl, offer.bonuses[0].coverUrl]).toEqual([main, bonus]);
      const { deliveries } = await f.admin.query(api.storefront.previewDelivery, { subdomain });
      expect(deliveries.map(link => link.coverUrl)).toEqual([main, bonus]);
      expect((await f.admin.query(api.custom_landings.get, { storeId })).images.map(image => image.url)).toEqual([main, bonus]);
    }
  });

  it('is the original one in a market without its own, and again once its own is removed', async () => {
    const f = await fixture();
    await open(f, 'pt');
    expect(await cover(f, 'tienda-pt')).toBe(ES);
    await edit(f, { covers: { pt: PT } });
    expect(await cover(f, 'tienda-pt')).toBe(PT);
    expect(await cover(f, 'tienda')).toBe(ES);
    await edit(f, { covers: { pt: '' } });
    expect(await cover(f, 'tienda-pt')).toBe(ES);
    expect(await product(f)).not.toHaveProperty('covers');
  });

  it('is checked on save, never kept twice for the original language, and kept when a save does not name it', async () => {
    const f = await fixture({ covers: { pt: PT } });
    await expect(edit(f, { covers: { pt: 'capa.jpg' } })).rejects.toThrow('Portada por idioma');
    await edit(f, { covers: { es: 'https://cdn.example.com/otra.jpg', pt: PT } });
    expect((await product(f)).covers).toEqual({ pt: PT });
    await edit(f, { covers: undefined, featured: true });
    expect(await product(f)).toMatchObject({ covers: { pt: PT }, featured: true, coverUrl: ES });
  });

  it('changes together with the texts while their translation is pending', async () => {
    const f = await fixture({ covers: { pt: PT } });
    await open(f, 'pt');
    const next = 'https://cdn.example.com/capa-nova.jpg';
    await edit(f, { texts: {}, name: 'Segunda', covers: { pt: next } });
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ name: 'Ebook', coverUrl: PT });
    mockTranslator();
    await translate(f);
    expect((await checkout(f, 'tienda-pt')).offer.main).toMatchObject({ name: 'PT Segunda', coverUrl: next });
  });

  it('is the one of the market in the email of an unfinished checkout', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_only'); vi.stubEnv('EMAIL_FROM', 'Tienda <ventas@example.com>'); vi.stubEnv('SITE_URL', 'https://shop.example.com');
    const f = await fixture({ covers: { pt: PT } });
    const storeId = await open(f, 'pt');
    const orderId = await f.t.run(ctx => ctx.db.insert('orders', {
      storeId, offerId: f.offerId, attemptId: 'attempt', status: 'expired', currency: 'USD', total: 2700, storeLanguage: 'pt',
      items: [{ productId: f.main, name: 'Ebook', role: 'main', price: 2700 }],
      buyer: { email: 'ana@example.com', name: 'Ana' }, buyerEmailKey: 'ana@example.com',
    }));
    const resend = mockResend();
    await f.t.mutation(internal.recovery.sendAutomatic, { orderId, step: 1 });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const { html } = resend.emails[0].body;
    expect(html).toContain(PT);
    expect(html).not.toContain(ES);
  });
});
