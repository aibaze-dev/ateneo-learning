// What a buyer sees of a product, in the language of the store that sells it: a name, a
// description and a cover. The product's own fields are those of the offer's language; `texts`
// and `covers` hold them in the other languages.

// A translation edited by hand has no source marker. A generated translation is current
// only for the exact original it was translated from.
export function pendingProductFields(product, language) {
  const own = product.texts?.[language];
  return Object.entries(productOriginals(product)).filter(([field, value]) =>
    !own?.[field] || (own.source?.[field] !== undefined && own.source[field] !== value));
}

export function readyProduct(product, language, original) {
  return language === original || Boolean(product.previousTexts?.[language]) || !pendingProductFields(product, language).length;
}

// A cover is never translated: a language without its own shows the original one.
export const storeProductCover = (product, language) => product.previousTexts?.[language]?.coverUrl ?? (product.covers?.[language] || product.coverUrl);

export function storeProductName(product, language) {
  return product?.previousTexts?.[language]?.name || product?.texts?.[language || 'en']?.name || product?.name;
}

export function storeProductDescription(product, language) {
  if (product?.previousTexts?.[language]) return product.previousTexts[language].description;
  const own = product?.texts?.[language || 'en'];
  // Deleting the original removes its generated translation. A manual description is independent.
  if (!product?.description && own?.source?.description !== undefined) return '';
  return own?.description || product?.description || '';
}

export function storeProductCopy(product, language) {
  return { name: storeProductName(product, language), description: storeProductDescription(product, language) };
}

// The originals a translation of the product starts from, by the field of `texts` each fills.
export function productOriginals(product) {
  return { name: product.name, ...(product.description ? { description: product.description } : {}) };
}
export const PRODUCT_TEXT_FIELDS = ['name', 'description'];

// Compare with the form as opened, never with a reactive query that may have been
// refreshed by the translator. An explicit empty string clears a field.
export function productTextChanges(initial, edited) {
  const changes = {};
  for (const code of new Set([...Object.keys(initial), ...Object.keys(edited)])) {
    for (const field of PRODUCT_TEXT_FIELDS) {
      const value = edited[code]?.[field]?.trim() ?? '';
      if (value !== (initial[code]?.[field] ?? '')) (changes[code] ??= {})[field] = value;
    }
  }
  return changes;
}

// The files or app a buyer receives in this market. The editor only keeps their labels
// and kinds in its preview, never their URLs. An app's link says it is one (`app`), which a
// link of an e-book never does: shared/app-install.js reads it.
export function storeProductDeliverables(product, language) {
  if (product.type === 'app') return product.appUrl ? [{ title: storeProductName(product, language), url: product.appUrl, kind: 'link', app: true }] : [];
  return product.files?.find(entry => entry.language === (language || 'en'))?.deliverables ?? [];
}
