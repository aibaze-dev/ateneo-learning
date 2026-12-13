import { describe, it, expect } from 'vitest';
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
