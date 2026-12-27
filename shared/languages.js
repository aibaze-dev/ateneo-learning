import { LOCALES } from './locales/index.js';

// Languages a store can sell in: one file each in shared/locales/, the only list of them. The
// store form, the quiz, the translator, the product texts, Stripe's payment form and the server
// validators read it. To add one, follow «Agregar un idioma de tienda» in README.md.
export const STORE_LANGUAGE_CODES = /** @type {(keyof typeof LOCALES)[]} */ (Object.keys(LOCALES));
// { code, name, flag, nativeName, locale, variant, translationNote?, noticeRegion }:
// the `meta` of each language, with the code of its region of purchase notices.
export const STORE_LANGUAGES = STORE_LANGUAGE_CODES.map(code => ({ code, ...LOCALES[code].meta, noticeRegion: LOCALES[code].meta.noticeRegion.code }));
// Every language has a storefront. Keep one entry per code.
export const LANGUAGES = STORE_LANGUAGES.map(({ code, name, flag }) => ({ code, name, flag }));
// Only send locales supported by BOTH Checkout Sessions and Stripe.js. A new
// storefront language defaults to English in Stripe until explicitly verified.
const STRIPE_CODES = new Set('es en pt lt pl fr ja it de nl fi hr sk el bg sl lv et sv da nb tr ro hu cs ru ko id ms vi th'.split(' '));
export const PAYMENT_LOCALES = /** @type {const} */ ([...STORE_LANGUAGE_CODES.filter(code => STRIPE_CODES.has(code)), 'auto']);
export const stripeLanguage = code => STRIPE_CODES.has(code) && isStoreLanguage(code) ? code : 'en';

export function writingLanguage(code) {
  const language = STORE_LANGUAGES.find(entry => entry.code === code) ?? STORE_LANGUAGES.find(entry => entry.code === 'en');
  return language.variant + ('translationNote' in language ? '. ' + language.translationNote : '');
}

// What a generated sales text may not name in a language (free, guarantees, discounts, refunds…):
// `meta.claimTerms` of its file. convex/lib/commercial_text.ts is the one that reads them.
export const claimTerms = code => LOCALES[isStoreLanguage(code) ? code : 'en'].meta.claimTerms;

// Languages whose letters hang from one continuous line (Devanagari, Bengali): space between letters
// cuts it, and their marks need taller lines. src/theme.css has the same list for the pages.
const JOINED_LETTERS = new Set(['hi', 'bn']);
export const joinsLetters = code => JOINED_LETTERS.has(code);

export function findLanguage(code) {
  return LANGUAGES.find(language => language.code === code) ?? null;
}

export const isStoreLanguage = code => Object.hasOwn(LOCALES, code ?? '');
// A store without a language, or saved in one that was removed, reads like an English one.
export const storeLocale = code => LOCALES[isStoreLanguage(code) ? code : 'en'].meta.locale;

// Before the store answers (or when it does not exist) its language is unknown: the visitor's
// browser language picks between the store languages, English otherwise.
export function browserLanguage() {
  const code = typeof navigator === 'undefined' ? '' : (navigator.language || '').slice(0, 2).toLowerCase();
  if (code === 'no') return 'nb';
  return isStoreLanguage(code) ? code : 'en';
}
// A language as a sentence names it («español»), or its code when it is not one of the store's.
export const languageLabel = code => findLanguage(code)?.name.toLowerCase() ?? code;
