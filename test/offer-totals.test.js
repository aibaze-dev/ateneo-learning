import { describe, it, expect } from 'vitest';
import { NOTICE_REGIONS, formatLandingText, localizedDefault, noticeRegion, viewLanguage } from '../shared/landing-copy.js';
import { checkoutTotals, offerTotals, productDiscount } from '../src/storefront/offer-totals.js';

describe('offer totals', () => {
  it('uses each product reference for OFF badges and never labels a paid product as free', () => {
    expect(productDiscount(900, 1800)).toBe(50);
    expect(productDiscount(1900, 4900)).toBe(61);
    expect(productDiscount(999, 1899)).toBe(47);
    expect(productDiscount(1, 99999999)).toBe(99);
    for (const reference of [undefined, 0, 500, 900, NaN, Infinity]) expect(productDiscount(900, reference)).toBe(0);
    expect(productDiscount(0, 1800)).toBe(0);
  });
  it('calculates bundle savings from reference values without changing the charge', () => {
    const offer = { main: { price: 1699000, compareAtPrice: 8495000 }, bonuses: [{ referenceValue: 1499000 }] };
    expect(offerTotals(offer)).toEqual({ bonusValue: 1499000, reference: 9994000, savings: 8295000, percent: 83 });
    expect(offer.main.price).toBe(1699000);
    expect(offerTotals({ main: { price: 2700 }, bonuses: [{}] }).savings).toBe(0);
  });
  it('totals the checkout with selected extras and their reference prices', () => {
    const offer = { main: { price: 2700, compareAtPrice: 5400 }, bonuses: [{ referenceValue: 1500 }] };
    expect(checkoutTotals(offer, [])).toEqual({ total: 2700, reference: 6900, savings: 4200 });
    expect(checkoutTotals(offer, [{ price: 900, compareAtPrice: 1800 }, { price: 500 }])).toEqual({ total: 4100, reference: 9200, savings: 5100 });
    expect(checkoutTotals({ main: { price: 2700 }, bonuses: [] }, [{ price: 500 }]).savings).toBe(0);
  });
});

describe('purchase notices', () => {
  it('shows the purchase notice and the verified seal in the store language', () => {
    expect(localizedDefault('Verified purchase', 'pt')).toBe('Compra verificada');
    expect(localizedDefault('{minutos} min ago', 'pt')).toBe('há {minutos} min');
    expect(localizedDefault('{nombre} purchased the e-book', 'es')).toBe('{nombre} compró el e-book');
    expect(localizedDefault('Verified purchase', 'en')).toBe('Verified purchase');
    expect(localizedDefault('Verified purchase', undefined)).toBe('Verified purchase');
    expect(localizedDefault('Compra confirmada ✔', 'pt')).toBe('Compra confirmada ✔');
    // Placeholders survive in every localized default.
    expect(localizedDefault('from {ciudad}', 'lt')).toBe('({ciudad})');
    for (const language of ['es', 'pt', 'lt']) for (const text of ['{minutos} min ago', '{nombre} purchased the e-book', 'from {ciudad}']) {
      expect(localizedDefault(text, language).match(/\{[^}]+\}/)[0]).toBe(text.match(/\{[^}]+\}/)[0]);
    }
    expect(viewLanguage({ store: { language: 'pt' }, content: { checkout: { paymentLocale: 'en' } } })).toBe('pt');
    // Notices come from the USA and Europe unless the store's region is another one.
    expect(noticeRegion('br')).toBe('br');
    expect(noticeRegion('mars')).toBe('intl');
    expect(noticeRegion(undefined)).toBe('intl');
    expect(NOTICE_REGIONS.br.places.every(place => !/USA|UK/.test(place))).toBe(true);
    expect(NOTICE_REGIONS.br.names).toHaveLength(NOTICE_REGIONS.intl.names.length);
  });
  it('replaces repeated tokens without interpreting inserted values', () => {
    expect(formatLandingText('{cantidad} spots left at this price', { cantidad: 7 })).toBe('7 spots left at this price');
    expect(formatLandingText('{nombre}: {nombre} {desconocido}', { nombre: '{cantidad}' })).toBe('{cantidad}: {cantidad} {desconocido}');
  });
});
