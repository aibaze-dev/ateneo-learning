// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CheckoutView } from '../src/storefront/CheckoutPages.jsx';
import { shownCheckout } from '../shared/checkout-content.js';
import { STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { LOCALES } from '../shared/locales/index.js';
import { translateButton } from './translate-button.js';

const offer = {
  main: { name: 'Manual', price: 1300, compareAtPrice: 1100, productId: 'book' },
  bonuses: [{ name: 'Bono', referenceValue: 500, productId: 'bonus' }],
  upsells: [
    { name: 'Cámaras', price: 800, compareAtPrice: 1800, productId: 'a' },
    { name: 'Errores', price: 600, compareAtPrice: 600, productId: 'b' },
    { name: 'Inverter', price: 900, productId: 'c' },
  ],
};
const change = vi.fn();
const pay = vi.fn();
let root;
const find = selector => document.querySelector(selector);
const click = button => act(async () => button.click());
const render = ({ language = 'es', upsells = offer.upsells, previewExtras, previewState } = {}) => act(async () => {
  const view = {
    store: { name: 'Tienda', language }, subdomain: 'manual', offer: { ...offer, upsells }, previewExtras,
    content: shownCheckout({ checkout: { showProductHeader: false, compactSummary: false },
      footer: { refundUrl: 'https://example.org/refunds', statementDescriptor: 'TEST SHOP' } }, language),
  };
  root.render(createElement(MemoryRouter, null, createElement(CheckoutView, {
    preview: true, view, onPreviewExtras: change, onPreviewPay: pay, previewState,
    cartReturn: previewExtras ? { view: { ended: true } } : null,
  })));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(STORE_LANGUAGE_CODES)('renders the new checkout and bundle actions in %s without fallback prices', async language => {
  const copy = LOCALES[language].checkout;
  await render({ language });
  const bundle = find('.checkout-bundle');
  const payButton = find('.checkout-pay');
  expect(payButton.textContent).toBe(copy.accessPay);
  expect(bundle.textContent).toBe(copy.addMany.replace('{cantidad}', '3') + ' ' + copy.bundleSavings.replace('{porcentaje}', '30'));
  expect(find('.checkout-activity-bar').textContent).toBe(copy.activityText.replace('{cantidad}', '6'));
  expect(find('.checkout-product-header').textContent).toContain(copy.lifetimeGuarantee);
  expect(find('.checkout-product-header').textContent).toContain(copy.confirmedAccess);
  expect([...document.querySelectorAll('.checkout-trust-grid li')].map(seal => seal.textContent))
    .toEqual([copy.secure, copy.dataProtected, copy.lifetimeGuarantee, copy.downloadLabel]);
  for (const label of [copy.singlePayment, copy.refundHelp]) {
    expect(find('.checkout-reassurance').textContent).toContain(label);
  }
  expect(find('footer').textContent).toContain(copy.refundPolicy);
  expect(find('footer').textContent).not.toContain('TEST SHOP');
  await click(bundle);
  expect(find('.checkout-extra-button').textContent).toBe(copy.removeExtra);
  expect(find('.checkout-bundle')).toBeNull();
  expect(payButton.textContent).toBe(copy.accessPay);
  expect(document.body.textContent).not.toMatch(/\{(importe|porcentaje|cantidad)\}/);
});

it('keeps a single preview selection for the summary, bundle and pay button', async () => {
  await render();
  const bundle = find('.checkout-bundle');
  const controls = [...document.querySelectorAll('.checkout-extra-button')];
  const total = amount => {
    for (const selector of ['.checkout-summary-toggle', '#checkout-summary-body']) {
      expect(find(selector).textContent).toContain(amount);
    }
    expect(find('.checkout-pay').textContent).toBe('Accede ahora');
    expect(find('.checkout-activity-bar').textContent).toBe('6 personas están comprando ahora');
  };
  total('$13.00 USD');
  expect(find('.checkout-product-header del')).toBeNull();
  expect(find('.checkout-product-header').textContent).toContain('+1 bono gratis');
  expect(bundle.textContent).toBe('¡Sí! Agregar los 3 y ahorrar 30 %');
  expect(bundle.hasAttribute('aria-pressed')).toBe(false);
  expect(document.querySelectorAll('.checkout-extras del')).toHaveLength(1);
  await click(controls[1]);
  total('$19.00 USD');
  expect(bundle.textContent).toBe('¡Sí! Agregar los 3 y ahorrar 30 %');
  bundle.focus();
  translateButton(bundle);
  await click(bundle);
  total('$36.00 USD');
  expect(find('.checkout-bundle')).toBeNull();
  expect(document.activeElement).toBe(controls[2]);
  expect(controls.every(button => button.getAttribute('aria-pressed') === 'true')).toBe(true);
  await click(controls[2]);
  total('$27.00 USD');
  expect(find('.checkout-bundle').textContent).toBe('¡Sí! Agregar los 3 y ahorrar 30 %');
  await click(find('.checkout-bundle'));
  expect(find('.checkout-bundle')).toBeNull();
  for (const control of controls) await click(control);
  total('$13.00 USD');
  expect(change.mock.calls.map(([ids]) => ids)).toEqual([['b'], ['a', 'b', 'c'], ['a', 'b'], ['a', 'b', 'c'], ['b', 'c'], ['c'], []]);
  expect(pay).not.toHaveBeenCalled();
});

it('adds both at individual prices and hides the action even when selected separately', async () => {
  await render({ language: 'en', upsells: offer.upsells.slice(0, 2) });
  expect(find('.checkout-bundle').textContent).toBe('YES! Add both & save 42%');
  const [first, second] = document.querySelectorAll('.checkout-extra-button');
  await click(first);
  await click(second);
  expect(find('.checkout-bundle')).toBeNull();
  await click(first);
  await click(find('.checkout-bundle'));
  expect(change).toHaveBeenLastCalledWith(['a', 'b']);
  expect(find('.checkout-summary-toggle').textContent).toContain('$27.00 USD');
  expect(find('.checkout-bundle')).toBeNull();
});

it('keeps a recovered order folded with a visible list of available extras and excludes retired products', async () => {
  const previewExtras = ['b', 'b', 'retired'];
  await render({ previewExtras });
  const toggle = find('.checkout-summary-toggle');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(toggle.getAttribute('aria-controls')).toBe('checkout-summary-body');
  expect(find('aside > ul').textContent).toContain('Errores');
  expect(toggle.textContent).toContain('$19.00 USD');
  await click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(find('aside > ul')).toBeNull();
  await render({ previewExtras, upsells: [offer.upsells[2]] });
  expect(find('.checkout-bundle')).toBeNull();
  expect(find('.checkout-extras [role=timer]').textContent).toBe(find('header [role=timer]').textContent);
  expect(toggle.textContent).toContain('$13.00 USD');
  await click(find('.checkout-extra-button'));
  expect(change).toHaveBeenCalledExactlyOnceWith(['c']);
  await render({ previewExtras, upsells: [] });
  expect(find('.checkout-extras')).toBeNull();
  expect(document.querySelectorAll('[role=timer]')).toHaveLength(1);
});

it('blocks changes during payment and omits savings without a higher reference', async () => {
  await render({ upsells: offer.upsells.slice(1), previewState: 'processing' });
  expect(find('.checkout-bundle').disabled).toBe(true);
  expect(find('.checkout-extra-button').disabled).toBe(true);
  expect(find('.checkout-bundle').textContent).toBe('¡Sí! Agregar ambos');
  expect(find('.checkout-extras').textContent).not.toMatch(/ahorrar|OFF/);
});
