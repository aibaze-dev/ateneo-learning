import brand from '../src/config/brandData.json';
import { HEX_COLOR } from './limits.js';

// The palette of the purchase pages (checkout, /oferta, /post-purchase, their popups) and of the
// purchase emails. It is built from one color: the checkout's own, or the default of the brand
// config (`checkoutColor`), the only place that names it.
const TUNED_ACCENT = '#f56b20';
export const DEFAULT_ACCENT = HEX_COLOR.test(brand.checkoutColor ?? '') ? brand.checkoutColor.toLowerCase() : TUNED_ACCENT;

export function readableOn(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#111827' : '#ffffff';
}
// Button labels are large and bold: white stays while it keeps a 3:1 contrast, so a pink or
// a sky blue button is not written in black. Only a pale color takes the dark ink.
export function buttonInk(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 3 ? '#ffffff' : '#111827';
}

// Darker versions of one color, as hex so their contrast can be measured.
function tones(color) {
  const channels = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const hex = values => '#' + values.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
  return { shade: factor => hex(channels.map(channel => channel * factor)) };
}
// Every surface, ink and shadow is a mix of the chosen color, so no page keeps the default orange.
export function purchaseTheme(value) {
  const accent = HEX_COLOR.test(value || '') ? value : DEFAULT_ACCENT;
  // The hand-tuned tones below belong to this exact orange: another default is mixed like any color.
  const standard = accent.toLowerCase() === TUNED_ACCENT;
  const { shade } = tones(accent);
  const mix = (percent, base, color = accent) => `color-mix(in srgb, ${color} ${percent}%, ${base})`;
  // Text and edges in the accent; a light accent is darkened until it reads on white.
  const action = standard ? '#b9380b' : readableOn(shade(.78)) === '#ffffff' ? shade(.78) : shade(.45);
  const ctaStart = standard ? '#ff4d00' : shade(.92);
  const ctaEnd = standard ? '#ff9e3d' : accent;
  return {
    '--purchase-accent': accent,
    '--wheel-hue-shift': standard ? '-30' : '48',
    '--purchase-action': action, '--purchase-on-action': readableOn(action),
    '--purchase-cta-start': ctaStart, '--purchase-cta-end': ctaEnd, '--purchase-cta-text': standard ? '#ffffff' : buttonInk(ctaStart),
    '--purchase-banner-start': standard ? '#e83a00' : shade(.85), '--purchase-banner-mid': standard ? '#ff5c1a' : accent,
    // Text and rules: neutral greys carrying a little of the accent.
    '--purchase-ink': mix(12, '#141414'), '--purchase-muted': mix(10, '#707070'), '--purchase-faint': mix(10, '#a0a0a0'),
    '--purchase-line': mix(12, '#f0f0f0'),
    // Light surfaces, from paper to the borders of selected cards.
    '--purchase-paper': mix(4, '#fff'), '--purchase-cream': mix(9, '#fff'), '--purchase-peach': mix(20, '#fff'), '--purchase-edge': mix(35, '#fff'),
    // Dark sections and what is written on them.
    '--purchase-night-2': mix(15, '#0a0a0a'), '--purchase-deep': mix(55, '#0a0a0a'), '--purchase-on-night': mix(14, '#ececec'),
  };
}
