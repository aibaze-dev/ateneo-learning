import { homeOf, liveStore, offerRows, checkoutRecord } from './lib/landing_records';
import { publicStore } from './lib/address';
import { purchaseContent } from './lib/purchase';
import { purchaseEventId, purchasePixels } from './lib/meta';
import { pixelIds } from '../shared/pixels.js';
import { BASE_CURRENCY } from '../shared/currencies.js';
import { v } from 'convex/values';
import { presencePage } from './schema';
import { mutation, query, type Doc, type QueryCtx } from './lib/functions';
import { buildSaleView, buildPostPurchaseView, mainOffer } from './lib/sale_view';
import { liveDeliveries, productDeliverables } from './lib/deliveries';
import { tookPostPurchase, unlockedStage } from './lib/post_purchase';
import { liveSale, publicStoreName, resolveSale, type Sale } from './lib/sale';
import { requireAdmin } from './lib/permissions';
import { storeProductCover, storeProductName } from '../shared/product-copy.js';
import { purchasePresentation } from '../shared/checkout-content.js';

// Public functions: no session required, so they only return what a visitor may see.

// Loading and unavailable pages may have no published offer to read the language from.
export const getLanguage = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const store = await publicStore(ctx, subdomain);
    return store?.status === 'active' ? store.language ?? 'en' : null;
  },
});

// A store's published custom landing (`landing`: its row): the HTML as pasted, and the prices
// the page fills it with today. A new price shows on the next visit without publishing again.
async function customView(ctx: QueryCtx, store: Sale, landing: Doc<'landings'>) {
  const live = landing.customPublicationId ? await ctx.db.get(landing.customPublicationId) : null;
  const offer = live ? await mainOffer(ctx, store) : null;
  if (!live || !offer) return null;
  return {
    subdomain: store.subdomain ?? '',
    html: live.html,
    ...(landing.landingBriefId ? { landingBriefId: landing.landingBriefId } : {}),
    store: { id: store._id, name: store.mainProductName, currency: BASE_CURRENCY, language: store.language ?? 'en', metaPixelIds: pixelIds(store.tracking) },
    productName: store.mainProductName,
    price: offer.price,
    compareAtPrice: offer.compareAtPrice ?? null,
  };
}

// The store with what it sells. One that is paused, or still lacks something, is not public.
const activeStore = async (ctx: QueryCtx, subdomain: string) => liveSale(ctx, await publicStore(ctx, subdomain));

// The custom landing a store's address shows. null: none is live, and the address opens the quiz,
// the checkout or nothing (getCheckout's `home`). index.html asks for it before the app loads.
export const getHome = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const store = await activeStore(ctx, subdomain);
    if (!store) return null;
    // The same order as checkoutRecord (homeOf).
    const shown = homeOf(await offerRows(ctx, store.offerId), store);
    return shown?.home === 'custom' ? await customView(ctx, store, shown.landing) : null;
  },
});

const PRESENCE_KEEP_MS = 600_000;

// Public storefronts send the page each visitor is on: the panel shows who is there right now.
export const heartbeat = mutation({
  args: { subdomain: v.string(), sessionId: v.string(), page: presencePage },
  handler: async (ctx, { subdomain, sessionId, page }) => {
    if (!/^[A-Za-z0-9-]{16,64}$/.test(sessionId)) return null;
    const store = await liveStore(ctx, subdomain);
    if (!store) return null;
    const now = Date.now();
    const stale = await ctx.db.query('checkoutPresence').withIndex('by_store_seen', q => q.eq('storeId', store._id).lt('seenAt', now - PRESENCE_KEEP_MS)).take(20);
    for (const row of stale) await ctx.db.delete(row._id);
    const row = await ctx.db.query('checkoutPresence').withIndex('by_store_session', q => q.eq('storeId', store._id).eq('sessionId', sessionId)).first();
    const update = { seenAt: now, page };
    if (row) {
      await ctx.db.patch(row._id, update);
      return null;
    }
    await ctx.db.insert('checkoutPresence', { storeId: store._id, sessionId, ...update });
    return null;
  },
});

// What another order of the same buyer hands over: nothing until its own payment is confirmed.
async function paidDeliveries(ctx: QueryCtx, order: Doc<'orders'> | null) {
  const transaction = order && await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', order._id)).first();
  return order && transaction?.status === 'paid' ? await liveDeliveries(ctx, order, transaction.deliveries) : [];
}

