import { v } from 'convex/values';
import { internalMutation, internalQuery, mutation, query, type Doc, type Id, type MutationCtx, type QueryCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { customColors, forStore, isLiveSales, offerRows, resolveAddress, storedPurchase } from './lib/landing_records';
import { mainOffer } from './lib/landing_view';
import { resolveSale } from './lib/sale';
import { fail } from './lib/validation';
import { EMPTY_CONTENT } from '../src/templates/content.js';
import { storeProductName } from '../shared/product-copy.js';
import { CUSTOM_COLOR_ERROR, cleanCustomColor, cleanCustomHtml, customPending, customPriceValues, discountParts, validateCustomHtml } from '../shared/custom-landing.js';

// Custom landing: HTML pasted by the seller (shared/custom-landing.js holds its contract).
// The row keeps template 'custom' and an empty classic `draft`, as the quiz's does. The HTML
// itself lives in customLandingHtml: the row points to its draft and to what is live, and both
// point to the same document while there is nothing new to publish.

// A pasted answer may come inside a Markdown code fence: only the HTML in it is kept.
const checked = (pasted: string) => {
  const html = cleanCustomHtml(pasted);
  const errors = validateCustomHtml(html);
  if (errors.length) fail(errors.join(' '));
  return html;
};

// The prices the page is filled with. `sale` is null while the store has no main product or no price for it.
async function storePrices(ctx: QueryCtx, store: Doc<'stores'>) {
  const sale = await resolveSale(ctx, store);
  const offer = sale && await mainOffer(ctx, sale);
  return { sale, offer, price: sale?.offer.price ?? 0, compareAtPrice: offer?.compareAtPrice ?? null };
}

// Everything the editor needs: the row, the address and the store's data for the prompt and the preview.
export const get = query({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    if (!store) return null;
    const landing = await forStore(ctx, storeId, 'custom');
    const { sale, offer, price, compareAtPrice } = await storePrices(ctx, store);
    const bonuses = [];
    // Images the store already has, for the prompt: the agent uses them instead of leaving gaps.
    const images: { label: string; url: string }[] = [];
    if (offer?.product.coverUrl) images.push({ label: `Portada de ${storeProductName(offer.product, store.language) ?? offer.product.name}`, url: offer.product.coverUrl });
    for (const bonus of sale?.offer.bonuses ?? []) {
      const product = await ctx.db.get(bonus.productId);
      if (!product) continue;
      const name = storeProductName(product, store.language) ?? product.name;
      bonuses.push(name);
      if (product.coverUrl) images.push({ label: `Portada del bono ${name}`, url: product.coverUrl });
    }
    const draft = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
    const classic = await forStore(ctx, storeId);
    const checkout = await ctx.db.get(store.offerId);
    return {
      landing,
      html: draft?.html ?? '',
      // The color of the purchase pages sent with this landing, and the checkout's own color,
      // which wins over it: the editor says so.
      color: landing?.customDraftColor ?? '',
      // Without a color of its own, a market in another language is painted like the original
      // one: with the color buyers see there today.
      originalColor: landing?.customDraftColor ? '' : (await customColors(ctx, await offerRows(ctx, store.offerId), store)).original ?? '',
      checkoutColor: cleanCustomColor((await storedPurchase(ctx, store, true)).purchaseStyle?.accentColor ?? '') ?? '',
      live: Boolean(landing?.customPublicationId),
      // Publishing here replaces it: the editor says so on the button.
      classicLive: Boolean(classic && isLiveSales(classic)),
      pending: customPending(landing),
      // The language the prompt asks for: each language of the offer has its own HTML.
      language: store.language,
      subdomain: store.subdomain ?? '',
      store: { id: store._id, name: sale?.mainProductName ?? '', language: store.language ?? 'en', currency: store.currency },
      productName: sale?.mainProductName ?? '',
      bonuses,
      images,
      price,
      compareAtPrice,
    };
  },
});

// Saves the HTML as the store's draft. What buyers see only changes on publish.
async function saveDraft(ctx: MutationCtx, storeId: Id<'stores'>, pasted: string, requested?: string) {
  const html = checked(pasted);
  await resolveAddress(ctx, storeId, requested);
  const store = (await ctx.db.get(storeId))!;
  // Pasted HTML is not translated: each language of the offer has its own block.
  const landing = await forStore(ctx, storeId, 'custom');
  const landingId = landing?._id ?? await ctx.db.insert('landings', { offerId: store.offerId, language: store.language, template: 'custom', draft: EMPTY_CONTENT as Doc<'landings'>['draft'] });
  const draft = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
  if (draft?.html === html) return landingId;
  const live = landing?.customPublicationId ? await ctx.db.get(landing.customPublicationId) : null;
  const ownDraft = draft && draft._id !== live?._id ? draft : null;
  if (live?.html === html) {
    // Back to what is live: nothing is left to publish.
    if (ownDraft) await ctx.db.delete(ownDraft._id);
    await ctx.db.patch(landingId, { customDraftId: live._id });
  } else if (ownDraft) {
    await ctx.db.patch(ownDraft._id, { html });
  } else {
    // The live HTML is never edited in place: a new draft sits next to it until it is published.
    await ctx.db.patch(landingId, { customDraftId: await ctx.db.insert('customLandingHtml', { offerId: store.offerId, landingId, html }) });
  }
  return landingId;
}

