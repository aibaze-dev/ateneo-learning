import type { Doc, Id, MutationCtx, QueryCtx } from './functions';
import { cleanText, cleanUrl, fail } from './validation';
import { localized, translationOf } from './localize';
import { CHECKOUT_BOOST_COLORS, CHECKOUT_BOOST_NUMBERS, checkoutOptions, isBoostColor } from '../../shared/checkout-copy.js';
import { EMPTY_CHECKOUT, cleanCheckoutColor, isHexColor } from '../../shared/checkout-content.js';
import { CLASSIC_ACCENT } from '../../shared/classic-design.js';
import { NOTICE_REGION_BY_LANGUAGE } from '../../shared/landing-copy.js';
import { moveContent } from '../../shared/locales/index.js';
import { postPurchaseContent, videoSource } from '../../shared/post-purchase.js';

// The checkout of an offer (shared/checkout-content.js): one document for all its markets,
// written in the offer's language. Every purchase page, popup and email reads it from here.
export type Checkout = NonNullable<Doc<'offers'>['purchaseDraft']>;
type Store = Pick<Doc<'stores'>, 'offerId' | 'language'>;

// What the form sent, checked. `language` is the one it was written in: a title nobody rewrote is
// saved as its English default, so every market shows it in its own (shared/locales/index.js).
export function cleanCheckout(content: Checkout, language: string): Checkout {
  const options = checkoutOptions(content.checkout) as Record<string, unknown>;
  for (const [key, field] of Object.entries(CHECKOUT_BOOST_NUMBERS)) {
    const value = options[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < field.min || value > field.max) fail(`Checkout · ${field.label}: ingresá un número entre ${field.min} y ${field.max}.`);
  }
  for (const [key, field] of Object.entries(CHECKOUT_BOOST_COLORS)) {
    if (options[key] === undefined) continue;
    const value = String(options[key]).trim();
    if (!isBoostColor(value)) fail(`Checkout · ${field.label}: elegí un color válido (#RRGGBB).`);
    options[key] = value.toLowerCase();
  }
  // Saved in lower case, as the color sent by the seller's agent is (cleanCheckoutColor).
  const accentColor = cleanCheckoutColor(content.purchaseStyle?.accentColor ?? '');
  if (accentColor === null) fail('Color del checkout: usá un color hexadecimal, por ejemplo #1d4ed8.');
  const days = content.guarantee?.days;
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 365)) fail('Garantía: ingresá entre 1 y 365 días.');
  const post = postPurchaseContent(content);
  if (post.postPurchaseBenefits.items.length > 6) fail('Beneficios post-compra: usá hasta 6 elementos.');
  const videoUrl = cleanUrl(post.postPurchaseVideo.url, 'Video post-compra');
  if (videoUrl && !videoSource(videoUrl)) fail('Video post-compra: subí un archivo MP4, WebM u OGV.');
  if (post.postPurchaseVideo.enabled && !videoUrl) fail('Video post-compra: subí un archivo para activar el VSL.');
  const cleaned = {
    checkout: options,
    postOptions: content.postOptions ?? {},
    popupOptions: content.popupOptions ?? {},
    purchaseStyle: { accentColor },
    postPurchaseBenefits: {
      enabled: content.postPurchaseBenefits?.enabled ?? true,
      title: cleanText(post.postPurchaseBenefits.title, 'Título de beneficios post-compra', 120),
      subtitle: cleanText(post.postPurchaseBenefits.subtitle ?? '', 'Subtítulo de beneficios post-compra', 400),
      items: (post.postPurchaseBenefits.items as { title: string; description: string; icon: string }[]).map(item => ({
        title: cleanText(item.title, 'Título de Beneficios post-compra', 240, true),
        description: cleanText(item.description, 'Descripción de Beneficios post-compra', 600),
        icon: cleanText(item.icon, 'Ícono', 32),
      })),
    },
    postPurchaseVideo: {
      enabled: post.postPurchaseVideo.enabled, title: cleanText(post.postPurchaseVideo.title, 'Título del video', 120), url: videoUrl,
      ...(content.postPurchaseVideo?.format && { format: content.postPurchaseVideo.format }),
    },
    guarantee: { enabled: content.guarantee?.enabled ?? false, text: cleanText(content.guarantee?.text ?? '', 'Garantía', 1200), ...(days !== undefined ? { days } : {}) },
    footer: {
      brandName: cleanText(content.footer?.brandName ?? '', 'Marca', 120),
      termsUrl: cleanUrl(content.footer?.termsUrl ?? '', 'Términos y condiciones'),
      privacyUrl: cleanUrl(content.footer?.privacyUrl ?? '', 'Política de privacidad'),
    },
  };
  return moveContent(cleaned, language, 'en') as Checkout;
}

// The checkout as saved, in the offer's language: the draft being edited, or what buyers see.
// An offer that never saved one has the default checkout.
export async function storedCheckout(ctx: QueryCtx, offerId: Id<'offers'>, draft = false): Promise<Checkout> {
  const offer = await ctx.db.get(offerId);
  return (draft ? offer?.purchaseDraft ?? offer?.purchasePublished : offer?.purchasePublished) ?? EMPTY_CHECKOUT as Checkout;
}

// What the purchase pages of a store show: the offer's checkout in the store's language, painted
// with its color (the default one while it has none). The example purchase notices come from where
// the store's language is spoken.
export async function purchaseContent(ctx: QueryCtx, store: Store, draft = false) {
  const offer = await ctx.db.get(store.offerId);
  const saved = await storedCheckout(ctx, store.offerId, draft);
  const content = offer ? localized(saved, await translationOf(ctx, offer, store.language)) : saved;
  const accentColor = content.purchaseStyle?.accentColor;
  return {
    ...content,
    style: { accentColor: isHexColor(accentColor) ? accentColor! : CLASSIC_ACCENT },
    activity: { noticeRegion: NOTICE_REGION_BY_LANGUAGE[store.language] },
  };
}
export type PurchaseContent = Awaited<ReturnType<typeof purchaseContent>>;

// The saved draft becomes what the buyers of every market see.
export async function publishCheckout(ctx: MutationCtx, offerId: Id<'offers'>) {
  const offer = await ctx.db.get(offerId);
  if (offer?.purchaseDraft) await ctx.db.patch(offerId, { purchasePublished: offer.purchaseDraft });
}
