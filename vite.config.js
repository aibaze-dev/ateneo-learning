import { defineConfig } from 'vite';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

// Keep metadata synchronous for menus and formatting. English is the reference
// dictionary and remains eager. A query suffix bypasses this transform for the
// real module, so Vite can split each other language into a separate chunk.
const splitLocales = {
  name: 'ateneo-store-locales',
  apply: 'build',
  async load(id) {
    if (!/\/shared\/locales\/[a-z]{2}\.js$/.test(id) || id.endsWith('/en.js')) return;
    const { default: { meta } } = await import(pathToFileURL(id).href);
    return `import { lazyLocale } from '@/lib/lazy-locale.js';
      export default lazyLocale(${JSON.stringify(meta)}, () => import('./${id.split('/').pop()}?copy'));`;
  },
};

// The page's script (src/start.js) starts the landing script and the app with import(), so the
// browser would learn of their files only after running it. Naming them in the HTML starts
// every download with the page: the scripts as modulepreload and the app's stylesheet as a
// preload, which does not hold the first paint back as a stylesheet link would.
const STARTS = ['/src/storefront/landing-boot.js', '/src/main.jsx'];
const preloadStarts = {
  name: 'ateneo-preload-starts',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      const chunks = Object.values(bundle).filter(file => file.type === 'chunk');
      const scripts = new Set(), styles = new Set();
      const collect = chunk => {
        if (scripts.has(chunk.fileName)) return;
        scripts.add(chunk.fileName);
        for (const style of chunk.viteMetadata?.importedCss ?? []) styles.add(style);
        for (const name of chunk.imports) if (bundle[name]) collect(bundle[name]);
      };
      // The landing script's files first: they are the ones an ad's visitor waits for.
      for (const start of STARTS) {
        const chunk = chunks.find(candidate => candidate.moduleIds.some(id => id.endsWith(start)));
        if (!chunk) throw new Error(`No chunk holds ${start}: index.html would not preload it.`);
        collect(chunk);
      }
      const link = (attrs, file) => ({ tag: 'link', attrs: { ...attrs, crossorigin: true, href: `/${file}` }, injectTo: 'head' });
      return [...scripts].filter(file => !html.includes(`/${file}"`)).map(file => link({ rel: 'modulepreload' }, file))
        .concat([...styles].map(file => link({ rel: 'preload', as: 'style' }, file)));
    },
  },
};

// Static Hosting publishes everything under dist. Generate maps only in an
// authenticated build, and remove them before the hosting upload.
const uploadMaps = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_PROJECT && process.env.SENTRY_ORG);
export default defineConfig({
  plugins: [react(), tailwindcss(), splitLocales, preloadStarts, uploadMaps && sentryVitePlugin({
    telemetry: false,
    sourcemaps: { delete: true },
    release: { create: false, finalize: false },
  })],
  // React derives componentStack from runtime names, outside source-map processing.
  build: { sourcemap: uploadMaps ? 'hidden' : false, rolldownOptions: { output: { keepNames: true } } },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
