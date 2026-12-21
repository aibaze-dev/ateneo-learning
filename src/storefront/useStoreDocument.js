import { useEffect, useLayoutEffect } from 'react';
import { useParams } from 'react-router-dom';
import { POST_PURCHASE_PATH } from '../../shared/post-purchase.js';
import { CHECKOUT_PATH } from './store-paths.js';
import { storeLocale } from '../../shared/languages.js';

// What the browser knows of a page of a store: its language (screen readers and the browser's
// translator read the page in it) and the title of its tab. The one place that writes them; each
// is written once it is known, and a page that does not know one leaves it as it was.
export function useStoreDocument({ language, title } = {}) {
  useEffect(() => { if (language) document.documentElement.lang = storeLocale(language); }, [language]);
  useEffect(() => { if (title) document.title = title; }, [title]);
}

// The matched suffix excludes /l/<market> and works on the store subdomain too.
// Apply to the document so dialogs rendered in portals inherit the same policy.
const localizedSteps = new Set(['quiz', CHECKOUT_PATH, 'oferta', POST_PURCHASE_PATH, 'gracias']);

export function useStoreTranslation() {
  const { '*': path = '' } = useParams();
  const disabled = localizedSteps.has(path.split('/')[0].toLowerCase());
  useLayoutEffect(() => {
    if (!disabled) return;
    const html = document.documentElement;
    const previous = html.getAttribute('translate');
    const hadClass = html.classList.contains('notranslate');
    html.setAttribute('translate', 'no');
    html.classList.add('notranslate');
    const meta = document.createElement('meta');
    meta.name = 'google';
    meta.content = 'notranslate';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
      if (!hadClass) html.classList.remove('notranslate');
      if (previous === null) html.removeAttribute('translate');
      else html.setAttribute('translate', previous);
    };
  }, [disabled]);
}
