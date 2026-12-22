import { defaultTexts, tieTexts, withDefaultTexts } from './locales/index.js';
import { MAX_DISCOUNT_PERCENT } from './limits.js';

// The post-purchase offer. Its texts are `sections` in each language of shared/locales; this is
// the English one, for content that has no store to follow.
export const POST_PURCHASE_CONTENT = withDefaultTexts({
  postPurchase: {
    eyebrow: '', title: '', subtitle: '', description: '',
    ctaText: '', declineText: '',
    // Second step: same product, lower price. The discount badge and prices are shown apart.
    downsellTitle: '',
    downsellText: '',
    downsellCtaText: '',
    // The lowest price of the whole offer, unlocked after 48 hours.
    finalTitle: '',
    finalText: '',
    finalCtaText: '',
  },
  postPurchaseBenefits: { enabled: true, title: '', subtitle: '', items: [] },
  postPurchaseVideo: { enabled: false, title: '', url: '' },
});

// Last post-purchase discount: 10 more points than the store's downsell, or 10% without
// one, never above MAX_DISCOUNT_PERCENT. The server charges it with this same rule.
export const FINAL_EXTRA_PERCENT = 10;
export function finalDiscountPercent(percent) {
  return Math.min(percent + FINAL_EXTRA_PERCENT, MAX_DISCOUNT_PERCENT);
}
export function discountedPrice(price, percent) {
  return Math.max(1, Math.round(price * (100 - percent) / 100));
}
export function mainDiscountPrices(price, percent) {
  const finalPercent = finalDiscountPercent(percent);
  return { price: discountedPrice(price, percent), finalPercent, finalPrice: discountedPrice(price, finalPercent) };
}
export function finalPostPurchasePercent(postPurchase = {}) {
  return finalDiscountPercent(postPurchase.downsellPercent ?? 0);
}

// The page a buyer lands on after paying: their delivery and the post-purchase offer. It was
// /gracias, which still redirects here (Storefront.jsx).
export const POST_PURCHASE_PATH = 'post-purchase';
// What the links of the emails add to that address: the page skips the celebration, and the order
// paid from there is marked as brought by the email.
export const FROM_EMAIL = { from: 'email' };
export const openedFromEmail = params => params.get('from') === FROM_EMAIL.from;
// The page that stops the promotional emails.
export const UNSUBSCRIBE_PATH = 'baja';

// The amount the buyer sees and the market panel reports at an unlocked stage.
export function postPurchaseStage(offer, stage) {
  // The wheel and final discounts are relative to the initial selling price.
  if (stage === 'final') return { price: offer.finalPrice, percent: offer.finalPercent, reference: offer.price };
  if (stage === 'downsell') return { price: offer.downsellPrice, percent: offer.downsellPercent, reference: offer.price };
  return { price: offer.price, percent: 0, reference: offer.compareAtPrice };
}

// The wheel shown after a «No». It always stops at the store's post-purchase discount, which is
// the highest number on it: the others are fractions of it, so nobody sees a better prize go by.
export const WHEEL_WIN_INDEX = 3;
const WHEEL_FRACTIONS = [.2, .5, .1, 1, .3, .6, .4, .8];
export function wheelSegments(percent) {
  const step = percent >= 50 ? 5 : 1;
  return WHEEL_FRACTIONS.map((fraction, index) => index === WHEEL_WIN_INDEX ? percent
    : Math.max(1, Math.min(percent - 1, Math.round(percent * fraction / step) * step)));
}

// Pages of the post-purchase preview and the modal step each one shows.
export const POST_PURCHASE_PREVIEW_STAGES = { post: 'offer', 'post-wheel': 'wheel', 'post-downsell': 'downsell', 'post-final': 'final' };

// Product-specific benefits and media remain offer content. The actions and discount messages
// are fixed, and the card reads its title and description from the translated product.
export function postPurchaseContent(content = {}, language = content?.language) {
  return {
    postPurchase: { ...POST_PURCHASE_CONTENT.postPurchase, ...defaultTexts('postPurchase', language) },
    postPurchaseBenefits: tieTexts('postPurchaseBenefits', { ...POST_PURCHASE_CONTENT.postPurchaseBenefits, ...content.postPurchaseBenefits }, language),
    postPurchaseVideo: tieTexts('postPurchaseVideo', { ...POST_PURCHASE_CONTENT.postPurchaseVideo, ...content.postPurchaseVideo }, language),
  };
}

// Never embed arbitrary HTML/iframes. Accept known video players or direct video files.
// `autoPlay` asks the player to start on its own; `muted` starts it silent, which browsers
// always allow (with sound they may block it until the visitor interacts with the page).
export function videoSource(value, { autoPlay = false, muted = false } = {}) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split('/').filter(Boolean);
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be'].includes(host)) {
      const id = host === 'youtu.be' ? parts[0] : parts[0] === 'watch' ? url.searchParams.get('v') : ['embed', 'shorts', 'live'].includes(parts[0]) ? parts[1] : '';
      return /^[a-zA-Z0-9_-]{11}$/.test(id || '') ? {
        kind: 'embed', src: `https://www.youtube-nocookie.com/embed/${id}${autoPlay ? `?autoplay=1&mute=${muted ? 1 : 0}&playsinline=1` : ''}`,
        ...(parts[0] === 'shorts' && { format: 'reel' }),
      } : null;
    }
    if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(host)) {
      const id = host === 'player.vimeo.com' && parts[0] === 'video' ? parts[1] : parts[0];
      const hash = url.searchParams.get('h') || (host !== 'player.vimeo.com' ? parts[1] : '');
      if (!/^\d+$/.test(id || '') || (hash && !/^[a-zA-Z0-9]+$/.test(hash))) return null;
      const player = new URL(`https://player.vimeo.com/video/${id}`);
      if (hash) player.searchParams.set('h', hash);
      if (autoPlay) {
        player.searchParams.set('autoplay', '1');
        player.searchParams.set('muted', muted ? '1' : '0');
      }
      return { kind: 'embed', src: player.href };
    }
    const stored = /^[a-z0-9-]+\.convex\.cloud$/.test(host) && /^\/api\/storage\/[a-zA-Z0-9-]+$/.test(url.pathname);
    return stored || /\.(mp4|webm|ogv)$/i.test(url.pathname) ? { kind: 'video', src: url.href } : null;
  } catch { return null; }
}
