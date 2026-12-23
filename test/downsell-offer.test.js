// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translateButton } from './translate-button.js';
import PostPurchaseOfferCard from '../src/storefront/PostPurchaseOfferCard.jsx';
import { shownCheckout } from '../shared/checkout-content.js';
import { mainDiscountPrices } from '../shared/post-purchase.js';
import { backPopupConfig, postLabels, recoveryCopy } from '../shared/purchase-copy.js';
import { VisitorRatesProvider } from '../src/storefront/visitor-prices.js';

const fx = { base: 'USD', fetchedAt: Date.now(), rates: { EUR: .9 } };
vi.mock('convex/react', () => ({ useQuery: () => fx }));
vi.mock('../src/storefront/visitor-country.js', () => ({ useVisitorCountry: () => 'ES' }));
vi.stubEnv('VITE_STRIPE_PUBLISHABLE_KEY', 'pk_test_fixture');
const { DownsellOfferView } = await import('../src/storefront/CheckoutPages.jsx');
const { default: PopupPreview } = await import('../src/panel/checkout/PopupPreview.jsx');
vi.unstubAllEnvs();

const view = {
  store: { language: 'es' },
  content: shownCheckout({ purchaseStyle: { accentColor: '#246284' }, checkout: { showTimer: true },
    guarantee: { enabled: true, text: 'Condiciones', days: 7 } }, 'es'),
  offer: {
    main: { productId: 'main', name: 'Recetario', coverUrl: '/cover.jpg', description: 'Recetas para cada día', price: 2000 },
    bonuses: [{ productId: 'b', name: 'Planificador', referenceValue: 300 }],
    upsells: [{ productId: 'u', name: 'Clase extra', price: 200 }],
  },
  downsell: { percent: 20, ...mainDiscountPrices(2000, 20) },
};
const copy = backPopupConfig(view);
const find = selector => document.querySelector(selector);
const click = selector => act(async () => find(selector).click());
const buy = 'main .wheel-action';
const decline = 'main button[data-variant=ghost]';
const finalBuy = '[role=dialog] .wheel-action';
let root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const render = child => act(async () => root.render(createElement(MemoryRouter, null, child)));

it('shows the first purchase, real bonuses, trust settings and local savings without post-purchase copy', async () => {
  await render(createElement(VisitorRatesProvider, null, createElement(DownsellOfferView, { view, restored: true })));
  const page = find('main').textContent;
  expect(find('.offer-page').style.getPropertyValue('--purchase-accent')).toBe('#246284');
  expect(find('h1').textContent).toContain('Ahorra 20%');
  expect(find('img').getAttribute('src')).toBe('/cover.jpg');
  expect(find('.offer-intro-price strong').textContent).toMatch(/14.*EUR/);
  expect(find('.main-saving').textContent).toContain('4');
  for (const text of [recoveryCopy('es').review, 'Planificador', 'Garantía de devolución de por vida', copy.pageSubtitle]) expect(page).toContain(text);
  const labels = postLabels(view.content, 'es');
  for (const text of ['Clase extra', labels.paymentNote, labels.paidEyebrow]) expect(page).not.toContain(text);
  expect(find('[role=timer], .offer-wheel')).toBeNull();
});

it('closing the improvement restores the first price and focus without starting a payment', async () => {
  const onPay = vi.fn();
  await render(createElement(DownsellOfferView, { view, onPay }));
  find(decline).focus();
  await click(decline);
  expect(find('[role=dialog]').textContent).toContain('$14.00 USD');
  expect(onPay).not.toHaveBeenCalled();
  await click('[role=dialog] button[aria-label="Cerrar"]');
  await act(async () => new Promise(resolve => setTimeout(resolve, 10)));
  expect(document.activeElement).toBe(find(decline));
  expect(find('[role=dialog]')).toBeNull();
  expect(find('main').textContent).toContain('$16.00 USD');
  await click(buy);
  expect(onPay).toHaveBeenCalledExactlyOnceWith(false);
});

it('shows video instead of the cover, then a compact payment preview without a real order', async () => {
  const onPreviewPay = vi.fn();
  const withVideo = { ...view, downsell: { ...view.downsell, videoUrl: 'https://example.com/sample.mp4' } };
  await render(createElement(PopupPreview, { view: withVideo, target: 'popup-back-page', onPreviewPay }));
  expect(find('video')).toBeTruthy();
  expect(find('img')).toBeNull();
  await click(decline);
  expect(onPreviewPay).not.toHaveBeenCalled();
  await click(finalBuy);
  expect(document.activeElement).toBe(find('h1'));
  expect(find('video, [role=dialog]')).toBeNull();
  expect(find('main').textContent).not.toContain(view.offer.main.description);
  expect(find('input[name=email]')).toBeTruthy();
  expect(find('.checkout-pay').textContent).toContain('$14.00 USD');
  expect(onPreviewPay).not.toHaveBeenCalled();
  await click('.checkout-pay');
  expect(onPreviewPay).toHaveBeenCalledExactlyOnceWith(1400);
});

