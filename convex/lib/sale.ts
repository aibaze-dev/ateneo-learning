import type { Doc, Id, QueryCtx } from './functions';
import { fail } from './validation';
import { productDeliverables } from './deliveries';
import { stripeAmount } from '../../shared/currencies.js';
import { findLanguage } from '../../shared/languages.js';
import { storeProductName } from '../../shared/product-copy.js';
import { downsellTexts, localized, translationOf } from './localize';

type Product = Doc<'products'>;
type Role = Product['role'];

// A store with what it sells today: the structure of its offer (products by role, discounts,
// pixels) and this store's own prices. Every amount is in the store's currency.
export type Sale = Doc<'stores'> & {
  // The offer's: a store has no name of its own.
  name: string;
  offer: {
    mainProductId: Id<'products'>;
    price: number;
    compareAtPrice?: number;
    bonuses: { productId: Id<'products'>; referenceValue?: number }[];
    upsells: { productId: Id<'products'>; price: number; displayOrder: number; compareAtPrice?: number }[];
  };
  postPurchase: { enabled: boolean; productId?: Id<'products'>; price: number; downsellPercent?: number };
  downsell?: Doc<'offers'>['downsell'];
  tracking: Doc<'offers'>['tracking'];
};

const ROLE_ORDER: Role[] = ['main', 'bonus', 'upsell', 'post_purchase'];

// The products of an offer: main first, then bonuses, extras and the post-purchase product, each
// group in the order the seller gave it.
export async function offerProducts(ctx: QueryCtx, offerId: Id<'offers'>) {
  const products = await ctx.db.query('products').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
  return products.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.position - b.position || a._creationTime - b._creationTime);
}

export const withRole = (products: Product[], role: Role) => products.filter(product => product.role === role);

// null while the offer has no main product or this store has no price for it: there is nothing
// to sell yet. An extra without a price is not offered in this store, and neither is the
// post-purchase product.
export async function resolveSale(ctx: QueryCtx, store: Doc<'stores'>): Promise<Sale | null> {
  const offer = await ctx.db.get(store.offerId);
  if (!offer) return null;
  const products = await offerProducts(ctx, store.offerId);
  const prices = new Map(store.prices.map(entry => [entry.productId as string, entry]));
  const main = withRole(products, 'main')[0];
  const mainPrice = main && prices.get(main._id)?.price;
  if (!main || !mainPrice) return null;
  const post = withRole(products, 'post_purchase')[0];
  const postPrice = post && prices.get(post._id)?.price;
  // The popup of the downsell, as this store's language reads it.
  const translation = await translationOf(ctx, offer, store.language);
  const shown = localized({
    backPopup: offer.downsell && downsellTexts(offer.downsell),
    videoUrl: offer.downsell?.videoUrl,
  }, translation);
  return {
    ...store,
    name: offer.name,
    offer: {
      mainProductId: main._id,
      price: mainPrice,
      compareAtPrice: prices.get(main._id)?.reference,
      bonuses: withRole(products, 'bonus').map(product => ({ productId: product._id, referenceValue: prices.get(product._id)?.reference })),
      upsells: withRole(products, 'upsell').flatMap(product => {
        const entry = prices.get(product._id);
        return entry?.price ? [{ productId: product._id, price: entry.price, compareAtPrice: entry.reference }] : [];
      }).map((upsell, displayOrder) => ({ ...upsell, displayOrder })),
    },
    postPurchase: {
      enabled: Boolean(offer.postPurchase.enabled && post && postPrice),
      productId: post?._id,
      price: postPrice ?? 0,
      ...(offer.postPurchase.downsellPercent ? { downsellPercent: offer.postPurchase.downsellPercent } : {}),
    },
    downsell: offer.downsell && { ...offer.downsell, ...shown.backPopup, ...(shown.videoUrl ? { videoUrl: shown.videoUrl } : {}) } as typeof offer.downsell,
    tracking: offer.tracking,
  };
}

