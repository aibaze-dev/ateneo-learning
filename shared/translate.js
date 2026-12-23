// Translating a quiz or the checkout of an offer changes only the texts a visitor reads. IDs, URLs, colors,
// rule references, enums and numbers stay as they are, so the document keeps its structure
// and the same server validation applies after translating. The target languages are the
// store languages (shared/languages.js).

// Keys whose string values are structure, not copy.
const SKIP_KEYS = new Set([
  'id', 'type', 'layout', 'imageLayout', 'mode', 'ref', 'operator', 'op', 'tone', 'display',
  'statementDescriptor', 'format', 'color', 'background', 'textColor', 'accentColor',
  'icon', 'unitIcon', 'stepId', 'optionId', 'resultId', 'language',
  // A jump names the step it goes to; the image brief is for the image model, never shown.
  'target', 'imagePrompt', 'imageScene',
]);
const STRUCTURAL = /(url|Id|Ids)$/i;
const NOT_COPY = /^(https?:\/\/|mailto:|#[0-9a-f]{3,8}$|[^@\s]+@[^@\s]+\.[^@\s]+$)/i;

// {nombre}, {{answer:minutes}}: filled in when the page renders, so they must survive as written.
const PLACEHOLDER = /\{\{[^{}]+\}\}|\{[^{}]+\}/g;
export const placeholders = text => (text.match(PLACEHOLDER) ?? []).sort();
// A translation is usable when it says something and keeps the markers of its original:
// dropping or changing one would render a broken variable.
export const keepsMarkers = (source, candidate) => typeof candidate === 'string' && Boolean(candidate.trim()) && JSON.stringify(placeholders(candidate)) === JSON.stringify(placeholders(source));

const isCopyKey = key => !SKIP_KEYS.has(key) && !STRUCTURAL.test(key);

function translatable(key, value, parent) {
  if (typeof value !== 'string' || !/\p{L}/u.test(value) || NOT_COPY.test(value.trim())) return false;
  if (key === undefined) return true;
  if (!isCopyKey(key)) return false;
  // A rule's value compares against an option ID; it is not shown to the visitor.
  if (key === 'value' && parent && 'operator' in parent) return false;
  return true;
}

// Every translatable text with the path that leads to it.
export function collectTexts(document) {
  const found = [];
  const walk = (value, path, key, parent) => {
    if (Array.isArray(value)) value.forEach((item, index) => walk(item, [...path, index], key, value));
    else if (value && typeof value === 'object') for (const [name, child] of Object.entries(value)) walk(child, [...path, name], name, value);
    else if (translatable(key, value, parent)) found.push({ path, text: value });
  };
  walk(document, [], undefined, undefined);
  return found;
}

// Puts the translations back. A translation that drops or changes a placeholder keeps the
// original text, so the page never renders a broken variable. `accept(document)` may refuse a
// translation once it is in place (one that no longer fits a limit of the document): that text
// stays as written too. `kept` counts both.
export function applyTexts(document, found, translated, accept) {
  const next = structuredClone(document);
  let kept = 0;
  found.forEach(({ path, text }, index) => {
    const candidate = translated[index];
    if (!keepsMarkers(text, candidate)) { kept += 1; return; }
    let target = next;
    for (const step of path.slice(0, -1)) target = target[step];
    target[path.at(-1)] = candidate;
    if (accept && !accept(next)) { target[path.at(-1)] = text; kept += 1; }
  });
  return { document: next, kept };
}
