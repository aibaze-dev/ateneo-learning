// The page's only script tag, small on purpose. It starts two downloads that do not wait for
// each other: the script that shows a store's custom landing, and the app. index.html names
// their files (vite.config.js, preloadStarts), so both are already on their way when this runs.

// At a store's address the landing does not wait for the app (storefront/landing-boot.js).
// Anywhere else that script finds nothing to show; its file is one the app needs anyway.
import('./storefront/landing-boot.js').then(module => module.startLandingBoot()).catch(() => { /* the app shows the landing */ });

// The app starts once its stylesheet is in, so nothing renders unstyled. A stylesheet that
// fails to load must not keep the app from starting: while the app's own files load, that
// failure is let through. The listener is gone before any screen asks for a file of its own.
const unstyled = event => event.preventDefault();
window.addEventListener('vite:preloadError', unstyled);
import('./main.jsx').finally(() => window.removeEventListener('vite:preloadError', unstyled));
