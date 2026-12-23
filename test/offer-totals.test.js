import { describe, it, expect } from 'vitest';
import { visitorPrices } from '../src/storefront/visitor-prices.js';
import { checkoutTotals, productTotals, offerTotals, priceComparison, productDiscount } from '../src/storefront/offer-totals.js';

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

describe('local comparisons', () => {
  const items = [
    { price: 890, compareAtPrice: 1390 },
    { price: 690, compareAtPrice: 689 },
    { price: 990 },
  ];
  const offer = { main: { price: 1390, compareAtPrice: 1399 }, bonuses: [{ referenceValue: 299 }] };

  it('counts savings only on valid references visible after local rounding', () => {
    const { money } = visitorPrices({ currency: 'EUR', rate: 1 });
    expect(priceComparison(offer.main, money.amount)).toEqual({ total: 1300, reference: 1300, savings: 0 });
    expect(productTotals(items, money.amount)).toEqual({ total: 2300, reference: 2800, savings: 500 });
    expect(checkoutTotals(offer, items, money.amount)).toEqual({ total: 3600, reference: 4300, savings: 700 });
    expect(productTotals(items.slice(1), money.amount).savings).toBe(0);
  });

  it.each([
    ['EUR', 1, [1300, 1900, 3600, 2700]],
    ['MXN', 17.25, [23900, 35800, 68100, 51100]],
    ['JPY', 150, [2085, 3120, 5940, 4455]],
  ])('matches the charged %s total line by line on partial, all and remove', (currency, rate, expected) => {
    const { money, charge } = visitorPrices({ currency, rate });
    const selections = [[], [items[1]], items, items.slice(0, 2)];
    const totals = selections.map(selection => {
      const { total } = checkoutTotals(offer, selection, money.amount);
      expect(charge([offer.main.price, ...selection.map(item => item.price)])).toEqual({ currency, total });
      return total;
    });
    expect(totals).toEqual(expected);
  });
});
