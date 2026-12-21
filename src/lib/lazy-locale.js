import { loadRequired } from './stale-build.js';

// Production-only loaders registered by Vite when it imports the locale catalog.
// A page may need a second language (e.g. an older order or the visitor's browser).
const loaders = [];

export function lazyLocale(meta, load) {
  let copy, request, failure;
  const ready = () => request ??= loadRequired(load).then(
    module => { copy = module.default; },
    error => { failure = error; throw error; },
  );
  loaders.push(ready);
  return new Proxy({ meta }, {
    get(target, key) {
      if (key === 'meta') return meta;
      if (failure) throw failure;
      if (!copy) throw ready(); // React Suspense retries the render after the import.
      return copy[key];
    },
  });
}

export const loadPanelLanguages = () => Promise.all(loaders.map(ready => ready()));
