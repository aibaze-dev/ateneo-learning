import { describe, expect, it } from 'vitest';
import {
  DIRECT_CHECKOUT_ID, OFFER_SECTIONS, STORE_SECTIONS, directCheckoutPath, globalAnalyticsPath, globalMetaAdsPath, globalPath, globalRecoveryPath, languagesPath, marketEntryPath, marketSearch,
  newOfferPath, newProductPath, offerCheckoutPath, offerLanguagesPath, offerPath, offerSectionPath, offersPath, panelPath, panelRoute,
  productPath, productsPath, storePath, storeSectionPath, storeSwitchPath, storesPath,
} from '../src/lib/panel-routes.js';

describe('switching store context', () => {
  it.each(['analiticas', 'precios', 'landings', 'quiz', 'custom', 'contactos', 'cobros', 'fallidos', 'soporte', 'configuracion'])("keeps the %s section in the selected store", section => {
    expect(storeSwitchPath(`/panel/tiendas/first/${section}`, 'second')).toBe(`/panel/tiendas/second/${section}`);
  });
  it.each(['/panel/global', '/panel/ofertas', '/panel/ofertas/nueva', '/panel/ofertas/offer1/productos', '/panel/ofertas/offer1/productos/product123', '/panel/tiendas/first'])('opens the analytics of the store from %s', path => {
    expect(storeSwitchPath(path, 'second')).toBe('/panel/tiendas/second/analiticas');
  });
  it('keeps every section a market has, and only those', () => {
    for (const section of Object.values(STORE_SECTIONS)) expect(storeSwitchPath(storeSectionPath('first', section), 'second')).toBe(storeSectionPath('second', section));
    expect(storeSwitchPath('/panel/tiendas/first/precios/extra', 'second')).toBe('/panel/tiendas/second/precios');
    expect(storeSwitchPath('/panel/tiendas/first/preciosos', 'second')).toBe(marketEntryPath('second'));
    expect(storeSwitchPath('/panel/tiendas/first/otra', 'second')).toBe(marketEntryPath('second'));
  });
});

// The addresses are bookmarked and linked from emails: a helper may be renamed, its URL may not.
describe('the addresses of the panel', () => {
  it('keeps the global screens', () => {
    expect([panelPath, globalPath, globalAnalyticsPath, globalMetaAdsPath, globalRecoveryPath, languagesPath, offersPath, newOfferPath, storesPath])
      .toEqual(['/panel', '/panel/global', '/panel/global/analiticas', '/panel/global/meta-ads', '/panel/global/recuperacion', '/panel/idiomas', '/panel/ofertas', '/panel/ofertas/nueva', '/panel/tiendas']);
  });

  it('keeps the sections of an offer and of a market', () => {
    expect(Object.values(OFFER_SECTIONS)).toEqual(['productos', 'checkout', 'idiomas', 'post-compra', 'downsell', 'configuracion']);
    expect(Object.values(STORE_SECTIONS)).toEqual(['precios', 'analiticas', 'landings', 'quiz', 'custom', 'contactos', 'cobros', 'fallidos', 'soporte', 'configuracion']);
    expect(offerPath('o1')).toBe('/panel/ofertas/o1');
    expect(offerSectionPath('o1', OFFER_SECTIONS.postPurchase)).toBe('/panel/ofertas/o1/post-compra');
    expect(storePath('s1')).toBe('/panel/tiendas/s1');
    expect(storeSectionPath('s1', STORE_SECTIONS.prices)).toBe('/panel/tiendas/s1/precios');
    // The home of each one is its section without a name.
    expect(offerSectionPath('o1', '')).toBe(offerPath('o1'));
    expect(storeSectionPath('s1')).toBe(storePath('s1'));
    // Picking a market opens its analytics, not its home.
    expect(marketEntryPath('s1')).toBe('/panel/tiendas/s1/analiticas');
  });

  it('builds the links to a product', () => {
    expect(productsPath('o1')).toBe('/panel/ofertas/o1/productos');
    expect(productPath('o1', 'p1')).toBe('/panel/ofertas/o1/productos/p1');
    expect(productPath('o1', 'p1', 'pt')).toBe('/panel/ofertas/o1/productos/p1?idioma=pt');
    expect(newProductPath('o1')).toBe('/panel/ofertas/o1/productos/nuevo');
    expect(newProductPath('o1', 'post_purchase')).toBe('/panel/ofertas/o1/productos/nuevo?rol=post_purchase');
  });

  it('builds the links that carry a market, a language or a place in the screen', () => {
    expect(offerCheckoutPath('o1')).toBe('/panel/ofertas/o1/checkout');
    expect(offerCheckoutPath('o1', 's1')).toBe('/panel/ofertas/o1/checkout?mercado=s1');
    expect(offerCheckoutPath('o1', 's1', '#checkoutColor')).toBe('/panel/ofertas/o1/checkout?mercado=s1#checkoutColor');
    expect(marketSearch('s1')).toBe('?mercado=s1');
    expect(offerLanguagesPath('o1', 'pt')).toBe('/panel/ofertas/o1/idiomas?idioma=pt');
    expect(directCheckoutPath('s1')).toBe('/panel/tiendas/s1#checkout-directo');
    expect(DIRECT_CHECKOUT_ID).toBe('checkout-directo');
  });

  it('declares the routes relative to where the panel is mounted', () => {
    expect(panelRoute(globalAnalyticsPath)).toBe('global/analiticas');
    expect(panelRoute(globalRecoveryPath)).toBe('global/recuperacion');
    expect(panelRoute(offerSectionPath(':offerId', OFFER_SECTIONS.settings))).toBe('ofertas/:offerId/configuracion');
    expect(panelRoute(productPath(':offerId', ':productId'))).toBe('ofertas/:offerId/productos/:productId');
    expect(panelRoute(storeSectionPath(':storeId'))).toBe('tiendas/:storeId');
  });
});
