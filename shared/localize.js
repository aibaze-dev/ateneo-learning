// An offer is written once, in its own language. A store in another language shows the same
// document with each text replaced by its translation and each image, video or link by the one
// loaded for that language. Entries are found by the hash of the original, not by its place in
// the document, so reordering sections or items keeps them, and a text that changed simply has
// no entry until it is translated again.
import { isDefaultText } from './locales/index.js';
import { collectTexts } from './translate.js';

// cyrb53: 53 bits are plenty for the few thousand texts of an offer.
export function sourceKey(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const MEDIA_KEY = /(^url|Url)$/;
// Told by the name of its field: videoUrl, postPurchaseVideo.url; imageUrl, photoUrl, logoUrl; termsUrl.
const mediaKind = key => /video|^url$/i.test(key) ? 'video' : /image|photo|logo/i.test(key) ? 'image' : 'link';
// Every image, video or link of a document, with the path that leads to it.
export function collectMedia(document) {
  const found = [];
  const walk = (value, path, key) => {
    if (Array.isArray(value)) value.forEach((item, index) => walk(item, [...path, index], key));
    else if (value && typeof value === 'object') for (const [name, child] of Object.entries(value)) walk(child, [...path, name], name);
    else if (typeof value === 'string' && key && MEDIA_KEY.test(key) && /^https?:\/\//.test(value.trim())) found.push({ path, url: value.trim(), kind: mediaKind(key) });
  };
  walk(document, [], undefined);
  return found;
}

// `skip(path, text)` leaves a text out: the ones that already follow the reader's language.
export const sourceTexts = (document, skip) => collectTexts(document).filter(item => item.text.trim() && !skip?.(item.path, item.text));

// The document as a store of another language shows it. `texts` and `media` map the key of
// an original to what replaces it; `skip` leaves out the same texts sourceTexts does, so a
// text that follows the reader's language is never replaced by the translation of another.
export function localize(document, { texts, media }, skip) {
  if (!document || (!texts.size && !media.size)) return document;
  const next = structuredClone(document);
  const put = (path, value) => {
    let target = next;
    for (const step of path.slice(0, -1)) target = target[step];
    target[path.at(-1)] = value;
  };
  if (texts.size) for (const { path, text } of sourceTexts(document, skip)) {
    const translated = texts.get(sourceKey(text.trim()));
    if (translated) put(path, translated);
  }
  if (media.size) for (const { path, url } of collectMedia(document)) {
    const own = media.get(sourceKey(url));
    if (own) put(path, own);
  }
  return next;
}

// A text of the content that nobody rewrote follows the reader's language on its own: it is
// never translated, never pending, and never replaced. A quiz has none of those.
export const followsLanguage = language => (path, text) =>
  ['offerProducts', 'postLabels', 'postPurchase', 'backPopup', 'checkout'].includes(String(path[0])) ||
  (path[0] === 'promotion' && path[1] === 'timerLabel') || (path.length === 2 && isDefaultText(String(path[0]), String(path[1]), text, language));

// A market can open before its optional post-purchase copy is ready. Never mix
// languages in that list, even when only one of its translations is missing.
export function localizeContent(document, translation) {
  const skip = followsLanguage(translation.source);
  const pending = part => sourceTexts(part, skip).some(({ text }) => !translation.texts.get(sourceKey(text.trim()))?.trim());
  const { postPurchaseBenefits, postPurchaseVideo } = document ?? {};
  let content = document;
  if (postPurchaseBenefits && pending({ postPurchaseBenefits })) {
    content = { ...content };
    delete content.postPurchaseBenefits;
  }
  if (postPurchaseVideo && pending({ postPurchaseVideo })) {
    content = { ...content, postPurchaseVideo: { ...postPurchaseVideo, title: '' } };
  }
  return localize(content, translation, skip);
}
