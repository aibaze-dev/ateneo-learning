import brand from '../src/config/brandData.json';

// The palette of the purchase pages (checkout, /oferta, /gracias, their popups) and of the
// purchase emails. It is built from one color: the checkout's own, or the default of the brand
// config (`checkoutColor`), the only place that names it.
const TUNED_ACCENT = '#f56b20';
export const CLASSIC_ACCENT = /^#[0-9a-f]{6}$/i.test(brand.checkoutColor ?? '') ? brand.checkoutColor.toLowerCase() : TUNED_ACCENT;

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

const HEX = /^#[0-9a-f]{6}$/i;
// Darker and lighter versions of one color, as hex so their contrast can be measured.
function tones(color) {
  const channels = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const hex = values => '#' + values.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
  return { shade: factor => hex(channels.map(channel => channel * factor)), tint: weight => hex(channels.map(channel => 255 - (255 - channel) * weight)) };
}
// Every surface, ink and shadow is a mix of the chosen color, so no page keeps the default orange.
export function classicTheme(value) {
  const accent = HEX.test(value || '') ? value : CLASSIC_ACCENT;
  // The hand-tuned tones below belong to this exact orange: another default is mixed like any color.
  const standard = accent.toLowerCase() === TUNED_ACCENT;
  const { shade, tint } = tones(accent);
  const mix = (percent, base, color = accent) => `color-mix(in srgb, ${color} ${percent}%, ${base})`;
  // Text and edges in the accent; a light accent is darkened until it reads on white.
  const action = standard ? '#b9380b' : readableOn(shade(.78)) === '#ffffff' ? shade(.78) : shade(.45);
  const ctaStart = standard ? '#ff4d00' : shade(.92);
  const ctaEnd = standard ? '#ff9e3d' : accent;
  return {
    '--sales-accent': accent, '--sales-on-accent': readableOn(accent),
    '--classic-action': action, '--classic-on-action': readableOn(action),
    '--classic-cta-start': ctaStart, '--classic-cta-end': ctaEnd, '--classic-cta-text': standard ? '#ffffff' : buttonInk(ctaStart),
    '--classic-banner-start': standard ? '#e83a00' : shade(.85), '--classic-banner-mid': standard ? '#ff5c1a' : accent,
    // Text and rules: neutral greys carrying a little of the accent.
    '--classic-ink': mix(12, '#141414'), '--classic-muted': mix(10, '#707070'), '--classic-faint': mix(10, '#a0a0a0'),
    '--classic-line': mix(12, '#f0f0f0'),
    // Light surfaces, from paper to the borders of selected cards.
    '--classic-paper': mix(4, '#fff'), '--classic-cream': mix(9, '#fff'), '--classic-peach': mix(20, '#fff'), '--classic-edge': mix(35, '#fff'),
    // Dark sections and what is written on them.
    '--classic-night': mix(9, '#080808'), '--classic-night-2': mix(15, '#0a0a0a'), '--classic-night-3': mix(20, '#0c0c0c'), '--classic-deep': mix(55, '#0a0a0a'),
    '--classic-night-edge': mix(40, '#0a0a0a'), '--classic-night-line': mix(55, '#2a2a2a'), '--classic-night-accent': mix(50, '#fff'), '--classic-on-night': mix(14, '#ececec'),
    // Highlights: gold with the default orange, a tint of the accent with any other color.
    '--classic-gold-start': standard ? '#ffdc92' : tint(.3), '--classic-on-gold': standard ? '#4a2a05' : readableOn(tint(.5)),
  };
}
