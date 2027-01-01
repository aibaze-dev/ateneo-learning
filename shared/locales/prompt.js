// The prompt the panel's «Idiomas» page hands the seller to paste into Claude Code: everything
// needed to add a store language, built from the code so it never lags behind it. Adding a
// language is a change to the repository, so the page does not do it: it writes this.
import { ENGLISH, LOCALES } from './index.js';
import { TEXT_COUNT } from './status.js';

// What each section of a language file is for, as the prompt tells it. A section without a
// line here is still listed, by its name.
const SECTION_NOTES = {
  storefront: 'páginas de carga, de error y no disponible, y nombres para lectores de pantalla',
  post: '/post-purchase, email de compra y formulario de soporte',
  spamNotice: 'aviso de revisar spam en /post-purchase',
  supportChat: 'chat de soporte del comprador',
  supportReply: 'email que responde un mensaje de soporte',
  recovery: 'email de recuperación de un checkout sin terminar',
  finalDiscount: 'texto del descuento final',
  quiz: 'textos fijos del quiz; `errors` va en el mismo orden que en inglés',
  notice: 'aviso de compra de ejemplo',
  paymentPreview: 'vista previa del pago en el editor: tarjeta, número, vencimiento, código y cómo se escribe el vencimiento',
  checkout: 'checkout y su pop-up de salida',
  backPopup: 'pop-ups de descuento y página /oferta',
  wheel: 'ruleta de descuento de la oferta post-compra',
  offerEmail: 'emails de las 24 y 48 h a quien no tomó la oferta post-compra, y la página para darse de baja',
  sections: 'títulos con los que nace la oferta post-compra y etiqueta del contador del checkout',
  appCheckout: 'página de pago de una compra hecha desde la app de la oferta, y su retorno',
};
const count = value => typeof value === 'string' ? 1 : value && typeof value === 'object' ? Object.values(value).reduce((total, item) => total + count(item), 0) : 0;
// Every section a language has to write, with how many texts it holds.
export const TEXT_SECTIONS = Object.keys(ENGLISH).filter(name => name !== 'meta').map(name => ({ name, texts: count(ENGLISH[name]), note: SECTION_NOTES[name] ?? '' }));

export const ADDRESS_FORMS = { informal: 'informal (tuteo)', formal: 'formal (usted)' };
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

// What is wrong with the form, field by field; an empty object when the prompt can be built.
export function newLanguageErrors({ name, code }) {
  const errors = {};
  if (!clean(name)) errors.name = 'Escribí el nombre del idioma.';
  const value = clean(code).toLowerCase();
  if (!/^[a-z]{2}$/.test(value)) errors.code = 'Usá el código de dos letras del idioma (ISO 639-1), por ejemplo «fr».';
  else if (Object.hasOwn(LOCALES, value)) errors.code = `«${value}» ya es un idioma de tienda (${LOCALES[value].meta.name.toLowerCase()}).`;
  return errors;
}

export function addLanguagePrompt(input) {
  const name = clean(input.name), code = clean(input.code).toLowerCase();
  const variant = clean(input.variant), notes = clean(input.notes);
  const address = ADDRESS_FORMS[input.address] ?? ADDRESS_FORMS.informal;
  return `Agregá el idioma ${name} (código \`${code}\`) como idioma de tienda en este repositorio.

Datos del idioma
- Nombre en español: ${name}
- Código del idioma de tienda (ISO 639-1) ${code}
- País o variante: ${variant || 'la más usada en comercio electrónico; decime cuál elegís'}
- Trato al lector: ${address}${notes ? `\n- Notas: ${notes}` : ''}

Qué hacer
1. Leé «Agregar un idioma de tienda» en README.md y el encabezado de \`shared/locales/index.js\`.
2. Creá \`shared/locales/${code}.js\` con la misma estructura que \`shared/locales/en.js\`: las mismas secciones, en el mismo orden, con las mismas claves. Empezá con un comentario que diga la variante, el trato y las reglas de gramática que seguiste.
3. Completá \`meta\`: \`name\` (en español), \`flag\`, \`nativeName\`, \`locale\` (BCP 47), \`variant\` (variante y trato, en español, como lo lee el prompt del traductor), \`translationNote\` si el idioma tiene una regla que el traductor no puede adivinar, \`claimTerms\` (las palabras con las que el idioma nombra lo que un email de venta generado no puede decir: gratis, garantía, descuento, por ciento, ruleta, testimonio, cura, pago rechazado y reembolso; un \`*\` al final marca una raíz y a los dos lados una parte de un compuesto; dejá afuera las que también son palabras comunes), y \`noticeRegion\` con \`code\`, \`label\`, 12 nombres de persona y 12 ciudades reales de donde se habla.
4. Registralo en \`LOCALES\` de \`shared/locales/index.js\` (import y entrada). El idioma de pago se verifica por separado.
5. Traducí las ${TEXT_SECTIONS.length} secciones de textos (${TEXT_COUNT} textos):
${TEXT_SECTIONS.map(({ name: section, texts, note }) => `   - \`${section}\` (${texts})${note ? `: ${note}` : ''}`).join('\n')}

Reglas de traducción
- Conservá exactamente los marcadores entre llaves ({nombre}, {producto}, {importe}, {cantidad}…): no los traduzcas, no los quites y no agregues otros. Conservá también los emojis y los ** de las negritas.
- Los marcadores se reemplazan por valores sin declinar. Si el idioma declina sustantivos, armá la frase para que el valor quede en nominativo (después de dos puntos, de una raya o entre paréntesis).
- Si el verbo cambia con el género de la persona, usá presente o un sustantivo cuando el sujeto sea el comprador o {nombre}.
- Si el sustantivo cambia de forma después de un número, escribí la cantidad después de dos puntos.
- Usá el vocabulario habitual del comercio electrónico de ese país y los mismos términos en todas las secciones (pago seguro, acceso inmediato, bono, gratis).
- No traduzcas marcas ni nombres de productos. Mantené una extensión parecida a la del inglés: son botones y etiquetas.
- Escribí en \`translationNote\` (en español) las reglas de gramática que hayas tenido que aplicar, con un ejemplo de cada una: el traductor de landings las va a seguir.

Antes de terminar
- Stripe: confirmá que acepta \`${code}\` como \`locale\` del formulario de pago. Si también lo acepta Stripe.js, sumalo a STRIPE_CODES en shared/languages.js. En caso contrario, mantené el pago en inglés.
- Corré \`pnpm test\`: \`test/languages.test.js\` nombra cada texto que falte o que tenga marcadores distintos. Después corré \`pnpm build\`.
- Sumá el idioma a la lista de «Idiomas de tienda» del README.
- No despliegues ni hagas commit sin que te lo pida.

Al terminar, contame qué decisiones tomaste (variante, trato, reglas de gramática) y qué textos convendría que revise un hablante nativo.`;
}
