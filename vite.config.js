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

// Static Hosting publishes everything under dist. Generate maps only in an
// authenticated build, and remove them before the hosting upload.
const uploadMaps = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_PROJECT && process.env.SENTRY_ORG);
export default defineConfig({
  plugins: [react(), tailwindcss(), splitLocales, uploadMaps && sentryVitePlugin({
    telemetry: false,
    sourcemaps: { delete: true },
    release: { create: false, finalize: false },
  })],
  // React derives componentStack from runtime names, outside source-map processing.
  build: { sourcemap: uploadMaps ? 'hidden' : false, rolldownOptions: { output: { keepNames: true } } },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
