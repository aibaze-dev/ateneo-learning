import { describe, it, expect } from 'vitest';
import { classicTheme, plainText } from '../shared/classic-design.js';

describe('checkout palette', () => {
  it('upgrades the legacy palette while preserving a personalized brand color', () => {
    expect(classicTheme('#f59e0b')).toEqual(classicTheme());
    expect(classicTheme('invalid')).toEqual(classicTheme());
    expect(classicTheme('#2040a0')).toMatchObject({ '--sales-accent': '#2040a0', '--classic-cta-end': '#2040a0', '--classic-cta-text': '#ffffff' });
    expect(classicTheme('#eeeeee')['--classic-cta-text']).toBe('#111827');
    // A pink button keeps its white label; only a pale one is written in dark ink.
    expect(classicTheme('#ec4899')).toMatchObject({ '--classic-cta-text': '#ffffff', '--classic-btn-text': '#ffffff' });
    expect(classicTheme('#ff69b4')['--classic-cta-text']).toBe('#ffffff');
    expect(classicTheme('#f9a8d4')['--classic-cta-text']).toBe('#111827');
  });
  it('derives every surface, ink and highlight from the chosen color, leaving no default orange behind', () => {
    const blue = classicTheme('#2040a0');
    const orange = /f56b20|ff4d00|ff9e3d|e83a00|ff5c1a|b9380b|ffdc92|ffb648|ffe9a8/i;
    for (const [token, value] of Object.entries(blue)) expect(`${token}: ${value}`).not.toMatch(orange);
    expect(Object.keys(blue)).toEqual(Object.keys(classicTheme()));
    expect(blue['--classic-ink']).toBe('color-mix(in srgb, #2040a0 12%, #141414)');
    expect(blue['--classic-sticky-bg']).toBe('linear-gradient(135deg, #1d3b93, #2040a0)');
    expect(blue['--classic-gold-end']).toBe('#90a0d0');
    expect(blue['--classic-on-gold']).toBe('#111827');
    // The default orange keeps its gold highlights and the blue fixed button.
    expect(classicTheme()).toMatchObject({ '--classic-gold-start': '#ffdc92', '--classic-highlight': '#ffe9a8', '--classic-sticky-text': '#ffffff' });
    expect(classicTheme()['--classic-sticky-bg']).toContain('#2f5bff');
    // A light color gets dark highlights so they stay readable on its banner.
    expect(classicTheme('#ffe45c')).toMatchObject({ '--classic-cta-text': '#111827', '--classic-highlight': '#665b25', '--classic-action': '#736729', '--classic-on-action': '#ffffff' });
    // The offer bar follows the accent until it gets its own color; an invalid one is ignored.
    expect(blue).toMatchObject({ '--classic-bar-mid': '#2040a0', '--classic-bar-text': '#ffffff' });
    expect(classicTheme('#2040a0', { bar: 'red' })).toEqual(blue);
    const purple = classicTheme('#2040a0', { bar: '#7c3aed' });
    expect(purple).toMatchObject({ '--classic-bar-start': '#6931c9', '--classic-bar-mid': '#7c3aed', '--classic-bar-text': '#ffffff', '--sales-accent': '#2040a0', '--classic-cta-end': '#2040a0' });
    expect(classicTheme('#2040a0', { bar: '#fde047' })['--classic-bar-text']).toBe('#111827');
    // So does the hero's button: only its own tokens change.
    expect(blue).toMatchObject({ '--classic-hero-cta-end': '#2040a0', '--classic-hero-cta-edge': blue['--classic-action'] });
    const gold = classicTheme('#2040a0', { heroButton: '#f5c542' });
    expect(gold).toMatchObject({ '--classic-hero-cta-end': '#f5c542', '--classic-hero-cta-text': '#111827', '--classic-cta-end': '#2040a0', '--classic-bar-mid': '#2040a0' });
  });
  it('gives every landing button its own color while icons and badges keep the accent', () => {
    const blue = classicTheme('#2040a0');
    // Without a button color the buttons follow the accent; an invalid one is ignored.
    expect(blue).toMatchObject({ '--classic-btn-start': blue['--classic-cta-start'], '--classic-btn-end': '#2040a0', '--classic-btn-text': '#ffffff' });
    expect(classicTheme('#2040a0', { button: 'green' })).toEqual(blue);
    const green = classicTheme('#2040a0', { button: '#166534' });
    expect(green).toMatchObject({ '--classic-btn-end': '#166534', '--classic-btn-text': '#ffffff', '--classic-cta-end': '#2040a0', '--sales-accent': '#2040a0' });
    // The hero's button and the fixed one follow the buttons; the hero's own color still wins.
    expect(green['--classic-hero-cta-end']).toBe('#166534');
    expect(green['--classic-sticky-bg']).toBe(`linear-gradient(135deg, ${green['--classic-btn-start']}, #166534)`);
    expect(classicTheme('#2040a0', { button: '#166534', heroButton: '#f5c542' })).toMatchObject({ '--classic-hero-cta-end': '#f5c542', '--classic-btn-end': '#166534' });
    // The default orange gives up its blue fixed button once the buttons have a color; a light one gets dark text.
    expect(classicTheme(undefined, { button: '#fde047' })).toMatchObject({ '--classic-btn-text': '#111827', '--classic-sticky-text': '#111827' });
    expect(classicTheme(undefined, { button: '#fde047' })['--classic-sticky-bg']).not.toContain('#2f5bff');
    // Testimonial stars stay yellow with any accent.
    expect(blue['--classic-star']).toBe(classicTheme()['--classic-star']);
  });
  it('removes the highlight marks wherever a title is shown as plain text', () => {
    expect(plainText('Aprendé y *tené el trabajo hecho* en **7 días**')).toBe('Aprendé y tené el trabajo hecho en 7 días');
    expect(plainText('5 * 3 = 15')).toBe('5 * 3 = 15');
    expect(plainText(undefined)).toBe('');
  });
});