it('respects a restored final tier and the lifetime guarantee in the market language', async () => {
  const onPay = vi.fn();
  const english = { ...view, store: { language: 'en' }, content: { ...view.content, checkout: { showGuarantee: false } } };
  await render(createElement(DownsellOfferView, { view: english, restored: true, initialFinal: true, onPay }));
  expect(find('h1').textContent).toContain('Save 30%');
  expect(find('main').textContent).toContain(recoveryCopy('en').review);
  expect(find('.main-trust').textContent).toBe('Secure checkoutLifetime money-back guarantee');
  await click(buy);
  expect(onPay).toHaveBeenCalledExactlyOnceWith(true);
  await click(decline);
  expect(find('[role=dialog]')).toBeNull();
});

it('does not offer another discount when both prices round to the same local total', async () => {
  const low = { ...view, offer: { ...view.offer, main: { ...view.offer.main, price: 300 } },
    downsell: { percent: 30, ...mainDiscountPrices(300, 30) } };
  await render(createElement(VisitorRatesProvider, null, createElement(DownsellOfferView, { view: low })));
  expect(find('.offer-intro-price strong').textContent).toMatch(/1.*EUR/);
  await click(decline);
  expect(find('[role=dialog]')).toBeNull();
});

it('starts the improved price only on explicit acceptance and focuses a recoverable error', async () => {
  const onPay = vi.fn();
  const screen = props => createElement(DownsellOfferView, { view, onPay, ...props });
  await render(screen());
  await click(decline);
  expect(onPay).not.toHaveBeenCalled();
  await click(finalBuy);
  expect(onPay).toHaveBeenCalledExactlyOnceWith(true);
  await render(screen({ busy: true }));
  expect(find(buy).disabled).toBe(true);
  await render(screen({ error: 'Error de prueba' }));
  expect(document.activeElement.textContent).toBe('Error de prueba');
  expect(find('[role=alert]').textContent).toBe('Error de prueba');
  await click(buy);
  expect(onPay).toHaveBeenLastCalledWith(true);
});

it.each([
  ['popup-offer-return', '$16.00 USD'],
  ['popup-offer-unlocked', '$14.00 USD'],
])('previews the restored offer and its payable price in %s', async (target, expected) => {
  const onPreviewPay = vi.fn();
  await render(createElement(PopupPreview, { view, target, onPreviewPay }));
  expect(find('main').textContent).toContain(recoveryCopy('es').review);
  expect(find('main').textContent).toContain(expected);
  await click(buy);
  expect(find('.checkout-pay').textContent).toContain(expected);
  expect(onPreviewPay).not.toHaveBeenCalled();
});

it('previews the current checkout when the emailed promotion ended', async () => {
  const ended = { ...view, downsell: null, previewExtras: [], content: shownCheckout({
    checkout: { showUrgencyBar: true, showTimer: true, showActivity: false, notifications: false },
  }, 'es') };
  await render(createElement(PopupPreview, { view: ended, target: 'popup-offer-return' }));
  expect(document.body.textContent).toContain(recoveryCopy('es').ended);
  expect(find('.checkout-summary-toggle').textContent).toContain('$20.00 USD');
  expect(find('.checkout-pay').textContent).toBe('Accede ahora');
  expect(find('.checkout-urgency-bar').textContent).toBe('Pago seguro14:59');
  expect(document.body.textContent).not.toContain('La oferta termina en');
});

it('updates an open invitation if another tab starts payment at the better price', async () => {
  const onPay = vi.fn();
  const screen = initialFinal => createElement(DownsellOfferView, { view, onPay, restored: true, initialFinal });
  await render(screen(false));
  expect(find('main').textContent).toContain('$16.00 USD');
  await render(screen(true));
  expect(find('main').textContent).toContain('$14.00 USD');
  expect(onPay).not.toHaveBeenCalled();
  await click(buy);
  expect(onPay).toHaveBeenCalledExactlyOnceWith(true);
});

it('keeps an accepted payment summary on its own tier when a later discount appears', async () => {
  const screen = initialFinal => createElement(DownsellOfferView, { view, preview: true, restored: true, initialFinal });
  await render(screen(false));
  await click(buy);
  await render(screen(true));
  expect(find('.checkout-pay').textContent).toContain('$16.00 USD');
  expect(find('main').textContent).toContain(copy.pageSubtitle);
});

it.each(['main', 'post-purchase'])('keeps the translated %s discount action usable while preparing and retrying', async kind => {
  const offer = { name: 'Recetas', price: 2700, downsellPrice: 1890, downsellPercent: 30, content: { language: 'es' } };
  const accept = vi.fn();
  const show = busy => render(kind === 'main'
    ? createElement(DownsellOfferView, { view, busy, onPay: accept })
    : createElement(PostPurchaseOfferCard, { offer, currency: 'USD', stage: 'downsell', won: true, busy, canPurchase: true, onAccept: accept }));
  await show(false);
  const selector = '.offer-actions button';
  const button = find(selector);
  const initial = button.textContent;
  translateButton(button);
  await click(selector);
  expect(accept).toHaveBeenCalledOnce();
  await show(true);
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe(postLabels(view.content, 'es').preparing);
  translateButton(button);
  await show(false);
  expect(find(selector)).toBe(button);
  expect(button.disabled).toBe(false);
  expect(button.textContent).toBe(initial);
});
