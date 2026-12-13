import { describe, it, expect } from 'vitest';
import { classicTheme } from '../shared/classic-design.js';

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
});
