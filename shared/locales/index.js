// One file per store language (<code>.js), all with the same sections and keys as en.js.
// README «Agregar un idioma de tienda» has the process to add one, and the panel's «Idiomas»
// page shows what each language still lacks (status.js).
//
//   meta            name (in Spanish, for the panel), flag, nativeName, locale (BCP 47: dates and
//                   numbers a buyer reads), variant and
//                   translationNote (how the translation prompt names the language and a rule
//                   of its own), noticeRegion (names and cities of the example purchase notices).
//   storefront      loading and unavailable pages, and texts no seller edits.
//   post            /gracias, the purchase email and the support form (editable in the panel).
//   spamNotice, supportChat, returnPurchase, supportReply, recovery, finalDiscount
//                   fixed texts of the pages and emails after a purchase.
//   quiz            fixed texts of the public quiz; `errors` follows the order of en.js.
//   notice          the example purchase notice.
//   paymentPreview  the editor's checkout preview: card, number, expiry and security code labels,
//                   and how the expiry is written.
//   checkout, landingExit, backPopup, landingLabels, sections
//                   texts a store starts with and its seller may rewrite: the checkout, the exit
//                   pop-up of the landing, the discount pop-ups, the labels of the landing and the
//                   headings of each of its sections.
import fr from './fr.js';
import ja from './ja.js';
import ca from './ca.js';
import it from './it.js';
import de from './de.js';
import nl from './nl.js';
import fi from './fi.js';
import hr from './hr.js';
import sk from './sk.js';
import el from './el.js';
import bg from './bg.js';
import sl from './sl.js';
import lv from './lv.js';
import et from './et.js';
import sv from './sv.js';
import da from './da.js';
import nb from './nb.js';
import tr from './tr.js';
import ro from './ro.js';
import hu from './hu.js';
import cs from './cs.js';
import ru from './ru.js';
import sr from './sr.js';
import uk from './uk.js';
import mk from './mk.js';
import sq from './sq.js';
import is from './is.js';
import hy from './hy.js';
import ka from './ka.js';
import kk from './kk.js';
import ko from './ko.js';
import hi from './hi.js';
import bn from './bn.js';
import id from './id.js';
import ms from './ms.js';
import vi from './vi.js';
import th from './th.js';
import en from './en.js';
import es from './es.js';
import lt from './lt.js';
import pl from './pl.js';
import pt from './pt.js';

// In the order the panel lists them. Stripe field languages are mapped separately in shared/languages.js.
export const LOCALES = { es, en, pt, lt, pl, fr, ja, ca, it, de, nl, fi, hr, sk, el, bg, sl, lv, et, sv, da, nb, tr, ro, hu, cs, ru, sr, uk, mk, sq, is, hy, ka, kk, ko, hi, bn, id, ms, vi, th };
export const ENGLISH = en;

// One section in every language ({ es: …, en: … }); `translations` leaves English out, for the
// sections whose English lives in the editable defaults.
// Avoid touching every dictionary at module initialization. In browser builds
// Vite loads the actual copy on demand. Convex uses the same synchronous API.
export function byLanguage(select, includeEnglish = true) {
  const entries = {};
  for (const [code, locale] of Object.entries(LOCALES)) {
    if (!includeEnglish && code === 'en') continue;
    let cached;
    Object.defineProperty(entries, code, {
      enumerable: true,
      get: () => cached ??= select(locale, code),
    });
  }
  return entries;
}
export const section = name => byLanguage(locale => locale[name]);
export const translations = name => byLanguage(locale => locale[name], false);

