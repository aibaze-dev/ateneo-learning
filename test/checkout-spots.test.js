import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { checkoutConfig } from '../shared/checkout-copy.js';
import { CheckoutActivityBar } from '../src/storefront/CheckoutSignals.jsx';

it('replaces dynamic spots with a fixed buying-now activity bar, even with old settings', () => {
  const copy = checkoutConfig({ store: { language: 'es' }, content: { checkout: {
    showActivity: false, showSpots: true, spotsLeft: 30, spotsDecrease: true,
  } } });
  const activity = renderToStaticMarkup(createElement(CheckoutActivityBar, { copy }));
  expect(activity).toContain('6 personas están comprando ahora');
  expect(activity).not.toMatch(/cupos|simulada/i);
});

it('shows "6 people are buying right now" in English', () => {
  const copy = checkoutConfig({ store: { language: 'en' } });
  const activity = renderToStaticMarkup(createElement(CheckoutActivityBar, { copy }));
  expect(activity).toContain('6 people are buying right now');
});
