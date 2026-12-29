import { CUSTOM_CHECKOUT_MESSAGE, CUSTOM_FRAME_STYLE, CUSTOM_PAGE_STYLE, CUSTOM_SANDBOX, LANDING_ERROR_LIMIT, LANDING_ERROR_MESSAGE, customFrameDocument } from '../../shared/custom-landing.js';
import { earlyRequests } from './early-landing.js';
import { CHECKOUT_PATH } from './store-paths.js';
import { COUNTRY_WAIT_MS, visitorCountry } from './visitor-country.js';
import { landingMoney } from './visitor-money.js';

// Shows a store's custom landing ahead of the app. An ad's visitor waits for the offer, not for
// the app: this script is a fraction of the app's size and needs only what index.html already
// asked for (window.__earlyLanding: the landing, the day's rates, the visitor's country). It
// builds the same frame the app would (CustomLanding.jsx) and the app takes it over when it
// loads: it is the app that counts the visit, fires the pixel and opens the checkout.
//
// One owner at a time, and never two frames:
// - the app reaches the landing first: this script stands down and the app shows it, as before;
// - this script shows it first: the app claims that frame instead of building its own;
// - anything fails, or the address turns out to show something else: the frame is removed and
//   the app goes on by itself.

// How long a buy click waits for the app before the checkout opens as a page of its own.
export const CHECKOUT_FALLBACK_MS = 5000;
// Whether the landing's page reports the errors of its scripts: the same for both frames.
export const FRAME_MONITORED = Boolean(import.meta.env.VITE_SENTRY_DSN);
// A style object as the text of a style attribute (these properties are single words).
const css = style => Object.entries(style).map(([name, value]) => `${name}:${value}`).join(';');

// What of a landing's view its frame is built from, and the title it carries.
export const frameInput = view => ({ html: view.html, language: view.store.language, price: view.price, compareAtPrice: view.compareAtPrice, currency: view.store.currency });
export const frameTitle = view => view.productName || view.store.name;
// The live query answers a moment after the early request, usually with the very same landing.
const sameFrame = (a, b) => a === b || (a.landingBriefId === b.landingBriefId && frameTitle(a) === frameTitle(b)
  && Object.entries(frameInput(a)).every(([key, value]) => value === frameInput(b)[key]));