// ---- Default texts follow the store's language ----
// A store's content names its parts (checkout, postLabels, labels, hero, benefits…). These are
// the texts each part starts with, in every language, under those same names.
const exitTexts = checkout => Object.fromEntries(Object.entries(checkout).filter(([key]) => key.startsWith('exit')));
const contentTexts = locale => ({
  checkout: { ...locale.checkout, ...locale.notice },
  landingExit: { ...exitTexts(locale.checkout ?? {}), ...locale.landingExit },
  backPopup: { ...locale.backPopup, finalDiscountText: locale.finalDiscount },
  postLabels: locale.post,
  labels: locale.landingLabels,
  ...locale.sections,
  activity: { ...locale.sections?.activity, purchaseText: locale.notice?.purchaseText, purchaseLocationText: locale.notice?.purchaseLocationText },
});
const ENGLISH_TEXTS = contentTexts(en);
// English fills in what a language has not written yet.
const TEXTS = byLanguage(locale => {
  const own = contentTexts(locale);
  return Object.fromEntries(Object.entries(ENGLISH_TEXTS).map(([part, texts]) => [part,
    Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, typeof own[part]?.[key] === 'string' ? own[part][key] : text]))]));
});
// Defaults these fields had before. Content saved back then still holds them.
const previousNotice = { purchaseText: ['{nombre} compró el e-book'], purchaseLocationText: ['desde {ciudad}'], noticeAge: ['hace {minutos} min'], noticeExample: ['Aviso de ejemplo'], noticeClose: ['Cerrar aviso de compra'] };
const RETIRED = {
  checkout: previousNotice,
  activity: previousNotice,
  postPurchase: { downsellTitle: ['Una oportunidad más'], downsellText: ['Sumá este producto con un descuento especial.'], downsellCtaText: ['Sí, lo quiero con descuento'] },
};

export const TEXT_PARTS = Object.keys(ENGLISH_TEXTS);
const languageOf = code => Object.hasOwn(LOCALES, code ?? '') ? code : 'en';
// The texts a part of the content starts with, in a language. English for an unknown one.
export const defaultTexts = (part, language) => TEXTS[languageOf(language)][part];
// A text nobody rewrote: the default of its field in English (what every store started with,
// and what saved content is full of), in `language`, or one retired since. A text equal to the
// default of some other language is the seller's: it was written or translated that way.
export function isDefaultText(part, key, text, language) {
  if (typeof text !== 'string' || !Object.hasOwn(ENGLISH_TEXTS, part) || !Object.hasOwn(ENGLISH_TEXTS[part], key)) return false;
  const value = text.trim();
  return value === ENGLISH_TEXTS[part][key].trim() || value === defaultTexts(part, language)[key].trim() || (RETIRED[part]?.[key]?.includes(value) ?? false);
}
// The rule every screen follows: a text that is still a default is shown in the store's
// language; a text the seller wrote is shown as written.
export function tieTexts(part, values, language) {
  const defaults = defaultTexts(part, language);
  if (!defaults || !values) return values;
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, isDefaultText(part, key, value, language) ? defaults[key] : value]));
}
// Only what the seller wrote: what is worth saving, and what a translation has to translate.
export function editedTexts(part, values, language) {
  if (!Object.hasOwn(ENGLISH_TEXTS, part) || !values) return values;
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => !isDefaultText(part, key, value, language)));
}
const eachPart = (content, change) => Object.fromEntries(Object.entries(content ?? {}).map(([part, values]) =>
  [part, Object.hasOwn(ENGLISH_TEXTS, part) && values && typeof values === 'object' && !Array.isArray(values) ? change(part, values) : values]));
// A whole content with every part tied to a language.
export const tieContent = (content, language) => eachPart(content, (part, values) => tieTexts(part, values, language));
// A content written in one language moved to another: what was a default in `from` becomes the
// default in `to`. The texts the seller wrote are left for the translation.
export const moveContent = (content, from, to) => eachPart(content, (part, values) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, isDefaultText(part, key, value, from) ? defaultTexts(part, to)[key] : value])));
// A catalogue of fields for the panel ({ label, group, hint }) with its English text as `value`.
export const withValues = (fields, part) => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, { ...field, value: ENGLISH_TEXTS[part][key] }]));
// Parts of a content written without their texts ({ hero: { ctaText: '' }, … }), with the
// default text of every field they declare, in a language.
export const withDefaultTexts = (parts, language) => Object.fromEntries(Object.entries(parts).map(([part, fields]) => {
  const defaults = defaultTexts(part, language) ?? {};
  return [part, { ...fields, ...Object.fromEntries(Object.entries(defaults).filter(([key]) => Object.hasOwn(fields, key))) }];
}));
