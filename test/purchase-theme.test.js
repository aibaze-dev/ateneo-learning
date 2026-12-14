import { describe, it, expect } from 'vitest';
import { purchaseTheme, DEFAULT_ACCENT } from '../shared/purchase-theme.js';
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
    expect(blue['--purchase-ink']).toBe('color-mix(in srgb, #2040a0 12%, #141414)');
    expect(blue['--purchase-cta-start']).toBe('#1d3b93');
    // The default orange keeps its hand-tuned tones.
    expect(purchaseTheme()['--purchase-action']).toBe('#b9380b');
    // A light color gets a dark action color so links and edges stay readable on white.
    expect(purchaseTheme('#ffe45c')).toMatchObject({ '--purchase-cta-text': '#111827', '--purchase-action': '#736729', '--purchase-on-action': '#ffffff' });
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
