import type { Doc, MutationCtx } from './functions';
import { setAddress } from './address';
import { queueProducts } from './product_texts';
import { offerProducts, withRole } from './sale';
import { cleanAmount, fail } from './validation';
import type { storePrice } from '../schema';
import { storeProductName } from '../../shared/product-copy.js';
import { BASE_CURRENCY, maxCharge, overStripeLimit } from '../../shared/currencies.js';

// A market of an offer is a store: the offer in one language, with its own address and prices.

// The original market is the one in the offer's own language: the checkout and the products are
// written in it, and the markets opened later take their prices and their quiz from it.
export const isOriginalMarket = (store: Pick<Doc<'stores'>, 'language'>, offer: Pick<Doc<'offers'>, 'sourceLanguage'>) => store.language === offer.sourceLanguage;
type Price = typeof storePrice.type;

// One entry per product of the offer, each cleaned by its role. An extra or a post-purchase
// product without a price is not offered in this store; a bonus is free and only has a value.
// Every store prices in the base currency: the most Stripe charges in it is the ceiling.
export function cleanPrices(prices: Price[], products: Doc<'products'>[]) {
  const seen = new Set<string>();
  const currency = BASE_CURRENCY;
  const most = maxCharge(currency);
  const cleaned = prices.flatMap(entry => {
    const product = products.find(item => item._id === entry.productId);
    if (!product) fail('Uno de los productos ya no está en la oferta. Recargá la página.');
    if (seen.has(entry.productId)) fail('Precios: cada producto va una sola vez.');
    seen.add(entry.productId);
    const name = storeProductName(product, undefined);
    // A struck-through amount is never charged, but it is shown as money: it has the same ceiling.
    if (entry.reference !== undefined && Number.isSafeInteger(entry.reference) && entry.reference > most) fail(`«${name}»: el valor de referencia supera el máximo de cobro en ${currency}.`);
    if (product.role === 'bonus') {
      return entry.reference === undefined ? [] : [{ productId: entry.productId, reference: cleanAmount(entry.reference, `Valor de «${name}»`, 0, most) }];
    }
    // A price above what Stripe charges is told apart below, with the basket it belongs to.
    const price = entry.price === undefined ? undefined : cleanAmount(entry.price, `Precio de «${name}»`, 1, Number.MAX_SAFE_INTEGER);
    const reference = entry.reference === undefined ? undefined : cleanAmount(entry.reference, `Precio de referencia de «${name}»`, 1, most);
    if (price !== undefined && reference !== undefined && reference <= price) fail('El precio de referencia debe ser mayor al precio de venta.');
    return price === undefined && reference === undefined ? [] : [{ productId: entry.productId, ...(price !== undefined ? { price } : {}), ...(reference !== undefined ? { reference } : {}) }];
  });
  // Each potential payment on its own: the basket with every extra, and the post-purchase offer.
  const priceOf = (role: Doc<'products'>['role']) => withRole(products, role).reduce((sum, product) => sum + (cleaned.find(entry => entry.productId === product._id)?.price ?? 0), 0);
  if (overStripeLimit(priceOf('main') + priceOf('upsell'), currency) || overStripeLimit(priceOf('post_purchase'), currency)) {
    fail('El total con extras o la oferta post-compra supera el máximo de cobro en ' + currency + '.');
  }
  return cleaned;
}

// The products whose charged price differs between two price tables of a store, with the price
// before and after. A struck-through reference is not a price: changing it alone is no change.
export function priceChanges(before: Price[], after: Price[]) {
  const priceOf = (prices: Price[], productId: Price['productId']) => prices.find(entry => entry.productId === productId)?.price;
  return [...new Set([...before, ...after].map(entry => entry.productId))].flatMap(productId => {
    const oldPrice = priceOf(before, productId);
    const newPrice = priceOf(after, productId);
    return oldPrice === newPrice ? [] : [{ productId, ...(oldPrice !== undefined ? { oldPrice } : {}), ...(newPrice !== undefined ? { newPrice } : {}) }];
  });
}

type Market = { language: Doc<'stores'>['language']; subdomain?: string; prices?: Price[]; status?: Doc<'stores'>['status'] };
// Opens a store: the only place one is created. Without
// `prices`, it starts with what the offer's original market has of its own: the price table,
// which decides the extras, the post-purchase offer and the struck-through prices its checkout
// shows, and the checkout opened on its own. With `prices`, the caller sets the store up itself
// and nothing is copied.
export async function openStore(ctx: MutationCtx, offer: Doc<'offers'>, market: Market) {
  const siblings = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offer._id)).collect();
  if (siblings.some(store => store.language === market.language)) fail('Esta oferta ya tiene un mercado en ese idioma.');
  const products = await offerProducts(ctx, offer._id);
  const original = market.prices ? undefined : siblings.find(store => isOriginalMarket(store, offer));
  // A product the offer no longer has is left out.
  const inherited = original?.prices.filter(entry => products.some(product => product._id === entry.productId)) ?? [];
  const prices = cleanPrices(market.prices ?? inherited, products);
  // Born active: it starts selling on its own once it lacks nothing (lib/sale.ts isSelling).
  const id = await ctx.db.insert('stores', { offerId: offer._id, language: market.language, status: market.status ?? 'active', prices, ...(original?.directCheckout ? { directCheckout: true } : {}) });
  await queueProducts(ctx, offer, market.language, 60000);
  if (market.subdomain?.trim()) await setAddress(ctx, id, market.subdomain);
  return id;
}
