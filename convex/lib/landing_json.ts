import { cleanContent } from '../landings';
import { fail } from './validation';
import { normalizeContent } from '../../src/templates/content.js';
import { isCopyKey, placeholders } from '../../shared/translate.js';
import { isStoreLanguage, STORE_LANGUAGE_CHOICES } from '../../shared/languages.js';
import { isDefaultText, tieContent } from '../../shared/locales/index.js';
import type { landingContent } from '../schema';

type Content = typeof landingContent.type;
type Fields = Record<string, any>;
const defaults = cleanContent(normalizeContent() as Content);
const feature = { title: '', description: '', icon: 'check' };
const listExamples: Fields = {
  hero: { value: '', label: '' }, benefits: feature, painPoints: feature, steps: feature, postPurchaseBenefits: feature,
  highlights: { ...feature, fact: '' }, valueStack: { title: '', description: '' },
  comparison: { title: '', description: '', highlighted: false }, bonuses: '',
  faq: { question: '', answer: '' }, socialProof: { name: '', quote: '', openingMessage: '', closingMessage: '' },
};
const optionalSections = new Set(['highlights', 'offerTimer', 'bonusCards', 'valueStack', 'riskFree']);
// Fixed texts of the purchase screens: while nobody rewrote one it follows the store's language,
// so the external chat is not asked to write it.
const tiedSections = new Set(['checkout', 'postLabels', 'landingExit', 'backPopup', 'labels']);
const isObject = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);

// The persisted text fields plus the effective purchase copy are the contract. Media, money,
// store IDs and presentation settings never become editable through the pasted text.
export function landingJsonTemplate(content: Content, language: string) {
  const template: Fields = { formatVersion: 2, language, guaranteeDays: content.guarantee.days ?? 0 };
  for (const [section, source] of Object.entries(content) as [string, Fields][]) {
    if (section === 'offerProducts') {
      template[section] = source;
      continue;
    }
    const fields: Fields = {};
    const current = { ...(defaults as Fields)[section], ...source };
    for (const [key, value] of Object.entries(current)) {
      if (typeof value === 'string' && (isCopyKey(key, section) || key === 'exitEmoji') && !(tiedSections.has(section) && isDefaultText(section, key, value, language))) fields[key] = value;
      if (key === 'enabled' && optionalSections.has(section)) fields[key] = value;
      if (Array.isArray(value) && Object.hasOwn(listExamples, section)) {
        const example = listExamples[section];
        fields[key] = value.map((row, index) => {
          if (!isObject(example)) return row;
          const texts = Object.fromEntries(Object.keys(example).map(name => [name, row[name] ?? example[name]]));
          return section === 'socialProof' ? { ...texts, sourceIndex: index } : texts;
        });
      }
    }
    if (Object.keys(fields).length) template[section] = fields;
  }
  return template;
}

export const landingJsonListExamples = listExamples;

function readText(input: unknown, original: string, path: string) {
  if (typeof input !== 'string') fail(`${path}: se esperaba un texto.`);
  const text = input.trim();
  if (text && placeholders(text).join('\n') !== placeholders(original).join('\n')) {
    fail(`${path}: conservá los marcadores entre llaves del texto original.`);
  }
  return text;
}

function readRows(section: string, input: unknown, previous: any[], icons: string[]) {
  if (!Array.isArray(input)) fail(`${section}: se esperaba una lista.`);
  const example = listExamples[section];
  const referenced = new Set<number>();
  const rows = input.map((row, index) => {
    if (typeof example === 'string') return readText(row, previous[index] ?? '', `${section}[${index}]`);
    if (!isObject(row)) fail(`${section}[${index}]: se esperaba un objeto.`);
    let old = previous[index];
    if (section === 'socialProof') {
      old = undefined;
      if (row.sourceIndex !== undefined) {
        if (!Number.isInteger(row.sourceIndex) || !previous[row.sourceIndex] || referenced.has(row.sourceIndex)) fail('Testimonio: revisá sourceIndex. Cada referencia debe existir y usarse una vez.');
        referenced.add(row.sourceIndex);
        old = previous[row.sourceIndex];
      }
    }
    const result = { ...(old ?? (section === 'socialProof' ? { format: 'chat', isExample: true } : {})) };
    for (const [key, fallback] of Object.entries(example)) {
      const value = row[key] ?? old?.[key] ?? fallback;
      if (key === 'icon') result[key] = value === old?.icon || icons.includes(value) ? value : fallback;
      else if (key === 'highlighted') result[key] = value === true;
      else result[key] = readText(value, old?.[key] ?? '', `${section}[${index}].${key}`);
    }
    return result;
  });
  // Regeneration retains manual testimonials omitted by the chat. Referenced rows keep their
  // photos, verification and provenance even when the chat translates or reorders them.
  if (section === 'socialProof') rows.push(...previous.filter((row, index) => !row.isExample && !referenced.has(index)));
  return rows;
}

// `language` is the one `base` is written in, the same the prompt's template was built with.
export function applyLandingJson(base: Content, raw: Fields, icons: string[], language = 'en'): Content {
  let result: Fields = structuredClone(base);
  const template = landingJsonTemplate(base, language);
  for (const [section, fields] of Object.entries(template)) {
    if (!isObject(fields) || !Object.hasOwn(raw, section)) continue;
    const input = raw[section];
    if (!isObject(input)) fail(`${section}: se esperaba un objeto.`);
    const target = result[section] ??= {};
    if (section === 'offerProducts') {
      for (const [id, patch] of Object.entries(input)) {
        if (!Object.hasOwn(fields, id) || !isObject(patch)) fail('Producto o bono desconocido. Copiá el prompt de esta tienda.');
        for (const key of Object.keys(fields[id])) {
          if (Object.hasOwn(patch, key)) target[id][key] = readText(patch[key], fields[id][key], `offerProducts.${id}.${key}`);
        }
      }
      continue;
    }
    for (const [key, original] of Object.entries(fields)) {
      if (!Object.hasOwn(input, key)) continue;
      const value = input[key];
      if (typeof original === 'string') target[key] = readText(value, original, `${section}.${key}`);
      else if (Array.isArray(original)) target[key] = readRows(section, value, target[key] ?? [], icons);
      else if (typeof original === 'boolean' && typeof value === 'boolean') target[key] = value;
    }
  }
  if (Object.hasOwn(raw, 'guaranteeDays')) {
    if (!Number.isInteger(raw.guaranteeDays) || raw.guaranteeDays < 0 || raw.guaranteeDays > 365) fail('guaranteeDays: ingresá un entero entre 0 y 365.');
    if (raw.guaranteeDays) result.guarantee.days = raw.guaranteeDays;
    else delete result.guarantee.days;
  }
  if (raw.language !== undefined && (typeof raw.language !== 'string' || !isStoreLanguage(raw.language))) fail(`Idioma no válido. Usá ${STORE_LANGUAGE_CHOICES}.`);
  for (const key of ['introduction', 'transformation', 'about', 'showcase', 'comparison'] as const) {
    const before: Fields = base[key] ?? {};
    if (!before.enabled && !before.title && !before.text && !before.items?.length && result[key]?.title && raw[key]?.title) result[key].enabled = true;
  }
  if (!result.hero.title.trim()) fail('Al JSON le falta hero.title.');
  // The product texts go back to the editor, which saves them to the products.
  // Checked like any save, and handed to the editor in the offer's language.
  return { ...tieContent(cleanContent(result as Content, language), language), offerProducts: result.offerProducts } as Content;
}
