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
    // Last step: the lowest price of the whole offer. After a "No" the modal never comes back.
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

// Pages of the post-purchase preview and the modal step each one shows.
export const POST_PURCHASE_PREVIEW_STAGES = { post: 'offer', 'post-downsell': 'downsell', 'post-final': 'final' };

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
