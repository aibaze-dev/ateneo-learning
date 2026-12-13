import { useEffect } from 'react';
import { storeLocale } from '../../shared/languages.js';

// What the browser knows of a page of a store: its language (screen readers and the browser's
// translator read the page in it) and the title of its tab. The one place that writes them; each
// is written once it is known, and a page that does not know one leaves it as it was.
export function useStoreDocument({ language, title } = {}) {
  useEffect(() => { if (language) document.documentElement.lang = storeLocale(language); }, [language]);
  useEffect(() => { if (title) document.title = title; }, [title]);
}
