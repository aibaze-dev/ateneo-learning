import brand from '../src/config/brandData.json';
import { HEX_COLOR } from './limits.js';

// The palette of the purchase pages (checkout, /oferta, /post-purchase, their popups) and of the
// purchase emails. It starts from one color: the checkout's own, or the default of the brand
// config (`checkoutColor`), the only place that names it. A seller may also choose the color of
// each category below; one left empty comes from the main color, as all of them did before.
const TUNED_ACCENT = '#f56b20';
export const DEFAULT_ACCENT = HEX_COLOR.test(brand.checkoutColor ?? '') ? brand.checkoutColor.toLowerCase() : TUNED_ACCENT;

// What `purchaseStyle` holds, in the order the editor lists it. `accentColor` is the main color.
export const COLOR_ROLES = ['accentColor', 'buttonColor', 'bandColor', 'highlightColor', 'backgroundColor', 'darkColor'];

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = values => '#' + values.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
function luminance(hex) {
  const [r, g, b] = channels(hex).map(channel => channel / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// WCAG contrast of two colors, from 1 to 21.
export function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
export const readableOn = hex => luminance(hex) > 0.179 ? '#111827' : '#ffffff';
// The better of the two inks on a color a seller chose: never under 4.5:1.
const bestInk = hex => contrast('#ffffff', hex) >= contrast('#111827', hex) ? '#ffffff' : '#111827';
// Button labels are large and bold: white stays while it keeps a 3:1 contrast, so a pink or
// a sky blue button is not written in black. Only a pale color takes the dark ink.
export const buttonInk = hex => 1.05 / (luminance(hex) + 0.05) >= 3 ? '#ffffff' : '#111827';

// Darker versions of one color and blends of two, as hex so their contrast can be measured and
// an email can use them. `mix` gives what CSS color-mix(in srgb, color percent%, base) does.
const shade = (hex, factor) => toHex(channels(hex).map(channel => channel * factor));
const mix = (color, percent, base) => {
  const under = channels(base);
  return toHex(channels(color).map((channel, i) => (channel * percent + under[i] * (100 - percent)) / 100));
};
// Text and edges in a color: a light one is darkened until it reads on white.
const strong = color => readableOn(shade(color, .78)) === '#ffffff';
const actionOf = color => strong(color) ? shade(color, .78) : shade(color, .45);
// The same text on a surface a seller chose: darkened further only while it reads worse than 4.5:1.
function readable(color, surface) {
  let result = color;
  for (let step = 0; step < 12 && contrast(result, surface) < 4.5; step++) result = mix('#141414', 18, result);
  return result;
}

// A page background has dark text on it: only a light tone is accepted (cleanCheckout).
const LIGHT_BACKGROUND = 0.55;
export const isLightBackground = hex => luminance(hex) >= LIGHT_BACKGROUND;

// The colors of a checkout: every category as a lower-case hex or '', and the main color always
// set. `value` is what a checkout saves (`purchaseStyle`), or just its main color.
export function purchaseColors(value) {
  const source = typeof value === 'string' ? { accentColor: value } : value ?? {};
  const colors = Object.fromEntries(COLOR_ROLES.map(role => [role, HEX_COLOR.test(source[role] || '') ? source[role].toLowerCase() : '']));
  colors.accentColor ||= DEFAULT_ACCENT;
  return colors;
}

// The colors of a purchase presentation (purchasePresentation), for purchaseTheme(). One built
// before the categories existed only has its main color.
export const presentationColors = presentation => presentation?.colors ?? presentation?.accentColor;

// What the editor tells the seller about a choice: the color had to be darkened to be read
// (`darkened`), or it cannot be saved as it is (`too-dark`).
export function themeIssues(value) {
  const colors = purchaseColors(value);
  const issues = [];
  if (colors.highlightColor && !strong(colors.highlightColor)) issues.push({ role: 'highlightColor', issue: 'darkened' });
  if (colors.backgroundColor && !isLightBackground(colors.backgroundColor)) issues.push({ role: 'backgroundColor', issue: 'too-dark' });
  return issues;
}

// Every token is a hex, resolved here: the pages take them as CSS variables and the emails read
// the same ones. With only a main color the result is the palette every checkout had.
export function purchaseTheme(value) {
  const colors = purchaseColors(value);
  const accent = colors.accentColor;
  // The hand-tuned tones belong to this exact orange, and only to a category that follows it.
  const tuned = accent === TUNED_ACCENT;
  const mainAction = tuned ? '#b9380b' : actionOf(accent);

  // Buttons that sell: the gradient of the offers and the flat one of the checkout.
  const button = colors.buttonColor || accent;
  const tunedButton = tuned && !colors.buttonColor;
  const ctaStart = tunedButton ? '#ff4d00' : shade(button, .92);
  const ctaEnd = tunedButton ? '#ff9e3d' : button;
  const ctaText = tunedButton ? '#ffffff' : buttonInk(ctaStart);

  // The secure-payment band of the checkout and the headers of the pages and emails after it.
  const band = colors.bandColor || accent;
  const tunedBand = tuned && !colors.bandColor;
  const bannerDeep = tunedBand ? '#ff4d00' : shade(band, .92);

  // Light surfaces, from paper to the borders of selected cards. A chosen background is the paper.
  const paper = colors.backgroundColor || mix(accent, 4, '#ffffff');
  const surface = percent => colors.backgroundColor ? mix(accent, percent * .8, paper) : mix(accent, percent, '#ffffff');

  // Behind the cards of the checkout: a neutral grey, or the chosen background.
  const canvas = colors.backgroundColor || '#f1f3f5';

  // Accents: text and edges in color. One the seller chose, or over a background they chose, is
  // darkened until it reads on the page as well as on the white cards.
  const highlight = colors.highlightColor || accent;
  const tunedHighlight = tuned && !colors.highlightColor;
  const plainAction = tunedHighlight ? '#b9380b' : actionOf(highlight);
  const action = colors.highlightColor || colors.backgroundColor ? readable(readable(plainAction, paper), canvas) : plainAction;
  const muted = mix(accent, 10, '#707070');

  // Dark sections (the wheel, the offer dialogs) and what is written on them.
  const dark = colors.darkColor || accent;
  const tunedDark = tuned && !colors.darkColor;
  const ownOfferButtons = Boolean(colors.buttonColor || colors.darkColor);

  return {
    '--purchase-accent': highlight,
    '--purchase-action': action, '--purchase-on-action': readableOn(action),
    // Step numbers keep the green of «included» until the seller chooses the accents.
    '--purchase-step': colors.highlightColor ? action : '#07803b', '--purchase-on-step': colors.highlightColor ? readableOn(action) : '#ffffff',
    '--purchase-cta-start': ctaStart, '--purchase-cta-end': ctaEnd, '--purchase-cta-text': ctaText, '--purchase-cta-glow': button,
    // The buttons of the dark sections wear the wheel's own gradient (post-purchase.css) while
    // everything follows the main color. Once the seller chooses the buttons, or a color for the
    // dark sections that a button would fade into, they are buttons like the rest.
    '--offer-cta': ownOfferButtons ? `linear-gradient(115deg, ${ctaStart}, ${ctaEnd})` : 'initial', '--offer-cta-text': ownOfferButtons ? ctaText : 'initial',
    '--purchase-button': colors.buttonColor || mainAction, '--purchase-on-button': colors.buttonColor ? buttonInk(button) : readableOn(mainAction),
    '--purchase-band': colors.bandColor || mainAction, '--purchase-on-band': colors.bandColor ? bestInk(band) : readableOn(mainAction),
    '--purchase-banner-deep': bannerDeep, '--purchase-banner-start': tunedBand ? '#e83a00' : shade(band, .85),
    '--purchase-banner-mid': tunedBand ? '#ff5c1a' : band, '--purchase-banner-end': tunedBand ? '#ff9e3d' : band,
    '--purchase-on-banner': tunedBand ? '#ffffff' : buttonInk(bannerDeep),
    // Text and rules: neutral greys carrying a little of the main color.
    '--purchase-ink': mix(accent, 12, '#141414'), '--purchase-muted': colors.backgroundColor ? readable(muted, paper) : muted,
    '--purchase-faint': mix(accent, 10, '#a0a0a0'), '--purchase-line': colors.backgroundColor ? mix('#141414', 9, paper) : mix(accent, 12, '#f0f0f0'),
    '--purchase-paper': paper, '--purchase-cream': surface(9), '--purchase-peach': surface(20), '--purchase-edge': surface(35),
    '--purchase-canvas': canvas,
    '--purchase-dark': dark, '--purchase-dark-action': tunedDark ? '#b9380b' : actionOf(dark), '--wheel-hue-shift': tunedDark ? '-30' : '48',
    '--purchase-night-2': mix(dark, 15, '#0a0a0a'), '--purchase-deep': mix(dark, 55, '#0a0a0a'), '--purchase-on-night': mix(dark, 14, '#ececec'),
  };
}
