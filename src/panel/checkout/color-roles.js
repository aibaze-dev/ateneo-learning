import { COLOR_LABELS } from '../../../shared/checkout-content.js';

// The colors of a checkout as its editor lists them (COLOR_ROLES of shared/purchase-theme.js):
// what each one paints, in the seller's words, and how the preview points at it.
// - `token`: the tone shown as «Automático» while the seller has not chosen that color. The main
//   color follows no other: left empty it is the default one.
// - `target`: the page of the preview that shows it, opened when the current one does not.
// - `marks`: the elements it paints, outlined while the seller edits it. `inside` draws the
//   outline within the element: a whole page has no room around it.
export const COLOR_ROWS = [
  { role: 'accentColor', token: null, target: 'checkout', marks: [],
    hint: 'La base de la paleta. Todo lo que no personalices abajo sale de este color.' },
  { role: 'buttonColor', token: '--purchase-button', target: 'checkout',
    marks: ['.checkout-pay', ":is(.offer-dialog, .offer-page) [data-slot='button'][data-variant='default']", '.purchase-open', '.wheel-action'],
    hint: 'Los botones que venden («Accede ahora», «Pagar», los de las ofertas) y los de acceso de la página de gracias y de los emails. El texto ajusta su contraste solo.' },
  { role: 'bandColor', token: '--purchase-band', target: 'checkout', inside: true,
    marks: ['.checkout-urgency-bar', '.thanks-hero', '.thanks-strip', '.purchase-masthead', '.celebration-cover'],
    hint: 'La franja «Pago seguro» del checkout y los encabezados de la página de gracias y de los emails.' },
  { role: 'highlightColor', token: '--purchase-action', target: 'checkout',
    marks: ['.checkout-step-number', '.checkout-method-tab', '.checkout-thumb', '.checkout-back', '.checkout-page footer a', '.purchase-eyebrow', '.main-offer > a', '.offer-pitch-benefits li svg', '.offer-pitch .post-price-label', '.post-offer-dialog:not(:has(.offer-intro)) .post-price-label', '.post-payment-loading svg'],
    hint: 'Números de pasos, enlaces, bordes de lo seleccionado y la pestaña activa del formulario de pago.' },
  { role: 'backgroundColor', token: '--purchase-canvas', target: 'checkout', inside: true,
    marks: ['.checkout-main', '.main-offer', '.purchase-pages.purchase-landing'],
    hint: 'El fondo de las páginas, detrás de las tarjetas. Tiene que ser un tono claro: el texto es oscuro.' },
  { role: 'darkColor', token: '--purchase-dark', target: 'post-wheel',
    marks: ['.page-wheel', '.offer-dialog:has(.offer-wheel, .wheel-prize, .offer-intro)', '.main-invitation'],
    hint: 'Las secciones oscuras: la ruleta de descuento y la invitación de las ofertas.' },
].map(row => ({ ...row, label: COLOR_LABELS[row.role] }));

export const colorRow = role => COLOR_ROWS.find(row => row.role === role);

// What the editor says about a choice (themeIssues of shared/purchase-theme.js).
export const COLOR_ISSUES = {
  darkened: 'Es un tono claro: en textos y bordes lo usamos más oscuro para que se lea.',
  'too-dark': 'Elegí un tono más claro. El texto de las páginas es oscuro y sobre este fondo no se leería.',
};

// The rule that outlines, inside the preview, what a color paints.
export function colorFocusCss(role) {
  const row = colorRow(role);
  if (!row?.marks.length) return '';
  const ring = row.inside
    ? 'outline: 3px solid #ffffff !important; outline-offset: -6px !important; box-shadow: inset 0 0 0 9px #111827 !important;'
    : 'outline: 3px solid #ffffff !important; outline-offset: 2px !important; box-shadow: 0 0 0 7px #111827 !important;';
  return `:is(${row.marks.join(', ')}) { ${ring} }`;
}
