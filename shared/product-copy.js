// What a buyer reads about a product, in the language of the store that sells it. The product's
// own fields are written in the offer's language; `texts` holds them in the other languages.

export function storeProductName(product, language) {
  return product?.texts?.[language || 'en']?.name || product?.name;
}

// The purchase text of a product (shortDescription, or else description) in a store language.
export function storeProductDescription(product, language) {
  return product?.texts?.[language || 'en']?.description || product?.shortDescription || product?.description || '';
}

// Product fields a buyer reads, in the store language. `texts.description` is the purchase text:
// it stands for the short description of a product that has one, and for its description
// otherwise. A product with both keeps the long one in `texts.details`.
export function storeProductCopy(product, language) {
  const texts = product?.texts?.[language || 'en'];
  const short = Boolean(product?.shortDescription);
  return {
    name: storeProductName(product, language),
    shortDescription: (short && texts?.description) || product?.shortDescription || '',
    description: (short ? texts?.details : texts?.description) || product?.description || '',
  };
}

// The originals a translation of the product starts from, by the field of `texts` each fills.
export function productOriginals(product) {
  const short = Boolean(product.shortDescription);
  return {
    name: product.name,
    ...(product.shortDescription || product.description ? { description: product.shortDescription || product.description } : {}),
    ...(short && product.description ? { details: product.description } : {}),
  };
}
export const PRODUCT_TEXT_FIELDS = ['name', 'description', 'details'];
