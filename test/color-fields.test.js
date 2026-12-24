// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ColorFields } from '../src/panel/checkout/ColorFields.jsx';
import { COLOR_ISSUES } from '../src/panel/checkout/color-roles.js';
import { DEFAULT_ACCENT, purchaseTheme } from '../shared/purchase-theme.js';

let root, onChange, onBandOnly, onFocus, onBlur;
const rows = () => [...document.querySelectorAll('.checkout-color-row')];
const row = label => rows().find(item => item.querySelector('label').textContent === label);
const picker = label => row(label).querySelector('input[type=color]');
const hex = label => row(label).querySelector('input:not([type=color])');
const button = text => [...document.querySelectorAll('button')].find(item => item.textContent.includes(text));
function type(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const render = props => act(async () => root.render(createElement(ColorFields, { style: {}, onChange, onBandOnly, onFocus, onBlur, ...props })));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  [onChange, onBandOnly, onFocus, onBlur] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('shows what each category paints while nobody chose it, and the seller\'s own color once they did', async () => {
  await render({ style: { accentColor: '#2040a0', buttonColor: '#0b7a75' } });
  expect(rows().map(item => item.querySelector('label').textContent)).toEqual(['Color principal', 'Botón de compra', 'Franja y encabezados', 'Acentos', 'Fondos', 'Secciones oscuras']);
  expect(picker('Color principal').value).toBe('#2040a0');
  expect(picker('Botón de compra').value).toBe('#0b7a75');
  // An automatic one shows the tone the pages use today, taken from the main color.
  const theme = purchaseTheme('#2040a0');
  expect(picker('Franja y encabezados').value).toBe(theme['--purchase-band']);
  expect(picker('Fondos').value).toBe(theme['--purchase-canvas']);
  expect(hex('Franja y encabezados').value).toBe('');
  expect(hex('Franja y encabezados').placeholder).toBe(theme['--purchase-band']);
  await render({ style: {} });
  expect(picker('Color principal').value).toBe(DEFAULT_ACCENT);
  expect(button('Volver')).toBeUndefined();
  // Left empty, the main color is the default one whatever the accents are.
  await render({ style: { highlightColor: '#16a34a' } });
  expect(picker('Color principal').value).toBe(DEFAULT_ACCENT);
  expect(hex('Color principal').placeholder).toBe(DEFAULT_ACCENT);
});

it('changes one category at a time, from the picker or a pasted hex, and tells the preview which', async () => {
  await render({ style: { accentColor: '#2040a0' } });
  await act(async () => picker('Acentos').dispatchEvent(new Event('focusin', { bubbles: true })));
  expect(onFocus).toHaveBeenLastCalledWith('highlightColor');
  await act(async () => type(picker('Acentos'), '#16a34a'));
  expect(onChange).toHaveBeenLastCalledWith({ highlightColor: '#16a34a' });
  // A hex being typed is sent once it is whole; meanwhile the row says what is missing.
  onChange.mockClear();
  await act(async () => type(hex('Fondos'), '#F3EA'));
  expect(onChange).not.toHaveBeenCalled();
  expect(row('Fondos').textContent).toContain('Usá un hex de seis dígitos');
  await act(async () => type(hex('Fondos'), '#F3EAD7'));
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ backgroundColor: '#f3ead7' });
  await act(async () => picker('Acentos').dispatchEvent(new Event('focusout', { bubbles: true })));
  expect(onBlur).toHaveBeenCalled();
});

it('goes back to automatic one category or all of them, and keeps the main color', async () => {
  await render({ style: { accentColor: '#2040a0', buttonColor: '#0b7a75', darkColor: '#102040' } });
  await act(async () => row('Botón de compra').querySelector('button').click());
  expect(onChange).toHaveBeenLastCalledWith({ buttonColor: '' });
  await act(async () => button('Volver todas las categorías a automático').click());
  expect(onChange).toHaveBeenLastCalledWith({ buttonColor: '', darkColor: '' });
  await act(async () => row('Color principal').querySelector('button').click());
  expect(onChange).toHaveBeenLastCalledWith({ accentColor: '' });
});

it('explains a choice it had to adjust or cannot save', async () => {
  await render({ style: { highlightColor: '#ffe45c', backgroundColor: '#111827' } });
  expect(row('Acentos').textContent).toContain(COLOR_ISSUES.darkened);
  expect(row('Fondos').querySelector('[role=alert]').textContent).toBe(COLOR_ISSUES['too-dark']);
  expect(row('Botón de compra').textContent).not.toContain('tono');
});

it('moves a band-only color to the category the first time it is changed', async () => {
  await render({ style: {}, bandOnly: '#aa5500' });
  expect(picker('Franja y encabezados').value).toBe('#aa5500');
  expect(row('Franja y encabezados').textContent).toContain('Hoy pinta solo la franja');
  await act(async () => type(picker('Franja y encabezados'), '#5500aa'));
  expect(onBandOnly).toHaveBeenCalledExactlyOnceWith('');
  expect(onChange).toHaveBeenLastCalledWith({ bandColor: '#5500aa' });
  // Back to automatic clears it too.
  onBandOnly.mockClear();
  await act(async () => row('Franja y encabezados').querySelector('button').click());
  expect(onBandOnly).toHaveBeenCalledExactlyOnceWith('');
  expect(onChange).toHaveBeenLastCalledWith({ bandColor: '' });
});
