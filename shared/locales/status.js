// What a store language still lacks, compared with en.js. The tests (test/languages.test.js)
// and the panel's «Idiomas» page read the same answer.
import { ENGLISH, LOCALES } from './index.js';
import { placeholders } from '../translate.js';
import { POST_OPTIONAL_FIELDS } from '../purchase-copy.js';

// Texts that may be left empty, by section.
const OPTIONAL = { post: POST_OPTIONAL_FIELDS };
const TEXT_SECTIONS = Object.keys(ENGLISH).filter(name => name !== 'meta');

// Same keys, same {placeholders} and no text left empty, at any depth. Each problem names its path.
export function missing(reference, copy, path, optional = []) {
  if (copy === undefined || copy === null) return [`${path}: falta`];
  if (typeof reference === 'string') {
    if (typeof copy !== 'string') return [`${path}: falta el texto`];
    if (!copy.trim() && reference.trim() && !optional.includes(path.split('.').at(-1))) return [`${path}: está vacío`];
    const expected = placeholders(reference), found = placeholders(copy);
    return expected.join() === found.join() ? [] : [`${path}: tiene los marcadores ${found.join(' ') || '(ninguno)'} y se esperaban ${expected.join(' ') || '(ninguno)'}`];
  }
  if (Array.isArray(reference)) {
    if (!Array.isArray(copy) || copy.length !== reference.length) return [`${path}: se esperaban ${reference.length} textos`];
    return reference.flatMap((item, index) => missing(item, copy[index], `${path}[${index}]`, optional));
  }
  if (reference && typeof reference === 'object') {
    if (typeof copy !== 'object') return [`${path}: falta`];
    return [
      ...Object.keys(copy).filter(key => !Object.hasOwn(reference, key)).map(key => `${path}.${key}: sobra`),
      ...Object.entries(reference).flatMap(([key, value]) => missing(value, copy[key], `${path}.${key}`, optional)),
    ];
  }
  return [];
}

function metaProblems(code, meta = {}) {
  const problems = ['name', 'flag', 'nativeName', 'locale', 'variant'].filter(field => !String(meta[field] ?? '').trim()).map(field => `meta.${field}: falta`);
  if (meta.locale) {
    let language = '';
    try { language = new Intl.Locale(meta.locale).language; } catch { /* reported below */ }
    if (language !== code) problems.push(`meta.locale: «${meta.locale}» no es un locale del idioma ${code}`);
  }
  if (!Array.isArray(meta.claimTerms) || meta.claimTerms.length === 0 || meta.claimTerms.some(term => !String(term).replace(/\*/g, '').trim())) problems.push('meta.claimTerms: faltan las palabras que un email de venta no puede usar');
  const region = meta.noticeRegion ?? {};
  if (!region.code || !region.label) problems.push('meta.noticeRegion: faltan code o label');
  for (const list of ['names', 'places']) if (!(region[list]?.length > 1) || region[list].some(item => !String(item).trim())) problems.push(`meta.noticeRegion.${list}: se necesitan al menos 2`);
  return problems;
}

const countTexts = value => typeof value === 'string' ? 1 : value && typeof value === 'object' ? Object.values(value).reduce((total, item) => total + countTexts(item), 0) : 0;
export const TEXT_COUNT = TEXT_SECTIONS.reduce((total, name) => total + countTexts(ENGLISH[name]), 0);

// { code, texts: how many fixed texts a language has to write, missing: every problem found }.
export function languageStatus(code) {
  const locale = Object.hasOwn(LOCALES, code) ? LOCALES[code] : {};
  return {
    code, texts: TEXT_COUNT,
    missing: [...metaProblems(code, locale.meta), ...TEXT_SECTIONS.flatMap(name => missing(ENGLISH[name], locale[name], name, OPTIONAL[name]))],
  };
}
