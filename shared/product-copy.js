// What a buyer reads about a product, in the language of the store that sells it: a name and a
// description. The product's own fields are written in the offer's language; `texts` holds them
// in the other languages.

export function storeProductName(product, language) {
  return product?.texts?.[language || 'en']?.name || product?.name;
}

export function storeProductDescription(product, language) {
  return product?.texts?.[language || 'en']?.description || product?.description || '';
}

export function storeProductCopy(product, language) {
  return { name: storeProductName(product, language), description: storeProductDescription(product, language) };
}

// The originals a translation of the product starts from, by the field of `texts` each fills.
export function productOriginals(product) {
  return { name: product.name, ...(product.description ? { description: product.description } : {}) };
}
export const PRODUCT_TEXT_FIELDS = ['name', 'description'];
