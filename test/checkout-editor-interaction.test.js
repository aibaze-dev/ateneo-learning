// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reportPurchase, trackInitiateCheckout } from '../src/lib/pixel.js';
import { content, product } from './helpers';
import { CheckoutEditor } from '../src/panel/checkout/CheckoutEditor.jsx';

vi.mock('../src/lib/pixel.js', () => ({ reportPurchase: vi.fn(), trackInitiateCheckout: vi.fn() }));
// happy-dom has no canvas context for the confirmation animation.
vi.mock('../src/storefront/confetti.js', async original => ({ ...await original(), createConfetti: () => null }));
const backend = vi.hoisted(() => vi.fn());
vi.mock('convex/react', () => ({
  useMutation: () => backend, useAction: () => backend, useQuery: () => undefined,
  useConvex: () => ({ query: backend }), useConvexAuth: () => ({ isAuthenticated: true }),
}));

const store = {
  _id: 's1', language: 'es', subdomain: 'guide', downsell: { enabled: true, percent: 20 },
  offer: { mainProductId: 'p1', price: 2700, bonuses: [], upsells: [] },
  postPurchase: { enabled: true, productId: 'p2', price: 4700, downsellPercent: 20 },
};
const products = [{ _id: 'p1', ...product('Guía', 'guide') }, { _id: 'p2', ...product('Curso', 'course', 'post_purchase') }];
const onSave = vi.fn();
let root, panel;
const preview = () => panel.querySelector('iframe').contentDocument;
const screen = () => panel.querySelector('select');
const select = (value, element = screen()) => act(async () => {
  element.value = value;
  element.dispatchEvent(new Event('change', { bubbles: true }));
});
const click = node => act(async () => node.click());
const button = (name, parent = panel) => [...parent.querySelectorAll('button')].find(node => node.textContent.trim() === name);

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(MemoryRouter, null, createElement(CheckoutEditor, {
    offer: { _id: 'o1' }, checkout: { sourceLanguage: 'es', draft: content }, store, products, onSave,
  }))));
  panel = document.querySelector('.editor-preview-panel');
  const frame = panel.querySelector('iframe');
  await act(async () => frame.dispatchEvent(new Event('load')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(backend).not.toHaveBeenCalled();
  expect(reportPurchase).not.toHaveBeenCalled();
  expect(trackInitiateCheckout).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

it('keeps card selection out of the saved draft and independent from checkout consent', async () => {
  const save = document.querySelector('button[value="save"]');
  await click(save);
  const baseline = structuredClone(onSave.mock.calls[0][0]);
  onSave.mockClear();
  await click(button('No recordarme', preview()));
  await select('post');
  expect(button('Con tarjeta guardada').getAttribute('aria-pressed')).toBe('true');
  expect(preview().querySelector('dialog').textContent).toContain('Sí, comprar ahora');
  await click(button('Sin tarjeta guardada'));
  expect(preview().querySelector('dialog').textContent).not.toContain('Sí, comprar ahora');
  expect(screen().value).toBe('post');
  expect(document.body.textContent).not.toContain('Tenés cambios sin guardar');
  expect(onSave).not.toHaveBeenCalled();
  await click(save);
  expect(onSave).toHaveBeenCalledWith(baseline, 'save');
  await click(button('Con tarjeta guardada'));
  await click(button('Usar otro medio de pago', preview().querySelector('dialog')));
  expect(preview().querySelector('.post-payment-summary')).toBeTruthy();
  expect(button('Con tarjeta guardada')).toBeUndefined();
  await select('post-downsell');
  await click(button('Comprar ahora con descuento', preview()));
  expect(screen().value).toBe('post-thanks');
  expect(preview().querySelector('.purchase-celebration')).toBeTruthy();
  expect(panel.textContent).toContain('el recibo y el enlace a soporte');
});

it('lets the seller inspect disabled screens and follows the draft without publishing', async () => {
  await select('post-wheel');
  const label = [...document.querySelectorAll('.option-row label')].find(node => node.textContent === 'Mostrar la ruleta con descuento');
  const toggle = document.getElementById(label.htmlFor);
  for (const enabled of [false, true]) {
    await click(toggle);
    for (const name of ['Ruleta', 'Precio ganado']) expect(screen().textContent.includes(name + ' · desactivado')).toBe(!enabled);
    await select(enabled ? 'post-wheel' : 'post-downsell');
    expect(Boolean(button('Con tarjeta guardada'))).toBe(enabled);
    expect(panel.textContent).toContain(enabled ? 'Al girar, se guarda' : 'Cuando la ruleta se detiene');
  }
  expect(onSave).not.toHaveBeenCalled();
});

it('only reveals the quick action after the wheel stops and keeps the selected presentation', async () => {
  await select('post-wheel');
  await click(panel.querySelector('[role=switch]'));
  vi.useFakeTimers();
  await click(preview().querySelector('dialog .wheel-action'));
  expect(preview().querySelector('.is-spinning')).toBeTruthy();
  expect(preview().body.textContent).not.toMatch(/4242|Usar otro medio de pago/);
  await act(async () => vi.advanceTimersByTimeAsync(6000));
  expect(screen().value).toBe('post-downsell');
  expect(preview().querySelector('dialog').textContent).toContain('Comprar ahora con descuento');
  await click(button('Sin tarjeta guardada'));
  await click(preview().querySelector('dialog .wheel-action'));
  expect(preview().querySelector('.post-payment-summary')).toBeTruthy();
});

it('starts fresh on the discounted checkout and omits consent for both email returns', async () => {
  await select('popup-offer-final');
  await click(preview().querySelector('dialog .wheel-action'));
  await click(button('No recordarme', preview()));
  await select('popup-back-page');
  expect(panel.textContent).toContain('sus bonos al precio con descuento');
  for (const target of ['popup-back-page', 'popup-offer-return', 'popup-offer-unlocked']) {
    await select(target, panel.querySelector('details select'));
    await click(preview().querySelector('.wheel-action'));
    expect(preview().querySelector('.checkout-pay')).toBeTruthy();
    expect(Boolean(button('No recordarme', preview()))).toBe(target === 'popup-back-page');
    expect(button('Con tarjeta guardada')).toBeUndefined();
  }
  await select('email');
  expect(panel.textContent).toContain('La vista previa no envía correos');
});
