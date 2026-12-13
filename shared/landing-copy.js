import { STORE_LANGUAGES } from './languages.js';
import { ENGLISH, LOCALES, defaultTexts, byLanguage } from './locales/index.js';

// The example purchase notices of the checkout and the texts around them. English defaults, for
// a view that has no store to follow: the fixed texts are `notice` and `sections` in each
// language of shared/locales.
export const PROMOTION_COPY = { timerLabel: defaultTexts('promotion', 'en').timerLabel };
export const PURCHASE_NOTICE_COPY = ENGLISH.notice;
const DEFAULT_NOTICE_REGION = 'intl';

// Who the example purchase notices are "from". Invented first names and real cities only:
// they never create orders or metrics. Add a region here and the editor and the server accept it.
export const NOTICE_REGIONS = {
  intl: {
    label: 'Estados Unidos y Europa',
    names: ['Emma', 'James', 'Sophie', 'Oliver', 'Charlotte', 'Henry', 'Amelia', 'Noah', 'Grace', 'Daniel', 'Alice', 'Leo'],
    places: ['New York, USA', 'Chicago, USA', 'Los Angeles, USA', 'Boston, USA', 'Seattle, USA', 'Austin, USA', 'London, UK', 'Paris, France', 'Munich, Germany', 'Rome, Italy', 'Vienna, Austria', 'Lisbon, Portugal'],
  },
  // The region of each store language (meta.noticeRegion in shared/locales), English first.
  ...Object.fromEntries([ENGLISH, ...Object.values(LOCALES).filter(locale => locale !== ENGLISH)].map(({ meta: { noticeRegion: { code, ...region } } }) => [code, region])),
};
// Translating a landing moves its purchase notices to names and cities of the target
// language (convex/translations.ts). Each store language names its region in shared/languages.js.
export const NOTICE_REGION_BY_LANGUAGE = Object.fromEntries(STORE_LANGUAGES.map(({ code, noticeRegion }) => [code, noticeRegion]));
export const noticeRegion = value => Object.hasOwn(NOTICE_REGIONS, value ?? '') ? value : DEFAULT_NOTICE_REGION;

// The purchase notice follows the store's language.
const LOCALIZED_DEFAULTS = byLanguage(({ notice }) =>
  Object.fromEntries(Object.entries(ENGLISH.notice).map(([key, english]) => [english, notice[key]])), false);
export const localizedDefault = (text, language) => LOCALIZED_DEFAULTS[language]?.[text] ?? text;
// A store saved before languages existed falls back to the language chosen for the payment form.
export const viewLanguage = view => view?.store?.language ?? view?.content?.checkout?.paymentLocale;

// Replace only known placeholders, once; inserted values are never interpreted.
export function formatLandingText(template, values) {
  return template.replace(/\{([^{}]+)\}/g, (match, key) => Object.hasOwn(values, key) ? String(values[key]) : match);
}
