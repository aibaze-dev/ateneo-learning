import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import ConversionSummary from '../src/panel/analytics/ConversionSummary.jsx';

function summary(row) {
  return renderToStaticMarkup(createElement(ConversionSummary, { row }));
}

it('shows the three funnel goals and treats rates above the ranges as favorable', () => {
  const html = summary({ landingUniques: 11, checkoutUniques: 5, checkoutPurchases: 2 });
  expect(html.match(/Objetivo [^<]+/g)).toEqual(['Objetivo 2,5–3%', 'Objetivo ≥ 10%', 'Objetivo 25–30%']);
  expect(html.match(/Superado|Cumplido|Por debajo/g)).toEqual(['Superado', 'Cumplido', 'Superado']);
});

it.each([5, 6])('includes both endpoints with %i purchases from 20 checkouts and 200 people', purchases => {
  const html = summary({ landingPeople: 200, checkoutPeople: 20, purchases });
  expect(html.match(/Cumplido/g)).toHaveLength(3);
});

it('flags measured zeros and leaves unavailable rates ungraded', () => {
  const row = { landingPeople: 100, checkoutPeople: 9, purchases: 0 };
  expect(summary(row).match(/Por debajo/g)).toHaveLength(3);
  const partial = summary({ ...row, missingCheckout: true });
  expect(partial.match(/Objetivo/g)).toHaveLength(3);
  expect(partial.match(/Superado|Cumplido|Por debajo/g)).toEqual(['Por debajo']);
});