export function createLandingBoot({ win, askCountry, monitor = false, waitMs = COUNTRY_WAIT_MS, fallbackMs = CHECKOUT_FALLBACK_MS }) {
  // none: not started · waiting: its answers are on their way · shown: the landing is on screen
  // and only this script listens to it · adopted: the app holds it · gone: the app is on its own.
  let status = 'none', shown = null, leaving, fallback;

  function gone() {
    status = 'gone';
    win.clearTimeout(fallback);
    win.clearTimeout(leaving);
    if (!shown) return;
    win.removeEventListener('message', shown.listen);
    shown.holder.remove();
    shown = null;
  }

  // The app never took the landing over (it failed to load, or takes too long): the checkout
  // opens as a page of its own, with the campaign parameters of the visit.
  function openCheckout() {
    if (status !== 'shown') return;
    const { pathname, search } = win.location;
    win.location.assign(`${pathname.replace(/\/+$/, '')}/${CHECKOUT_PATH}${search}`);
  }

  // The same elements CustomLanding.jsx renders, outside the app's root.
  function show(view, prices) {
    const { document } = win;
    const holder = document.createElement('div');
    holder.setAttribute('style', css(CUSTOM_PAGE_STYLE.holder));
    const frame = document.createElement('iframe');
    frame.title = frameTitle(view);
    frame.setAttribute('sandbox', CUSTOM_SANDBOX);
    frame.setAttribute('style', css({ ...CUSTOM_FRAME_STYLE, ...CUSTOM_PAGE_STYLE.frame }));
    frame.srcdoc = customFrameDocument({ ...frameInput(view), money: prices.money, monitor });
    holder.appendChild(frame);
    let kept = { checkout: false, errors: [] };
    // What the page says before the app is there is kept for it.
    const listen = event => {
      if (event.source !== frame.contentWindow) return;
      const type = event.data?.type;
      if (type === CUSTOM_CHECKOUT_MESSAGE) {
        if (kept.checkout) return;
        kept.checkout = true;
        fallback = win.setTimeout(openCheckout, fallbackMs);
      } else if (type === LANDING_ERROR_MESSAGE && kept.errors.length < LANDING_ERROR_LIMIT) kept.errors.push(event.data);
    };
    // postMessage is asynchronous: listening before the frame enters the page misses nothing.
    win.addEventListener('message', listen);
    document.body.appendChild(holder);
    status = 'shown';
    shown = {
      view, holder, listen,
      // What the app receives when it claims the frame.
      handle: {
        frame,
        // The prices the frame was written with: decided once, the app does not decide again.
        prices,
        shows: other => Boolean(shown) && sameFrame(view, other),
        // The app's page is on screen and listens from here on. Returns what the frame said so
        // far, in order: its errors, then a buy click.
        adopt() {
          if (status !== 'shown') return [];
          status = 'adopted';
          win.clearTimeout(fallback);
          win.removeEventListener('message', listen);
          const said = [...kept.errors, ...(kept.checkout ? [{ type: CUSTOM_CHECKOUT_MESSAGE }] : [])];
          kept = { checkout: false, errors: [] };
          return said;
        },
        // The frame stays while the app's page does. Leaving is deferred a tick: in development
        // React unmounts and mounts a page once more, and the frame must outlive that.
        hold() {
          win.clearTimeout(leaving);
          return () => { leaving = win.setTimeout(gone, 0); };
        },
      },
    };
  }

  async function run(early) {
    const began = Date.now();
    const [view, rates] = await Promise.all([early.promise, early.rates.promise]);
    if (status !== 'waiting') return;
    // No landing, or no answer about the rates: the app decides what the address shows.
    if (!view || !rates) return gone();
    const LATE = {};
    let timer;
    const late = new Promise(resolve => { timer = win.setTimeout(() => resolve(LATE), Math.max(0, waitMs - (Date.now() - began))); });
    // Without rates nobody waits to learn where the visitor is.
    const country = rates.value === null ? undefined : await Promise.race([Promise.resolve(askCountry()).catch(() => null), late]);
    win.clearTimeout(timer);
    if (status !== 'waiting') return;
    const prices = landingMoney({ rates: rates.value, country: country === LATE ? undefined : country, late: country === LATE });
    if (!prices || !win.document.body) return gone();
    show(view, prices);
  }

  return {
    // At a store's address, where index.html left its requests. Anywhere else it does nothing.
    start() {
      if (status !== 'none') return;
      const early = earlyRequests(win);
      if (!early?.promise || !early.rates?.promise) return;
      status = 'waiting';
      // The error stays visible to the buyer monitoring as an unhandled rejection.
      run(early).catch(error => { gone(); throw error; });
    },
    // The app is about to show `view` as the store's landing: the frame already on screen for
    // it, or null when the app has to build its own. Asking while this script still waits for
    // its answers makes it stand down.
    claim(view) {
      if (status === 'waiting') { gone(); return null; }
      if (!shown) return null;
      if (!sameFrame(shown.view, view)) { if (status === 'shown') gone(); return null; }
      return shown.handle;
    },
    // The address shows something else, or the app failed: a frame nobody claimed is removed.
    release() {
      if (status === 'waiting' || status === 'shown') gone();
    },
  };
}

// The page's one boot, created when start.js starts it: the app only talks to one that exists.
let boot = null;
export function startLandingBoot() {
  if (typeof window === 'undefined') return;
  boot ??= createLandingBoot({ win: window, askCountry: visitorCountry, monitor: FRAME_MONITORED });
  boot.start();
}
export const claimBootFrame = view => boot?.claim(view) ?? null;
export const releaseBootFrame = () => boot?.release();