// The Stripe session id from the return URL is the only key to this screen. Links are
// returned only while the server has the payment confirmed.
export const getDelivery = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    if (!sessionId.startsWith('cs_')) return null;
    const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    const order = transaction && await ctx.db.get(transaction.orderId);
    if (!transaction || !order) return null;
    const store = await ctx.db.get(order.storeId);
    // What the store sells today, for the post-purchase offer. The delivery itself never depends
    // on it: a store that stopped selling still hands over what was bought.
    const sale = await liveSale(ctx, store);
    const offer = store && await ctx.db.get(store.offerId);
    const paid = transaction.status === 'paid';
    // The color and the brand of the checkout, so the thank-you page matches it.
    const content = store ? await purchaseContent(ctx, store) : null;

    let deliveries = paid ? await liveDeliveries(ctx, order, transaction.deliveries) : [];
    if (paid && order.parentOrderId) deliveries = [...await paidDeliveries(ctx, await ctx.db.get(order.parentOrderId)), ...deliveries];

    let postPurchaseOffer = null;
    if (paid && !order.parentOrderId) {
      const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect();
      // The emails and the browser lead back to the first purchase: it also hands over the second.
      for (const child of children) deliveries.push(...await paidDeliveries(ctx, child));
      if (sale?.postPurchase.enabled && !await tookPostPurchase(ctx, order, children, sale.postPurchase.productId)) {
        const view = await buildPostPurchaseView(ctx, sale, content ?? undefined);
        const resumePayment = order.postPaymentStartedAt !== undefined || children.some(child =>
          child.checkoutStartedAt !== undefined || child.status === 'failed' || child.status === 'expired');
        postPurchaseOffer = view && { ...view, stage: unlockedStage(order, sale.postPurchase), resumePayment,
          ...(resumePayment && order.buyer ? { buyer: order.buyer } : {}) };
      }
    }

    return {
      status: transaction.status,
      emailed: paid && (transaction.email?.status === 'pending' || transaction.email?.status === 'sent'),
      isPostPurchase: Boolean(order.parentOrderId),
      storeName: await publicStoreName(ctx, sale ?? store, content?.footer?.brandName, order.items),
      subdomain: store?.subdomain ?? '',
      metaPixelIds: pixelIds(offer?.tracking),
      ...(paid ? {
        purchaseEventId: await purchaseEventId(transaction._id),
        purchasePixelIds: purchasePixels(pixelIds(offer?.tracking), transaction),
      } : {}),
      currency: order.currency,
      total: order.total,
      items: order.items.map(item => ({ name: item.name, role: item.role, price: item.price })),
      deliveries,
      postPurchaseOffer,
      presentation: purchasePresentation(content, store?.language),
    };
  },
});

// /post-purchase?session_id=preview, for a signed-in admin only: the thank-you page of a store as a
// buyer of its main product and bonuses would see it today, with the published texts and the
// real access links. No order exists: nothing is charged or emailed, no Purchase event is sent,
// and the post-purchase offer is shown but cannot be paid (`startPostPurchase` finds no purchase).
export const previewDelivery = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    await requireAdmin(ctx);
    const found = await publicStore(ctx, subdomain);
    const store = found && await resolveSale(ctx, found);
    if (!store) return null;
    const content = await purchaseContent(ctx, store);
    const offered = [{ productId: store.offer.mainProductId, role: 'main' as const, price: store.offer.price }, ...store.offer.bonuses.map(bonus => ({ productId: bonus.productId, role: 'bonus' as const, price: 0 }))];
    const items = [], deliveries = [];
    const post = store.postPurchase.enabled ? await buildPostPurchaseView(ctx, store, content) : null;
    for (const { productId, role, price } of offered) {
      const product = await ctx.db.get(productId);
      if (!product) continue;
      const name = storeProductName(product, store.language) ?? product.name;
      items.push({ name, role, price });
      const coverUrl = storeProductCover(product, store.language);
      for (const link of productDeliverables(product, store.language)) deliveries.push({ ...link, productName: name, role, ...(coverUrl ? { coverUrl } : {}) });
    }
    return {
      status: 'paid' as const, emailed: true, isPostPurchase: false, storeName: content.footer?.brandName || store.mainProductName, subdomain,
      metaPixelIds: [], currency: BASE_CURRENCY, total: store.offer.price, items, deliveries, postPurchaseOffer: post && { ...post, stage: 'offer' as const },
      presentation: purchasePresentation(content, store.language),
    };
  },
});

export const getCheckout = query({args:{subdomain:v.string()},handler:async(ctx,{subdomain})=>{
 const record=await checkoutRecord(ctx,subdomain); if(!record)return null;
 const view=await buildSaleView(ctx,record.store,await purchaseContent(ctx,record.store));
 // `home`: what the store's address shows (custom landing, quiz or checkout), for redirects and back links.
 return view && {...view,home:record.home};
}});
