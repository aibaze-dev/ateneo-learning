import type { Id, MutationCtx } from './functions';
import { offerProducts } from './sale';
import { cleanText, fail } from './validation';
import { STORE_LANGUAGE_CODES } from '../../shared/languages.js';
import type { offerProductTexts, productTexts } from '../schema';

type Language = typeof STORE_LANGUAGE_CODES[number];
type Texts = typeof productTexts.type;

// Product form: keeps only the written texts of each store language. `saved` are the product's
// texts before this save: a translation the form sends back unchanged stays tied to its
// original (`source`), and one the seller rewrote becomes theirs. `original` is the offer's
// language: its texts are the product's own name and description, never an entry here.
export function cleanProductTexts(texts: Texts, saved?: Texts, original?: Language) {
  const result: Record<string, NonNullable<Texts[Language]>> = {};
  for (const code of Object.keys(texts)) {
    if (!(STORE_LANGUAGE_CODES as readonly string[]).includes(code)) fail('Textos por idioma: idioma no disponible.');
    if (code === original) continue;
    const text = texts[code as Language], before = saved?.[code as Language];
    const name = cleanText(text?.name ?? '', 'Nombre por idioma', 120);
    const description = cleanText(text?.description ?? '', 'Descripción por idioma', 2000);
    const source = {
      ...(name && before?.name === name && before.source?.name !== undefined ? { name: before.source.name } : {}),
      ...(description && before?.description === description && before.source?.description !== undefined ? { description: before.source.description } : {}),
    };
    if (name || description) result[code] = { ...(name && { name }), ...(description && { description }), ...(Object.keys(source).length ? { source } : {}) };
  }
  return result as Texts;
}

// The landing editor shows the main product and the bonuses and lets the seller rename them and
// rewrite the main product's description. The editor writes in the offer's language, so these
// are the product's own fields: the other languages get them translated like any other change.
export async function saveOfferProductTexts(ctx: MutationCtx, offerId: Id<'offers'>, items: typeof offerProductTexts.type) {
  const products = (await offerProducts(ctx, offerId)).filter(product => product.role === 'main' || product.role === 'bonus');
  for (const [id, patch] of Object.entries(items) as [Id<'products'>, { name?: string; description?: string }][]) {
    // A product removed from the offer since the editor loaded keeps its texts.
    const product = products.find(item => item._id === id);
    if (!product) continue;
    const change: { name?: string; description?: string } = {};
    if (patch.name !== undefined) {
      const name = cleanText(patch.name, `Nombre de «${product.name}»`, 120, true);
      if (name !== product.name) change.name = name;
    }
    if (patch.description !== undefined && product.role === 'main') {
      const description = cleanText(patch.description, 'Descripción del producto principal', 2000);
      if (description && description !== product.description) change.description = description;
    }
    if (Object.keys(change).length) await ctx.db.patch(id, change);
  }
}
