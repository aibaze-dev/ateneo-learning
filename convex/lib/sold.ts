import type { Doc } from './functions';

// What a market sells of its offer. Kept apart from sale.ts, with no imports of its own, so the
// translations (localize.ts, product_texts.ts) and the sale read the same rule without a cycle.
type Product = Pick<Doc<'products'>, '_id' | 'role'>;
type Prices = Pick<Doc<'stores'>, 'prices'>;
type Offer = Pick<Doc<'offers'>, 'postPurchase'> | null | undefined;

// The products a store charges for: the ones with a price in its table.
export const pricedIds = (store: Prices) => new Set(store.prices.filter(entry => entry.price).map(entry => entry.productId as string));

// The main product and the bonuses are the bundle: every market sells them. An extra and the
// post-purchase product are charged apart, and the latter only while the offer shows it.
const chargedApart = (product: Product) => product.role !== 'main' && product.role !== 'bonus';
const shown = (product: Product, offer: Offer) => product.role !== 'post_purchase' || Boolean(offer?.postPurchase.enabled);

// Whether a buyer of this store can receive the product: the bundle always, an extra when it has
// a price here, and the post-purchase product when it has one and the offer shows it.
export function soldIn(product: Product, store: Prices, offer: Offer, priced = pricedIds(store)) {
  return !chargedApart(product) || (priced.has(product._id) && shown(product, offer));
}

// A product the store would sell and does not, only because it has no price here.
export function lacksPrice(product: Product, store: Prices, offer: Offer, priced = pricedIds(store)) {
  return chargedApart(product) && shown(product, offer) && !priced.has(product._id);
}
