import { describe, expect, it } from 'vitest';
import { PAYMENT_LOCALES, STORE_LANGUAGES, STORE_LANGUAGE_CODES, claimTerms, findLanguage, isStoreLanguage, storeLocale } from '../shared/languages.js';
import { unsafeClaim } from '../convex/lib/commercial_text';
import { NOTICE_REGIONS, NOTICE_REGION_BY_LANGUAGE } from '../shared/purchase-notices.js';
import { ENGLISH, LOCALES } from '../shared/locales/index.js';
import { TEXT_COUNT, languageStatus, missing } from '../shared/locales/status.js';
import { productCovers, productTexts, storeLanguage } from '../convex/schema';

// The process for a new store language (README «Agregar un idioma de tienda»): add its file to
// shared/locales/ and run this file. Each failure names a section and a text that is missing.

describe('the store languages', () => {
  it('are described once, with everything the app derives from them', () => {
    expect(STORE_LANGUAGES.map(language => language.code)).toEqual(STORE_LANGUAGE_CODES);
    expect(STORE_LANGUAGE_CODES).toContain('en');
    for (const { code, name, flag, nativeName, locale, noticeRegion, variant } of STORE_LANGUAGES) {
      // Name and flag for the panel come from LANGUAGES.
      expect(findLanguage(code), code).toMatchObject({ name, flag });
      for (const [field, value] of Object.entries({ name, flag, nativeName, variant })) expect(value?.trim(), `${code}.${field}`).toBeTruthy();
      // A locale Intl understands, in the language of its code.
      expect(Intl.getCanonicalLocales(locale), code).toEqual([locale]);
      expect(new Intl.Locale(locale).language, code).toBe(code);
      expect(storeLocale(code)).toBe(locale);
      expect(NOTICE_REGIONS[noticeRegion]?.names.length, `${code}: región ${noticeRegion}`).toBeGreaterThan(1);
      expect(NOTICE_REGIONS[noticeRegion].places.length, `${code}: región ${noticeRegion}`).toBeGreaterThan(1);
      expect(NOTICE_REGION_BY_LANGUAGE[code]).toBe(noticeRegion);
    }
  });

  it('reach the server validators, Stripe’s form and the messages that list them', () => {
    expect(storeLanguage.members.map(member => member.value)).toEqual(STORE_LANGUAGE_CODES);
    expect(Object.keys(productTexts.fields)).toEqual(STORE_LANGUAGE_CODES);
    expect(Object.keys(productCovers.fields)).toEqual(STORE_LANGUAGE_CODES);
    const englishOnly = ['ca','sr','uk','mk','sq','is','hy','ka','kk','hi','bn'];
    expect(PAYMENT_LOCALES).toEqual([...STORE_LANGUAGE_CODES.filter(code => !englishOnly.includes(code)), 'auto']);
    for (const code of STORE_LANGUAGE_CODES) expect(isStoreLanguage(code), code).toBe(true);
    for (const value of ['xx', 'toString', '', undefined, null]) expect(isStoreLanguage(value), String(value)).toBe(false);
    // A store without a language, or in one that is not sold in, reads like an English one.
    expect(storeLocale(undefined)).toBe('en-US');
    expect(storeLocale('xx')).toBe('en-US');
  });
});

describe('the fixed buyer texts', () => {
  it.each(STORE_LANGUAGE_CODES)('are complete in %s: same sections, keys and {marcadores} as English', code => {
    expect(languageStatus(code)).toEqual({ code, texts: TEXT_COUNT, missing: [] });
    expect(Object.keys(LOCALES[code])).toEqual(Object.keys(ENGLISH));
  });

  it.each([
    ['bn', 'আপনার অ্যাকাউন্ট থেকে কোনো টাকা কাটা হয়নি।'],
    ['hy', 'Ձեր հաշվից գումար չի գանձվել։'],
  ])('uses the financial sense of “not charged” for expired and declined payments in %s', (code, phrase) => {
    const { checkout, post } = LOCALES[code];
    for (const message of [checkout.expiredError, post.expiredText, post.failedText]) {
      expect(message).toContain(phrase);
    }
  });

  it('names what a language lacks, text by text', () => {
    expect(missing({ a: 'Hi {nombre}', b: ['x', 'y'], c: { d: 'z' } }, { a: 'Hola', b: ['x'], c: {}, e: 'más' }, 'post')).toEqual([
      'post.e: sobra', 'post.a: tiene los marcadores (ninguno) y se esperaban {nombre}', 'post.b: se esperaban 2 textos', 'post.c.d: falta',
    ]);
    expect(missing('Text', ' ', 'post.title')).toEqual(['post.title: está vacío']);
    expect(missing('Text', '', 'post.rights', ['rights'])).toEqual([]);
    expect(languageStatus('xx').missing).toContain('storefront: falta');
    expect(TEXT_COUNT).toBeGreaterThan(150);
  });
});

// Free, guarantee, discount, percent, wheel, testimonial, cure, declined and refund: the nine
// things a generated sales email leaves to the template (convex/lib/commercial_text.ts).
describe('the claims a sales email cannot make', () => {
  it.each(STORE_LANGUAGE_CODES)('are named in %s, and each is found in a sentence', code => {
    const terms = claimTerms(code);
    expect(terms.length, `${code}: al menos una palabra por cada cosa`).toBeGreaterThanOrEqual(9);
    expect(new Set(terms).size, `${code}: hay palabras repetidas`).toBe(terms.length);
    for (const term of terms) expect(unsafeClaim(`a ${term.replace(/^\*|\*$/g, '')} b`, code), `${code}: ${term}`).toBe(true);
    expect(unsafeClaim('a b', code), code).toBe(false);
  });

  it('reads an unknown language as English, and reports a file without them', () => {
    expect(claimTerms('xx')).toBe(claimTerms('en'));
    expect(languageStatus('xx').missing).toContain('meta.claimTerms: faltan las palabras que un email de venta no puede usar');
  });
});
