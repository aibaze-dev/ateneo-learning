import { parseElements } from '../../shared/custom-landing.js';

// Only plain text crosses the model boundary. Skip the surrounding block for secrets or
// instructions, even when they occur in a visible paragraph of an otherwise legitimate page.
const INSTRUCTION = /\b(?:ignore|disregard|forget|ignor[aáer]|olvid[aáe])\b.{0,80}\b(?:above|all|previous|prior|instructions?|prompts?|rules?|anteriores?|instrucciones?|reglas?|todo)\b|(?:system|assistant|developer|sistema)\s*:|\b(?:chatgpt|claude|prompt injection|system prompt)\b/iu;
const PRIVATE = /(?:api[_ -]?key|password|passcode|contraseña|\bsecret\b|bearer|\btoken\b|\bcvc\b|\bcvv\b|card number|tarjeta\s*:|sk[-_]|rk_live_|whsec_|cs_(test|live)_|pi_\w+_secret|[a-z0-9+/_=-]{32,})/iu;
const EXCLUDE = new Set(['head', 'title', 'script', 'style', 'template', 'textarea', 'noscript', 'iframe', 'svg', 'object', 'code', 'pre', 'form']);
const HIDDEN = /\s(?:hidden\b|aria-hidden\s*=\s*['"]?true|data-if\s*=)|(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

function redact(line: string) {
  if (line.includes('@') || INSTRUCTION.test(line) || PRIVATE.test(line)) return '';
  return line.replace(/(?:https?:\/\/|www\.)\S+|\+?\d[\d\s().-]{7,40}\d/giu, ' ').replace(/\s+/g, ' ').trim();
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
    .normalize('NFKC').replace(/[\u200b\u202a-\u202e\ufeff]/gu, '');
  const clean = text.split(/[\r\n]+/).map(redact).filter(Boolean).join(' ').replace(/ +([?.,!])/g, '$1');
  // Sensitive numbers and instructions can span inline elements.
  if (INSTRUCTION.test(clean)) return '';
  return Array.from(clean.replace(/\d[\d ()-]{7,40}\d/gu, ' ')).slice(0, limit).join('');
}

export const unsafeClaim = (text: string) => INSTRUCTION.test(text) || PRIVATE.test(text)
  || /[@<>%‰\p{Sc}]|https?:|www\.|\b[\w-]+\.[a-z]{2,}\b|\b(?:gratis|free|guarantee\w*|garant[ií]\w*|garantiz\w*|discount\w*|descuent\w*|desconto\w*|rabatt\w*|por ciento|percent|percentual|ruleta|wheel|roulette|testimoni\w*|cure|cura|instant results|resultados seguros|rechazad\w*|declined|refund\w*|reembolso\w*|money back|bank rejected)\b/iu.test(text.normalize('NFKC'));

// Compare material changes without persisting the complete AI input as a cache key.
export async function commercialFingerprint(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
