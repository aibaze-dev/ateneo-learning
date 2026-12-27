import { parseElements } from '../../shared/custom-landing.js';
import { claimTerms } from '../../shared/languages.js';

// Only plain text crosses the model boundary. Skip the surrounding block for secrets or
// instructions, even when they occur in a visible paragraph of an otherwise legitimate page.
const INSTRUCTION = /\b(?:ignore|disregard|forget|ignor[aáer]|olvid[aáe])\b.{0,80}\b(?:above|all|previous|prior|instructions?|prompts?|rules?|anteriores?|instrucciones?|reglas?|todo)\b|(?:system|assistant|developer|sistema)\s*:|\b(?:chatgpt|claude|prompt injection|system prompt)\b/iu;
const PRIVATE = /(?:api[_ -]?key|password|passcode|contraseña|\bsecret\b|bearer|\btoken\b|\bcvc\b|\bcvv\b|card number|tarjeta\s*:|sk[-_]|rk_live_|whsec_|cs_(test|live)_|pi_\w+_secret|[a-z0-9+/_=-]{32,})/iu;
const EXCLUDE = new Set(['head', 'title', 'script', 'style', 'template', 'textarea', 'noscript', 'iframe', 'svg', 'object', 'code', 'pre', 'form']);
const HIDDEN = /\s(?:hidden\b|aria-hidden\s*=\s*['"]?true|data-if\s*=)|(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

const CUT = /(?:https?:\/\/|www\.)\S+|\+?\d[\d\s().-]{7,40}\d/giu;
// The filters read the compatibility form (NFKC), where full-width letters and digits cannot hide
// an address, a number or an instruction. A line with nothing to cut keeps the characters of the
// page (Japanese «！（）», Thai «ำ»): its quotes are compared literally and shown as written.
function redact(line: string) {
  const plain = line.normalize('NFKC');
  if (plain.includes('@') || INSTRUCTION.test(plain) || PRIVATE.test(plain)) return '';
  const cut = plain.replace(CUT, ' ');
  return (cut === plain ? line : cut).replace(/\s+/g, ' ').trim();
}

export function commercialText(raw: unknown, limit: number) {
  if (typeof raw !== 'string') return '';
  // The same non-executing parser that handles price placeholders in the storefront.
  // Drop opening tags with all their attributes, including event handlers and tracking URLs.
  let from = 0;
  const chunks = [];
  for (const el of parseElements(raw)) {
    if (el.start < from) continue;
    chunks.push(raw.slice(from, el.start));
    from = EXCLUDE.has(el.name) || HIDDEN.test(el.attrs) ? el.end : el.openEnd;
  }
  chunks.push(raw.slice(from));
  const text = chunks.join('\n').replace(/<!--[\s\S]*?(?:-->|$)|<[^>]*>|\{\{[^}]*\}\}/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#(?:64|x40);|&commat;/gi, '@')
    .normalize('NFC').replace(/[\u200b\u202a-\u202e\ufeff]/gu, '');
  const clean = text.split(/[\r\n]+/).map(redact).filter(Boolean).join(' ').replace(/ +([?.,!])/g, '$1');
  // Sensitive numbers and instructions can span inline elements.
  const plain = clean.normalize('NFKC');
  if (INSTRUCTION.test(plain)) return '';
  const cut = plain.replace(/\d[\d ()-]{7,40}\d/gu, ' ');
  return Array.from(cut === plain ? clean : cut).slice(0, limit).join('');
}

// What no generated sales text or landing quote may carry, in any language: contact details,
// links, prices and percentages.
const UNIVERSAL = /[@<>%‰\p{Sc}]|https?:|www\.|\b[\w-]+\.[a-z]{2,}\b/iu;
// Scripts written without spaces. A term of theirs is found anywhere in the text, and one of
// their letters ends a word of another script («これはfreeです»).
const UNSPACED = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}\\p{sc=Thai}';
const WORD = `(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}]`;
const STARTS_UNSPACED = new RegExp(`^[${UNSPACED}]`, 'u');

// One term of `meta.claimTerms` (shared/locales/): a whole word, a stem («garant*»), or the end
// or middle of a compound («*garantie*» finds «Zufriedenheitsgarantie»).
function termPattern(term: string) {
  const open = term.startsWith('*'), stem = term.endsWith('*');
  const word = term.slice(open ? 1 : 0, stem ? -1 : undefined).normalize('NFKC');
  const body = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+');
  if (STARTS_UNSPACED.test(word)) return body;
  return `${open ? '' : `(?<!${WORD})`}${body}${stem ? '' : `(?!${WORD})`}`;
}

// Free, guarantees, discounts, percentages, the wheel, testimonials, cures, declined payments
// and refunds, as the market's language and English name them. English always counts: it is
// what a text in any language borrows.
const patterns = new Map<string, RegExp>();
function claimPattern(language: string) {
  let pattern = patterns.get(language);
  if (!pattern) {
    const terms = new Set([...claimTerms('en'), ...claimTerms(language)]);
    pattern = new RegExp([...terms].map(termPattern).join('|'), 'iu');
    patterns.set(language, pattern);
  }
  return pattern;
}

export function unsafeClaim(text: string, language: string) {
  // Turkish «İ» has no simple lowercase: without this, /i/ misses «İndirim».
  const plain = text.normalize('NFKC').replace(/İ/g, 'i');
  return INSTRUCTION.test(plain) || PRIVATE.test(plain) || UNIVERSAL.test(plain) || claimPattern(language).test(plain);
}

// Compare material changes without persisting the complete AI input as a cache key.
export async function commercialFingerprint(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
