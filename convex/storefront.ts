import { forStore, homeOf, inStoreLanguage, liveStore, offerRows, publicStore, checkoutRecord, purchaseContent } from './lib/landing_records';
import { pixelIds } from '../shared/pixels.js';
import { v } from 'convex/values';
import { presencePage } from './schema';
import { mutation, query, type QueryCtx } from './lib/functions';
import { buildLandingView, buildPostPurchaseView, mainOffer } from './lib/landing_view';
import { liveDeliveries, productDeliverables } from './lib/deliveries';
import { liveSale, offerName, resolveSale, type Sale } from './lib/sale';
import { requireAdmin } from './lib/permissions';
import { storeProductName } from '../shared/product-copy.js';

// Public functions: no session required, so they only return what a visitor may see.

// Loading and unavailable pages may have no published offer to read the language from.
export const getLanguage = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const store = await publicStore(ctx, subdomain);
    return store?.status === 'active' ? store.language ?? 'en' : null;
  },
});

async function classicView(ctx: QueryCtx, store: Sale) {
  const landing = await forStore(ctx, store._id);
  if (!landing?.published) return null;
  return await buildLandingView(ctx, store, landing, await inStoreLanguage(ctx, store, landing.published));
}

// The custom landing published for the store's language: its HTML as pasted, and the prices the page fills it with today.
// A new price shows on the next visit without publishing again.
async function customView(ctx: QueryCtx, store: Sale) {
  const landing = await forStore(ctx, store._id, 'custom');
  const live = landing?.customPublicationId ? await ctx.db.get(landing.customPublicationId) : null;
  const offer = live ? await mainOffer(ctx, store) : null;
  if (!landing || !live || !offer) return null;
  return {
    subdomain: store.subdomain ?? '',
    html: live.html,
    store: { id: store._id, name: store.name, currency: store.currency, language: store.language ?? 'en', metaPixelIds: pixelIds(store.tracking) },
    productName: storeProductName(offer.product, store.language) ?? offer.product.name,
    price: offer.price,
    compareAtPrice: offer.compareAtPrice ?? null,
  };
}

// The store with what it sells. One that is paused, or still lacks something, is not public.
const activeStore = async (ctx: QueryCtx, subdomain: string) => liveSale(ctx, await publicStore(ctx, subdomain));

// What the store's address shows: its one published landing, classic or custom, under the same
// URL whichever it is. null: no landing is live, and the address opens the quiz, the checkout
// or nothing (getCheckout's `home`). index.html asks for it before the app loads.
export const getHome = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const store = await activeStore(ctx, subdomain);
    if (!store) return null;
    // The same order as checkoutRecord (homeOf): the custom landing of the store's language, or the classic one.
    const home = homeOf(await offerRows(ctx, store.offerId), store)?.home;
    const view = home === 'custom' ? await customView(ctx, store) : home === 'landing' ? await classicView(ctx, store) : null;
    return view && (home === 'custom' ? { kind: 'custom' as const, view } : { kind: 'classic' as const, view });
  },
});

// Each landing on its own. Pages cached before getHome (index.html) still ask for getLanding.
export const getLanding = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const store = await activeStore(ctx, subdomain);
    return store ? await classicView(ctx, store) : null;
  },
});