// A store has no name of its own: it is its offer in one market, and is called like the offer.
export async function offerName(ctx: QueryCtx, store: Pick<Doc<'stores'>, 'offerId'> | null | undefined) {
  return store ? (await ctx.db.get(store.offerId))?.name ?? '' : '';
}
// A store as the panel names it next to others: stores of one offer share its name and differ
// in their market.
export async function marketName(ctx: QueryCtx, store: Pick<Doc<'stores'>, 'offerId' | 'language' | 'currency'>) {
  return `${await offerName(ctx, store)} · ${store.language.toUpperCase()} ${store.currency}`;
}

// Stripe refuses charges above a maximum that depends on the currency.
const stripeLimit = (currency: string) => currency === 'IDR' ? 999_999_999_999 : currency === 'COP' ? 9_999_999_999 : currency === 'INR' ? 999_999_999 : 99_999_999;
export const overStripeLimit = (amount: number, currency: string) => stripeAmount(amount, currency) > stripeLimit(currency);
// The largest amount of this currency (in its minor unit) one charge takes.
export const maxCharge = (currency: string) => Math.floor(stripeLimit(currency) / stripeAmount(1, currency));

// What a store still needs before it can sell, in the order the seller fixes it. Empty: ready.
export async function storeProblems(ctx: QueryCtx, store: Pick<Doc<'stores'>, 'offerId' | 'language' | 'prices'>) {
  const products = await offerProducts(ctx, store.offerId);
  const offer = await ctx.db.get(store.offerId);
  const main = withRole(products, 'main')[0];
  if (!main) return ['Agregá el producto principal de la oferta.'];
  const priced = new Set(store.prices.filter(entry => entry.price).map(entry => entry.productId as string));
  const problems: string[] = [];
  if (!priced.has(main._id)) problems.push('Cargá el precio del producto principal en esta tienda.');
  const language = findLanguage(store.language)?.name ?? store.language;
  // Everything a buyer of this store can receive, as resolveSale sells it: the main product and
  // the bonuses always, an extra when it has a price here, and the post-purchase product when it
  // has one and the offer shows it.
  for (const product of products) {
    const sold = product.role === 'main' || product.role === 'bonus' || (priced.has(product._id) && (product.role !== 'post_purchase' || offer?.postPurchase.enabled));
    if (!sold) continue;
    if (productDeliverables(product, store.language).length === 0) problems.push(`«${storeProductName(product, store.language)}» no tiene archivo en ${language}.`);
  }
  return problems;
}

// A store is born active and sells as soon as it lacks nothing: `status` is the seller's switch
// to take it off the air ('draft'), not a step to complete. Until it has its main product, its
// price and every file it would hand over, an active store is not public either, so it never
// charges for something it cannot deliver.
export async function isSelling(ctx: QueryCtx, store: Doc<'stores'> | null | undefined) {
  return Boolean(store) && store!.status === 'active' && (await storeProblems(ctx, store!)).length === 0;
}
// What a store sells to the public: nothing while it is paused or still lacks something.
export async function liveSale(ctx: QueryCtx, store: Doc<'stores'> | null | undefined) {
  return store && await isSelling(ctx, store) ? await resolveSale(ctx, store) : null;
}

// Editing an offer never takes a store that is selling off the air, nor leaves it selling
// something it cannot deliver. Call it before the change and run what it returns after it: the
// change is refused with what that store would lack. Stores that are not selling yet (still
// being set up, or paused) are free to change.
export async function keepSelling(ctx: QueryCtx, offerId: Id<'offers'>) {
  const selling: Id<'stores'>[] = [];
  for (const store of await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect()) {
    if (await isSelling(ctx, store)) selling.push(store._id);
  }
  return async () => {
    for (const id of selling) {
      const store = await ctx.db.get(id);
      const [problem] = store ? await storeProblems(ctx, store) : [];
      if (store && problem) fail(`${await marketName(ctx, store)} está activa y quedaría sin poder vender: ${problem} Corregilo o pasala a borrador antes de este cambio.`);
    }
  };
}