export const save = mutation({
  args: { storeId: v.id('stores'), html: v.string(), subdomain: v.optional(v.string()) },
  handler: async (ctx, { storeId, html, subdomain }) => {
    await requireAdmin(ctx);
    return saveDraft(ctx, storeId, html, subdomain);
  },
});

// The color of the purchase pages that goes with the draft; '' takes it away. Like the HTML, it
// reaches buyers on publish. It needs the landing it belongs to: without a draft there is none.
async function saveColor(ctx: MutationCtx, storeId: Id<'stores'>, value: string) {
  const color = cleanCustomColor(value);
  if (color === null) fail(CUSTOM_COLOR_ERROR);
  const landing = await forStore(ctx, storeId, 'custom');
  if (!landing?.customDraftId) return null;
  await ctx.db.patch(landing._id, { customDraftColor: color || undefined });
  return { color, live: Boolean(landing.customPublicationId), pending: customPending({ ...landing, customDraftColor: color || undefined }) };
}

export const setColor = mutation({
  args: { storeId: v.id('stores'), color: v.string() },
  handler: async (ctx, { storeId, color }) => {
    await requireAdmin(ctx);
    return await saveColor(ctx, storeId, color) ?? fail('Guardá el HTML de la landing antes de elegir su color.');
  },
});

// The same from the agent that uploaded the landing (POST CUSTOM_COLOR_PATH<storeId> in http.ts,
// which checks the upload token). null: no such store; `draft: false`: it has no landing yet.
export const uploadColor = internalMutation({
  args: { storeId: v.string(), color: v.string() },
  handler: async (ctx, { storeId, color }) => {
    const store = await storeAt(ctx, storeId);
    if (!store) return null;
    return await saveColor(ctx, store._id, color) ?? { draft: false as const };
  },
});

// The store an upload's address names. The id comes from a URL: null when it is not a store.
async function storeAt(ctx: QueryCtx, storeId: string) {
  const id = ctx.db.normalizeId('stores', storeId);
  return id ? ctx.db.get(id) : null;
}

// Direct upload (POST CUSTOM_UPLOAD_PATH<storeId> in http.ts, which checks the upload token): the
// agent that built the landing sends its file, so the HTML is never retyped. It only saves the
// draft; publishing stays in the panel.
// `hidden`: what this store does not show today for lack of a regular price, so a missing
// banner is explained to the sender instead of looking like lost content.
export const upload = internalMutation({
  args: { storeId: v.string(), html: v.string() },
  handler: async (ctx, { storeId, html }) => {
    const store = await storeAt(ctx, storeId);
    if (!store) return null;
    const landing = await ctx.db.get(await saveDraft(ctx, store._id, html));
    const { hasDiscount } = customPriceValues({ ...await storePrices(ctx, store), currency: store.currency });
    return {
      live: Boolean(landing?.customPublicationId),
      pending: customPending(landing),
      hidden: hasDiscount ? [] : discountParts(cleanCustomHtml(html)),
    };
  },
});

// The draft read back by whoever uploads (GET on the same address): the file itself, to keep
// polishing from what the store has, and what the store fills it with, to see it as the buyer
// would. `html` is null while the store has no custom draft.
export const draft = internalQuery({
  args: { storeId: v.string() },
  handler: async (ctx, { storeId }) => {
    const store = await storeAt(ctx, storeId);
    if (!store) return null;
    const landing = await forStore(ctx, store._id, 'custom');
    const saved = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
    const { offer, price, compareAtPrice } = await storePrices(ctx, store);
    return {
      html: saved?.html ?? null,
      language: store.language,
      currency: store.currency,
      price,
      compareAtPrice,
      title: offer ? storeProductName(offer.product, store.language) ?? offer.product.name : '',
    };
  },
});

export const publish = mutation({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const landing = await forStore(ctx, storeId, 'custom');
    const draft = landing?.customDraftId ? await ctx.db.get(landing.customDraftId) : null;
    if (!landing || !draft) fail('Guardá el HTML antes de publicar.');
    checked(draft.html);
    // In the stores of this language it takes the place of the classic landing, which stays
    // published for the other languages and comes back here if this one is unpublished.
    if (landing.customPublicationId && landing.customPublicationId !== draft._id) await ctx.db.delete(landing.customPublicationId);
    await ctx.db.patch(landing._id, { customPublicationId: draft._id, customPublicationColor: landing.customDraftColor, publishedAt: Date.now() });
    const store = (await ctx.db.get(storeId))!;
    return landing._id;
  },
});
