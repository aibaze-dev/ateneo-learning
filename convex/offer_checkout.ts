import { v } from 'convex/values';
import { internalMutation, mutation, query } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { fail } from './lib/validation';
import { checkoutContent } from './schema';
import { cleanCheckout, publishCheckout, storedCheckout } from './lib/purchase';
import { offerSources, translationOf } from './lib/localize';
import { resolveSale } from './lib/sale';
import { purchaseSender } from './lib/resend';
import { cleanCheckoutColor } from '../shared/checkout-content.js';

// The checkout of an offer: /checkout, /oferta, /post-purchase, their popups, the post-purchase offer
// and the color that paints them. It belongs to the offer, so it is edited and published once
// and every market shows it in its own language.

// What the editor starts from (`draft`) and what buyers see (`published`, null until the first
// publication).
export const get = query({
  args: { offerId: v.id('offers') },
  handler: async (ctx, { offerId }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) return null;
    const sender = purchaseSender();
    return { ...(sender && { sender }), sourceLanguage: offer.sourceLanguage, draft: storedCheckout(offer, true), published: offer.purchasePublished ? storedCheckout(offer) : null };
  },
});

export const saveDraft = mutation({
  args: { offerId: v.id('offers'), content: checkoutContent },
  handler: async (ctx, { offerId, content }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) fail('La oferta ya no existe.');
    await ctx.db.patch(offerId, { purchaseDraft: cleanCheckout(content, offer.sourceLanguage) });
    return offerId;
  },
});

// Publishing shows the draft in every market. A text of it that a market's language still
// lacks stops the publication: the buyers of that market would read it untranslated.
export const publish = mutation({
  args: { offerId: v.id('offers') },
  handler: async (ctx, { offerId }) => {
    await requireAdmin(ctx);
    const offer = await ctx.db.get(offerId);
    if (!offer) fail('La oferta ya no existe.');
    // Checked again in this transaction: a translation may have come back incomplete.
    const { texts } = offerSources(offer, true);
    if (texts.size) {
      for (const market of await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', offerId)).collect()) {
        if (market.language === offer.sourceLanguage) continue;
        const row = await translationOf(ctx, offer, market.language);
        if ([...texts.keys()].some(key => !row?.texts.has(key))) fail('Quedan textos del checkout sin traducir. Revisá Idiomas antes de publicar.');
      }
    }
    await publishCheckout(ctx, offer);
    return offerId;
  },
});

// What the editor needs to show the checkout as one market sells it: what that market sells
// (null until it has a main product with a price) and the translation of its language.
export const preview = query({
  args: { offerId: v.id('offers'), storeId: v.id('stores') },
  handler: async (ctx, { offerId, storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    const offer = await ctx.db.get(offerId);
    if (!offer || store?.offerId !== offerId) fail('El mercado no pertenece a esta oferta.');
    const translation = await translationOf(ctx, offer, store.language);
    return { sale: await resolveSale(ctx, store), texts: [...(translation?.texts ?? [])], media: [...(translation?.media ?? [])] };
  },
});

// The color sent by the agent that built the landing (POST CHECKOUT_COLOR_PATH<offerId> in
// http.ts, which checks the upload token). It goes to the draft: publishing stays in the panel.
// null: no such offer, or the value is not a color.
export const uploadColor = internalMutation({
  args: { offerId: v.string(), color: v.string() },
  handler: async (ctx, { offerId, color }) => {
    const id = ctx.db.normalizeId('offers', offerId);
    const offer = id && await ctx.db.get(id);
    const accentColor = cleanCheckoutColor(color);
    if (!id || !offer || accentColor === null) return null;
    await ctx.db.patch(id, { purchaseDraft: { ...storedCheckout(offer, true), purchaseStyle: { accentColor } } });
    return { color: accentColor, live: (offer.purchasePublished?.purchaseStyle?.accentColor ?? '') === accentColor };
  },
});
