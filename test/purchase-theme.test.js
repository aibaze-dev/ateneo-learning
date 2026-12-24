import { describe, it, expect } from 'vitest';
import { purchaseTheme, purchaseColors, themeIssues, contrast, isLightBackground, presentationColors, COLOR_ROLES, DEFAULT_ACCENT } from '../shared/purchase-theme.js';
import brand from '../src/config/brandData.json';
import { stripeAppearance } from '../src/storefront/CheckoutPayment.jsx';
import { readFileSync } from 'node:fs';

describe('checkout palette', () => {
  it('takes the default color for a missing or invalid one, and paints any other as chosen', () => {
    expect(purchaseTheme('invalid')).toEqual(purchaseTheme());
    expect(purchaseTheme('#f59e0b')['--purchase-accent']).toBe('#f59e0b');
    expect(purchaseTheme('#2040a0')).toMatchObject({ '--purchase-accent': '#2040a0', '--purchase-cta-end': '#2040a0', '--purchase-cta-text': '#ffffff' });
    expect(purchaseTheme('#eeeeee')['--purchase-cta-text']).toBe('#111827');
    // A pink button keeps its white label; only a pale one is written in dark ink.
    expect(purchaseTheme('#ec4899')['--purchase-cta-text']).toBe('#ffffff');
    expect(purchaseTheme('#ff69b4')['--purchase-cta-text']).toBe('#ffffff');
    expect(purchaseTheme('#f9a8d4')['--purchase-cta-text']).toBe('#111827');
  });
  it('derives every surface, ink and highlight from the chosen color, leaving no default orange behind', () => {
    const blue = purchaseTheme('#2040a0');
    const orange = /f56b20|ff4d00|ff9e3d|e83a00|ff5c1a|b9380b/i;
    for (const [token, value] of Object.entries(blue)) expect(`${token}: ${value}`).not.toMatch(orange);
    expect(Object.keys(blue)).toEqual(Object.keys(purchaseTheme()));
    // Every tone is a hex: what color-mix(in srgb, #2040a0 12%, #141414) paints.
    expect(blue['--purchase-ink']).toBe('#151925');
    for (const [token, value] of Object.entries(blue)) if (token.startsWith('--purchase-')) expect(`${token}: ${value}`).toMatch(/: #[0-9a-f]{6}$/);
    expect(blue['--purchase-cta-start']).toBe('#1d3b93');
    // The default orange keeps its hand-tuned tones.
    expect(purchaseTheme()['--purchase-action']).toBe('#b9380b');
    // A light color gets a dark action color so links and edges stay readable on white.
    expect(purchaseTheme('#ffe45c')).toMatchObject({ '--purchase-cta-text': '#111827', '--purchase-action': '#736729', '--purchase-on-action': '#ffffff' });
  });
  // What each tone was while one color painted everything, with CSS color-mix written out.
  function before(accent) {
    const tuned = accent === '#f56b20';
    const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const hex = values => '#' + values.map(value => Math.round(value).toString(16).padStart(2, '0')).join('');
    const shade = factor => hex(rgb(accent).map(value => value * factor));
    const mix = (percent, base) => hex(rgb(accent).map((value, i) => (value * percent + rgb(base)[i] * (100 - percent)) / 100));
    const luminance = color => { const [r, g, b] = rgb(color).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const readableOn = color => luminance(color) > 0.179 ? '#111827' : '#ffffff';
    const action = tuned ? '#b9380b' : readableOn(shade(.78)) === '#ffffff' ? shade(.78) : shade(.45);
    const ctaStart = tuned ? '#ff4d00' : shade(.92);
    return {
      '--purchase-accent': accent, '--wheel-hue-shift': tuned ? '-30' : '48', '--purchase-action': action, '--purchase-on-action': readableOn(action),
      '--purchase-cta-start': ctaStart, '--purchase-cta-end': tuned ? '#ff9e3d' : accent, '--purchase-cta-text': tuned ? '#ffffff' : 1.05 / (luminance(ctaStart) + 0.05) >= 3 ? '#ffffff' : '#111827',
      '--purchase-banner-start': tuned ? '#e83a00' : shade(.85), '--purchase-banner-mid': tuned ? '#ff5c1a' : accent,
      '--purchase-ink': mix(12, '#141414'), '--purchase-muted': mix(10, '#707070'), '--purchase-faint': mix(10, '#a0a0a0'), '--purchase-line': mix(12, '#f0f0f0'),
      '--purchase-paper': mix(4, '#ffffff'), '--purchase-cream': mix(9, '#ffffff'), '--purchase-peach': mix(20, '#ffffff'), '--purchase-edge': mix(35, '#ffffff'),
      '--purchase-night-2': mix(15, '#0a0a0a'), '--purchase-deep': mix(55, '#0a0a0a'), '--purchase-on-night': mix(14, '#ececec'),
    };
  }
  it.each([DEFAULT_ACCENT, '#2040a0', '#16a34a', '#ffe45c', '#ec4899', '#111111', '#ffffff'])('paints a checkout with only its main color (%s) exactly as before the categories', accent => {
    const theme = purchaseTheme(accent);
    const old = before(accent);
    expect(theme).toMatchObject(old);
    // Each new tone starts where the page took it from: the band and the pay button of the checkout
    // were the action color, the headers ended in the button's tones, the wheel followed the accent.
    expect(theme).toMatchObject({
      '--purchase-band': old['--purchase-action'], '--purchase-on-band': old['--purchase-on-action'],
      '--purchase-button': old['--purchase-action'], '--purchase-on-button': old['--purchase-on-action'],
      '--purchase-banner-deep': old['--purchase-cta-start'], '--purchase-banner-end': old['--purchase-cta-end'], '--purchase-on-banner': old['--purchase-cta-text'],
      '--purchase-cta-glow': accent, '--purchase-dark': accent, '--purchase-dark-action': old['--purchase-action'],
      '--purchase-step': '#07803b', '--purchase-on-step': '#ffffff', '--purchase-canvas': '#f1f3f5',
      // The buttons of the dark sections keep the wheel's gradient: no value of their own.
      '--offer-cta': 'initial', '--offer-cta-text': 'initial',
    });
    // The same whether the checkout saved just that color or every category empty.
    expect(purchaseTheme({ accentColor: accent, buttonColor: '', bandColor: '' })).toEqual(theme);
  });

  const CATEGORY_TOKENS = {
    buttonColor: ['cta-start', 'cta-end', 'cta-text', 'cta-glow', 'button', 'on-button', '--offer-cta', '--offer-cta-text'],
    bandColor: ['band', 'on-band', 'banner-deep', 'banner-start', 'banner-mid', 'banner-end', 'on-banner'],
    highlightColor: ['accent', 'action', 'on-action', 'step', 'on-step'],
    backgroundColor: ['paper', 'cream', 'peach', 'edge', 'line', 'canvas', 'muted', 'action', 'on-action'],
    darkColor: ['dark', 'dark-action', 'night-2', 'deep', 'on-night', '--offer-cta', '--offer-cta-text'],
  };
  it.each(Object.keys(CATEGORY_TOKENS))('lets a seller choose %s without moving any other category', role => {
    expect(COLOR_ROLES).toContain(role);
    for (const accent of [DEFAULT_ACCENT, '#2040a0']) {
      const base = purchaseTheme(accent);
      const chosen = role === 'backgroundColor' ? '#f3ead7' : '#0b7a75';
      const theme = purchaseTheme({ accentColor: accent, [role]: chosen });
      const moved = Object.keys(theme).filter(token => theme[token] !== base[token]).map(token => token.replace('--purchase-', ''));
      const allowed = [...CATEGORY_TOKENS[role], ...(role === 'darkColor' ? ['--wheel-hue-shift'] : [])];
      expect(moved.filter(token => !allowed.includes(token))).toEqual([]);
      expect(moved.length).toBeGreaterThan(2);
    }
    expect(purchaseTheme({ buttonColor: '#0b7a75' })).toMatchObject({ '--purchase-button': '#0b7a75', '--purchase-cta-end': '#0b7a75', '--purchase-accent': DEFAULT_ACCENT });
    expect(purchaseTheme({ bandColor: '#0B7A75' })['--purchase-band']).toBe('#0b7a75');
    // A button of the dark sections is a button: it takes the color of the buttons, never a dull
    // tone of the dark color. With its own dark color and no button color, it takes the main one.
    expect(purchaseTheme({ accentColor: '#2040a0', buttonColor: '#d9480f', darkColor: '#102040' })).toMatchObject({ '--offer-cta': 'linear-gradient(115deg, #c8420e, #d9480f)', '--offer-cta-text': '#ffffff' });
    expect(purchaseTheme({ accentColor: '#2040a0', darkColor: '#102040' })['--offer-cta']).toBe('linear-gradient(115deg, #1d3b93, #2040a0)');
    expect(purchaseTheme({ accentColor: '#2040a0', bandColor: '#0b7a75' })['--offer-cta']).toBe('initial');
    expect(purchaseTheme({ backgroundColor: '#f3ead7' })).toMatchObject({ '--purchase-paper': '#f3ead7', '--purchase-canvas': '#f3ead7' });
  });

  it('keeps every text readable whatever the seller chooses', () => {
    const picks = ['#000000', '#111827', '#2040a0', '#0b7a75', '#16a34a', '#f56b20', '#ec4899', '#ff69b4', '#f9a8d4', '#ffe45c', '#7dd3fc', '#bfbfbf', '#ffffff'];
    const backgrounds = ['', '#ffffff', '#f3ead7', '#e8f1ff', '#d9d2c5', '#c9c9c9'];
    for (const accentColor of picks) for (const pick of picks) for (const backgroundColor of backgrounds) {
      const style = { accentColor, buttonColor: pick, bandColor: pick, highlightColor: pick, darkColor: pick, backgroundColor };
      const t = purchaseTheme(style);
      const label = JSON.stringify(style);
      const reads = (ink, surface, least) => expect(contrast(t[`--purchase-${ink}`], surface.startsWith('#') ? surface : t[`--purchase-${surface}`]), `${ink} on ${surface} ${label}`).toBeGreaterThanOrEqual(least);
      // Body text and links in the chosen accent, on the page and on its white cards.
      for (const surface of ['paper', 'canvas', '#ffffff']) { reads('ink', surface, 7); reads('action', surface, 4.5); }
      // Secondary text keeps its grey; on a background the seller chose it is darkened to be read.
      if (backgroundColor) { reads('muted', 'paper', 4.5); reads('muted', 'canvas', 4.5); }
      reads('on-action', 'action', 4.5); reads('on-step', 'step', 4.5); reads('on-band', 'band', 4.5);
      // Large bold labels: the buttons and the headers.
      reads('on-button', 'button', 3); reads('cta-text', 'cta-start', 3); reads('on-banner', 'banner-deep', 3);
      reads('on-night', 'night-2', 7);
    }
  });

  it('tells the editor what it did with a choice, and refuses only a dark page background', () => {
    expect(themeIssues('#2040a0')).toEqual([]);
    expect(themeIssues({ highlightColor: '#ffe45c' })).toEqual([{ role: 'highlightColor', issue: 'darkened' }]);
    expect(themeIssues({ highlightColor: '#2040a0', backgroundColor: '#1f2937' })).toEqual([{ role: 'backgroundColor', issue: 'too-dark' }]);
    expect(['#ffffff', '#f3ead7', '#c9c9c9'].map(isLightBackground)).toEqual([true, true, true]);
    expect(['#808080', '#f56b20', '#111827'].map(isLightBackground)).toEqual([false, false, false]);
    // What is not a hex is left out; the main color always has a value.
    expect(purchaseColors({ accentColor: 'red', buttonColor: '#ABCDEF', bandColor: 7 })).toEqual({ accentColor: DEFAULT_ACCENT, buttonColor: '#abcdef', bandColor: '', highlightColor: '', backgroundColor: '', darkColor: '' });
    expect(presentationColors({ accentColor: '#2040a0' })).toBe('#2040a0');
    expect(presentationColors({ accentColor: '#2040a0', colors: { accentColor: '#2040a0', buttonColor: '#0b7a75' } })).toEqual({ accentColor: '#2040a0', buttonColor: '#0b7a75' });
  });

  it('names the default color once, in the brand config', () => {
    expect(DEFAULT_ACCENT).toBe(brand.checkoutColor);
    expect(purchaseTheme()['--purchase-accent']).toBe(brand.checkoutColor);
  });
  it('paints Stripe\'s form and the checkout\'s own controls with the checkout\'s color', () => {
    expect(stripeAppearance('#2040a0').variables.colorPrimary).toBe(purchaseTheme('#2040a0')['--purchase-action']);
    expect(stripeAppearance().variables.colorPrimary).toBe(purchaseTheme()['--purchase-action']);
    // The same object for the same color: the provider must not see a new appearance per render.
    expect(stripeAppearance('#2040a0')).toBe(stripeAppearance('#2040a0'));
    const css = ['../src/theme.css', '../src/storefront/checkout.css'].map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
    const checkout = css.split('\n').filter(line => line.includes('checkout-pay') || line.includes('checkout-extra-button {') || line.includes('checkout-legal a'));
    expect(checkout.join('\n')).not.toMatch(/blue|#0[67][0-9a-f]{4}\b/i);
    expect(css).not.toContain('--checkout-blue');
  });
});