export const getCustom = query({
  args: { subdomain: v.string() },
  handler: async (ctx, { subdomain }) => {
    const store = await activeStore(ctx, subdomain);
    return store ? await customView(ctx, store) : null;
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
    // Same published palette and brand as the landing, so the thank-you page matches it.
    const content = store ? await purchaseContent(ctx, store) : null;

    let deliveries = paid ? await liveDeliveries(ctx, order, transaction.deliveries) : [];
    if (paid && order.parentOrderId) {
      const parentId = order.parentOrderId;
      const parentOrder = await ctx.db.get(parentId);
      const parent = await ctx.db.query('transactions').withIndex('by_order', q => q.eq('orderId', parentId)).first();
      if (parentOrder && parent?.status === 'paid') deliveries = [...await liveDeliveries(ctx, parentOrder, parent.deliveries), ...deliveries];
    }

    let postPurchaseOffer = null;
    if (paid && !order.parentOrderId && sale?.postPurchase.enabled && sale.postPurchase.productId) {
      const children = await ctx.db.query('orders').withIndex('by_parent', q => q.eq('parentOrderId', order._id)).collect();
      if (!children.some(child => child.status === 'paid' || child.status === 'refunded' || child.status === 'needs_review')) {
        postPurchaseOffer = await buildPostPurchaseView(ctx, sale, content ?? undefined);
      }
    }

    return {
      status: transaction.status,
      emailed: paid && (transaction.email?.status === 'pending' || transaction.email?.status === 'sent'),
      isPostPurchase: Boolean(order.parentOrderId),
      storeName: await offerName(ctx, store),
      subdomain: store?.subdomain ?? '',
      metaPixelIds: pixelIds(offer?.tracking),
      currency: order.currency,
      total: order.total,
      // What the buyer paid in their own currency, when Stripe converted the price for them.
      presentment: transaction.presentment ?? null,
      items: order.items.map(item => ({ name: item.name, role: item.role, price: item.price })),
      deliveries,
      postPurchaseOffer,
      presentation: {
        postLabels: content?.postLabels ?? {}, language: store?.language ?? '',
        accentColor: content?.style?.accentColor ?? '',
        brandName: content?.footer?.brandName ?? '',
        termsUrl: content?.footer?.termsUrl ?? '',
        privacyUrl: content?.footer?.privacyUrl ?? '',
      },
    };
  },
});

// /gracias?session_id=preview, for a signed-in admin only: the thank-you page of a store as a
// buyer of its main product and bonuses would see it today, with the published texts and the
// real access links. No order exists: nothing is charged or emailed, no Purchase event is sent,
// and the post-purchase offer (which charges) is left out.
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
    for (const { productId, role, price } of offered) {
      const product = await ctx.db.get(productId);
      if (!product) continue;
      const name = storeProductName(product, store.language) ?? product.name;
      items.push({ name, role, price });
      for (const link of productDeliverables(product, store.language)) deliveries.push({ ...link, productName: name, role, ...(product.coverUrl ? { coverUrl: product.coverUrl } : {}) });
    }
    return {
      status: 'paid' as const, emailed: true, isPostPurchase: false, storeName: store.name, subdomain,
      metaPixelIds: [], currency: store.currency, total: store.offer.price, items, deliveries, postPurchaseOffer: null,
      presentation: {
        postLabels: content?.postLabels ?? {}, language: store.language ?? '',
        accentColor: content?.style?.accentColor ?? '', brandName: content?.footer?.brandName ?? '',
        termsUrl: content?.footer?.termsUrl ?? '', privacyUrl: content?.footer?.privacyUrl ?? '',
      },
    };
  },
});

// The landing asks whether the purchase this browser saved on /gracias is still valid:
// paid (refunds and reviews hide the reminder) and bought in this same store.
// Only a yes or no leaves the server; the links stay behind /gracias.
export const returningPurchase = query({
  args: { subdomain: v.string(), sessionId: v.string() },
  handler: async (ctx, { subdomain, sessionId }) => {
    if (!sessionId.startsWith('cs_') || sessionId.length > 255) return false;
    const store = await publicStore(ctx, subdomain);
    if (!store || store.status !== 'active') return false;
    const transaction = await ctx.db.query('transactions').withIndex('by_session', q => q.eq('stripeCheckoutSessionId', sessionId)).first();
    if (transaction?.status !== 'paid') return false;
    const order = await ctx.db.get(transaction.orderId);
    return order?.storeId === store._id;
  },
});

export const getCheckout = query({args:{subdomain:v.string()},handler:async(ctx,{subdomain})=>{
 const record=await checkoutRecord(ctx,subdomain); if(!record)return null;
 const view=await buildLandingView(ctx,record.store,record.landing,await purchaseContent(ctx,record.store));
 // `home`: what the store's address shows (landing, quiz or checkout), for redirects and back links.
 return view && {...view,home:record.home};
}});
