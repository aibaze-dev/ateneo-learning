import { v } from 'convex/values';
import { mutation, query, type Doc, type Id, type MutationCtx } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { cleanText, cleanUrl, fail } from './lib/validation';
import { itemRole, productFiles, productTexts } from './schema';
import { cleanProductTexts } from './lib/product_texts';
import { offerProducts, withRole } from './lib/sale';
import { assertStoresSellable } from './stores';
import { isStoreLanguage } from '../shared/languages.js';

const fields = {
  type: v.union(v.literal('e-book'), v.literal('app')),
  role: itemRole,
  name: v.string(),
  description: v.string(),
  shortDescription: v.optional(v.string()),
  coverUrl: v.string(),
  featured: v.optional(v.boolean()),
  // Name and purchase description per store language; omitted keeps the saved ones.
  texts: v.optional(productTexts),
  // E-book: its files, one list per language. Omitted keeps the saved ones.
  files: v.optional(productFiles),
  // App: the link to it, the same in every language.
  appUrl: v.optional(v.string()),
};

type Role = Doc<'products'>['role'];
// How many products of each role an offer takes.
const ROLE_LIMITS: Record<Role, number> = { main: 1, bonus: 20, upsell: 10, post_purchase: 1 };
const ROLE_FULL: Record<Role, string> = {
  main: 'La oferta ya tiene un producto principal.',
  bonus: 'Usá hasta 20 bonos por oferta.',
  upsell: 'Usá hasta 10 extras por oferta.',
  post_purchase: 'La oferta ya tiene un producto de post-compra.',
};

function cleanFiles(files: typeof productFiles.type) {
  const seen = new Set<string>();
  return files.flatMap(({ language, deliverables }) => {
    if (!isStoreLanguage(language)) fail('Archivos: idioma no disponible.');
    if (seen.has(language)) fail('Archivos: cargá cada idioma una sola vez.');
    seen.add(language);
    if (deliverables.length > 30) fail('Entregables: usá hasta 30 documentos o enlaces por idioma.');
    const cleaned = deliverables.map((link, index) => ({
      ...(link.kind !== undefined ? { kind: link.kind } : {}),
      title: cleanText(link.title, `Entregable ${index + 1}`, 120, true),
      url: cleanUrl(link.url, `Entregable ${index + 1}`, true),
    }));
    return cleaned.length ? [{ language, deliverables: cleaned }] : [];
  });
}

function clean(args: { type: 'e-book' | 'app'; role: Role; name: string; description: string; shortDescription?: string; coverUrl: string; featured?: boolean; texts?: typeof productTexts.type; files?: typeof productFiles.type; appUrl?: string }, saved?: typeof productTexts.type) {
  const app = args.type === 'app';
  return {
    type: args.type,
    role: args.role,
    name: cleanText(args.name, 'Nombre', 120, true),
    description: cleanText(args.description, 'Descripción', 2000),
    coverUrl: cleanUrl(args.coverUrl, 'Portada'),
    ...(args.shortDescription !== undefined ? { shortDescription: cleanText(args.shortDescription, 'Descripción corta', 180) } : {}),
    ...(args.featured !== undefined ? { featured: args.featured } : {}),
    ...(args.texts !== undefined ? { texts: cleanProductTexts(args.texts, saved) } : {}),
    // An app delivers exactly one thing: the link to it. An e-book delivers its files.
    ...(app ? { appUrl: cleanUrl(args.appUrl ?? '', 'Link de la app', true), files: undefined }
      : { appUrl: undefined, ...(args.files !== undefined ? { files: cleanFiles(args.files) } : {}) }),
  };
}

async function checkRoom(ctx: MutationCtx, offerId: Id<'offers'>, role: Role, except?: Id<'products'>) {
  const taken = withRole(await offerProducts(ctx, offerId), role).filter(product => product._id !== except);
  if (taken.length >= ROLE_LIMITS[role]) fail(ROLE_FULL[role]);
  return taken.reduce((max, product) => Math.max(max, product.position + 1), 0);
}

export const list = query({
  args: { offerId: v.id('offers') },
  handler: async (ctx, { offerId }) => {
    await requireAdmin(ctx);
    return await offerProducts(ctx, offerId);
  },
});

export const get = query({
  args: { id: v.id('products') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    return await ctx.db.get(id);
  },
});

export const create = mutation({
  args: { offerId: v.id('offers'), ...fields },
  handler: async (ctx, { offerId, ...args }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(offerId))) fail('La oferta ya no existe.');
    const position = await checkRoom(ctx, offerId, args.role);
    const id = await ctx.db.insert('products', { offerId, position, ...clean(args) });
    // A new bonus is sold by every store at once: it needs its file in each of their languages.
    await assertStoresSellable(ctx, offerId);
    return id;
  },
});

// Without its product there is no post-purchase offer to show: the offer stops showing it, so
// one added later is not offered until the seller turns it on.
async function hidePostPurchase(ctx: MutationCtx, offerId: Id<'offers'>) {
  const offer = await ctx.db.get(offerId);
  if (offer?.postPurchase.enabled) await ctx.db.patch(offerId, { postPurchase: { ...offer.postPurchase, enabled: false } });
}

export const update = mutation({
  args: { id: v.id('products'), ...fields },
  handler: async (ctx, { id, ...args }) => {
    await requireAdmin(ctx);
    const existing = await ctx.db.get(id);
    if (!existing) fail('El producto ya no existe.');
    // A product that changes role goes to the end of its new group.
    const position = args.role === existing.role ? existing.position : await checkRoom(ctx, existing.offerId, args.role, id);
    await ctx.db.patch(id, { position, ...clean(args, existing.texts) });
    if (existing.role === 'post_purchase' && args.role !== 'post_purchase') await hidePostPurchase(ctx, existing.offerId);
    await assertStoresSellable(ctx, existing.offerId);
    return id;
  },
});

// The order of the bonuses or the extras, as the buyer sees them.
export const reorder = mutation({
  args: { offerId: v.id('offers'), role: itemRole, ids: v.array(v.id('products')) },
  handler: async (ctx, { offerId, role, ids }) => {
    await requireAdmin(ctx);
    const current = withRole(await offerProducts(ctx, offerId), role);
    if (ids.length !== current.length || new Set(ids).size !== ids.length || ids.some(id => !current.some(product => product._id === id))) {
      fail('El orden no coincide con los productos de la oferta. Recargá la página.');
    }
    for (const [position, id] of ids.entries()) await ctx.db.patch(id, { position });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id('products') },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    const product = await ctx.db.get(id);
    if (!product) return null;
    const stores = await ctx.db.query('stores').withIndex('by_offer', q => q.eq('offerId', product.offerId)).collect();
    for (const store of stores) {
      if (store.prices.some(entry => entry.productId === id)) await ctx.db.patch(store._id, { prices: store.prices.filter(entry => entry.productId !== id) });
    }
    if (product.role === 'post_purchase') await hidePostPurchase(ctx, product.offerId);
    await ctx.db.delete(id);
    // Without its main product an active store has nothing to sell.
    await assertStoresSellable(ctx, product.offerId);
    return null;
  },
});
