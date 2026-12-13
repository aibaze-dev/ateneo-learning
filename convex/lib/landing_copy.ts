import type { QueryCtx, Id } from './functions';
import { fail } from './validation';
import { storeProductDescription, storeProductName } from '../../shared/product-copy.js';
import { backPopupConfig, landingExitConfig, postLabels } from '../../shared/purchase-copy.js';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { offerProducts } from './sale';
import type { landingContent } from '../schema';

// What the landing editor and its assistants start from: the offer's language, its downsell and
// the names of its products.
// Product names and descriptions come from the offer's products, in its language; the editor may
// send unsaved ones in content.offerProducts, which saveDraft writes back to the products.
export async function readOfferSources(ctx: QueryCtx, { storeId }: { storeId: Id<'stores'> }) {
  const store = await ctx.db.get(storeId);
  if (!store) fail('Tienda no disponible.');
  const offer = await ctx.db.get(store.offerId);
  const products = (await offerProducts(ctx, store.offerId)).filter(product => product.role === 'main' || product.role === 'bonus');
  // The language the offer is written in, which is the one the editor shows.
  const language = offer?.sourceLanguage ?? store.language;
  const texts = products.map(product => ({
    productId: product._id, name: storeProductName(product, language),
    ...(product.role === 'main' && { description: storeProductDescription(product, language) }),
  }));
  return { language, downsell: offer?.downsell, offerProducts: texts };
}

export function prepareLandingCopy(content: typeof landingContent.type, sources: Awaited<ReturnType<typeof readOfferSources>>) {
  const view = { content, store: { language: sources.language }, downsell: sources.downsell };
  const offerProducts = Object.fromEntries(sources.offerProducts.map(({ productId, ...product }) => [
    productId, { ...product, ...content.offerProducts?.[productId] },
  ]));
  return { ...content, checkout: checkoutConfig(view), postLabels: postLabels(content, sources.language),
    landingExit: landingExitConfig(view), backPopup: backPopupConfig(view), offerProducts };
}
