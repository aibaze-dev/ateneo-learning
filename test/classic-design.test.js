import { describe, it, expect } from 'vitest';
import { classicTheme, CLASSIC_ACCENT } from '../shared/classic-design.js';
import brand from '../src/config/brandData.json';
import { stripeAppearance } from '../src/storefront/CheckoutPayment.jsx';
import { readFileSync } from 'node:fs';

describe('checkout palette', () => {
  it('takes the default color for a missing or invalid one, and paints any other as chosen', () => {
    expect(classicTheme('invalid')).toEqual(classicTheme());
    expect(classicTheme('#f59e0b')['--sales-accent']).toBe('#f59e0b');
    expect(classicTheme('#2040a0')).toMatchObject({ '--sales-accent': '#2040a0', '--classic-cta-end': '#2040a0', '--classic-cta-text': '#ffffff' });
    expect(classicTheme('#eeeeee')['--classic-cta-text']).toBe('#111827');
    // A pink button keeps its white label; only a pale one is written in dark ink.
    expect(classicTheme('#ec4899')['--classic-cta-text']).toBe('#ffffff');
    expect(classicTheme('#ff69b4')['--classic-cta-text']).toBe('#ffffff');
    expect(classicTheme('#f9a8d4')['--classic-cta-text']).toBe('#111827');
  });
  it('derives every surface, ink and highlight from the chosen color, leaving no default orange behind', () => {
    const blue = classicTheme('#2040a0');
    const orange = /f56b20|ff4d00|ff9e3d|e83a00|ff5c1a|b9380b|ffdc92/i;
    for (const [token, value] of Object.entries(blue)) expect(`${token}: ${value}`).not.toMatch(orange);
    expect(Object.keys(blue)).toEqual(Object.keys(classicTheme()));
    expect(blue['--classic-ink']).toBe('color-mix(in srgb, #2040a0 12%, #141414)');
    expect(blue['--classic-cta-start']).toBe('#1d3b93');
    expect(blue['--classic-on-gold']).toBe('#111827');
    // The default orange keeps its gold highlight.
    expect(classicTheme()['--classic-gold-start']).toBe('#ffdc92');
    // A light color gets a dark action color so links and edges stay readable on white.
    expect(classicTheme('#ffe45c')).toMatchObject({ '--classic-cta-text': '#111827', '--classic-action': '#736729', '--classic-on-action': '#ffffff' });
  });
  it('names the default color once, in the brand config', () => {
    expect(CLASSIC_ACCENT).toBe(brand.checkoutColor);
    expect(classicTheme()['--sales-accent']).toBe(brand.checkoutColor);
  });
  it('paints Stripe\'s form and the checkout\'s own controls with the checkout\'s color', () => {
    expect(stripeAppearance('#2040a0').variables.colorPrimary).toBe(classicTheme('#2040a0')['--classic-action']);
    expect(stripeAppearance().variables.colorPrimary).toBe(classicTheme()['--classic-action']);
    // The same object for the same color: the provider must not see a new appearance per render.
    expect(stripeAppearance('#2040a0')).toBe(stripeAppearance('#2040a0'));
    const css = ['../src/theme.css', '../src/styles.css'].map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
    const checkout = css.split('\n').filter(line => line.includes('checkout-pay') || line.includes('checkout-extra-button {') || line.includes('checkout-legal a'));
    expect(checkout.join('\n')).not.toMatch(/blue|#0[67][0-9a-f]{4}\b/i);
    expect(css).not.toContain('--checkout-blue');
  });
});
