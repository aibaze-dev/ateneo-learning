// The pages of the main site where a buyer pays what the offer's app sells them
// (convex/app_checkout.ts). The server builds both addresses from SITE_URL: the first one goes
// to the app with the buyer's pass in its fragment, the second is where Stripe returns.
export const APP_CHECKOUT_PATH = 'app-checkout';
export const APP_RETURN_PATH = `${APP_CHECKOUT_PATH}/return`;

// The address of an offer's app: the link of its main product, when that one is an app. Without
// it nothing is sold from the app, as there is nowhere to send the buyer back to. The server
// decides with it and the panel says so with it.
export const appAddress = main => (main?.type === 'app' && main.appUrl ? main.appUrl : null);

// What the app is told when the buyer comes back, in `?ateneo=`: the order is paid, the payment
// was not made, it is still being confirmed, or the buyer left without paying. None of them
// grants access: the app asks what the buyer owns.
export const APP_NOTICES = ['paid', 'failed', 'pending', 'cancelled'];

// Where the buyer goes back to: the address of the offer's app, as the server gave it, with the
// notice and the product it is about. The path, the parameters and the fragment that address
// already has are kept. Null without an address to go to, or with anything that is not a web one.
export function appReturnUrl(appUrl, notice, productId) {
  if (!APP_NOTICES.includes(notice)) return null;
  let url;
  try { url = new URL(appUrl); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.searchParams.set('ateneo', notice);
  if (productId) url.searchParams.set('product', productId);
  return url.href;
}
