import { storeProductCopy, storeProductCover } from '../../shared/product-copy.js';
import { mainDiscountPrices, postPurchaseContent } from '../../shared/post-purchase.js';
import type { Doc, QueryCtx } from './functions';
import { discounted, finalPostPurchasePercent } from './pricing';
import { metaSettings } from './meta';
import { pixelIds } from '../../shared/pixels.js';
import { BASE_CURRENCY } from '../../shared/currencies.js';
import type { Sale } from './sale';
import type { PurchaseContent } from './purchase';

// What a store sells, as its public pages receive it. `content` is the offer's checkout as that
// store shows it (lib/purchase.ts purchaseContent).

// The post-purchase offer of a store, for the page of a paid order. No deliverable URLs.
export async function buildPostPurchaseView(ctx: QueryCtx, store: Sale, content?: PurchaseContent) {
  const config = store.postPurchase;
  if (!config.enabled || !config.productId) return null;
  const product = await ctx.db.get(config.productId);
  if (!product) return null;
  const { name, description } = storeProductCopy(product, store.language);
  return {
    ...metaSettings(store.tracking), name, description, coverUrl: storeProductCover(product, store.language), price: config.price, currency: BASE_CURRENCY,
    compareAtPrice: compareAtPrice(config.price, config.compareAtPrice),
    content: { ...postPurchaseContent(content, store.language), language: store.language ?? '', postOptions: content?.postOptions ?? {}, popupOptions: content?.popupOptions ?? {}, checkout: content?.checkout ?? {} },
    ...(config.downsellPercent ? { downsellPercent: config.downsellPercent, downsellPrice: discounted(config.price, config.downsellPercent) } : {}),
    finalPercent: finalPostPurchasePercent(config), finalPrice: discounted(config.price, finalPostPurchasePercent(config)),
  };
}

// How many purchases this store has: the quiz result shows it once there are enough. It comes
// from paid orders, never from a typed value.
async function paidSales(ctx: QueryCtx, store: Doc<'stores'>) {
  const orders = await ctx.db.query('orders').withIndex('by_store', q => q.eq('storeId', store._id)).collect();
  return orders.filter(order => order.status === 'paid' && !order.parentOrderId).length;
}

// Regular (struck-through) price of a product in this store, shown only when it is above `price`.
export function compareAtPrice(price?: number, reference?: number) {
  return price !== undefined && reference !== undefined && reference > price ? reference : undefined;
}

// The store's main product with its price and regular price, as its custom landing shows it.
export async function mainOffer(ctx: QueryCtx, store: Sale) {
  const product = await ctx.db.get(store.offer.mainProductId);
  if (!product) return null;
  return { product, price: store.offer.price, compareAtPrice: compareAtPrice(store.offer.price, store.offer.compareAtPrice) };
}

// The public shape of what a store sells: what the checkout and the quiz show. It never includes
// deliverables.
export async function buildSaleView(ctx: QueryCtx, store: Sale, content: PurchaseContent) {
  const card = async (productId: Doc<'products'>['_id'], price?: number, regular?: number) => {
    const product = await ctx.db.get(productId);
    if (!product) return null;
    const reference = compareAtPrice(price, regular);
    return { productId: product._id, ...storeProductCopy(product, store.language), coverUrl: storeProductCover(product, store.language), featured: product.featured ?? false,
      ...(reference !== undefined ? { compareAtPrice: reference } : {}) };
  };
  const main = await card(store.offer.mainProductId, store.offer.price, store.offer.compareAtPrice);
  if (!main) return null;
  const bonuses = (await Promise.all(store.offer.bonuses.map(async bonus => {
    const product = await card(bonus.productId);
    return product && { ...product, referenceValue: bonus.referenceValue };
  }))).filter(item => item !== null);
  const upsells = (await Promise.all([...store.offer.upsells]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map(async upsell => {
      const product = await card(upsell.productId, upsell.price, upsell.compareAtPrice);
      return product && { ...product, price: upsell.price };
    }))).filter(item => item !== null);

  return {
    subdomain: store.subdomain ?? '',
    content,
    store: { id: store._id, name: content.footer?.brandName || store.mainProductName, currency: BASE_CURRENCY, ...(store.language ? { language: store.language } : {}), metaPixelIds: pixelIds(store.tracking), ...metaSettings(store.tracking) },
    offer: { main: { ...main, price: store.offer.price }, bonuses, upsells },
    downsell: store.downsell?.enabled ? { ...store.downsell, ...mainDiscountPrices(store.offer.price, store.downsell.percent) } : null,
    activity: { sales: await paidSales(ctx, store) },
  };
}
