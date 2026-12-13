import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LandingsView } from '../src/panel/LandingsPage.jsx';
import { CustomLandingEditor, draftArrival } from '../src/panel/CustomLandingPage.jsx';
import { StoreDashboardView } from '../src/panel/StoreDashboardPage.jsx';
import { hiddenBy, replacedBy } from '../src/panel/landing-replace.js';

const HTML = '<div class="x"><p>{{price}}</p><a href="/checkout">Comprar</a></div>';
const inRouter = element => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const row = { _id: 'c', template: 'custom', subdomain: 'guide', draft: {}, customDraftId: 'h1' };
const listing = rows => inRouter(createElement(LandingsView, { storeId: 's', rows, quiz: null, address: 'guide', onPublish: async () => {}, onUnpublish: async () => {} }));

describe('the custom landing in the panel', () => {
  it('is a landing type of its own, with its own state, on the store address', () => {
    expect(listing([])).toContain('Landing custom');
    expect(listing([])).toContain('Ninguna publicada todavía');
    expect(listing([row])).toContain('Borrador');
    const live = listing([{ ...row, customPublicationId: 'h1', publishedAt: 1 }]);
    // The classic landing cannot be set up for now (src/panel/features.js): two types count.
    expect(live).toContain('1 de 2 publicada');
    expect(live).toContain('/l/guide"');
    expect(live).not.toContain('/guide/custom');
    expect(live).not.toContain('con cambios');
    expect(listing([{ ...row, customPublicationId: 'h0' }])).toContain('Publicada · con cambios');
  });

  it('shows the published custom landing on the store home', () => {
    const store = { _id: 's', name: 'Tienda', status: 'active', subdomain: 'guide', currency: 'USD', offer: { mainProductId: 'p', price: 1700, bonuses: [], upsells: [] }, postPurchase: { enabled: false, price: 0 }, tracking: { metaPixelIds: [] } };
    const page = inRouter(createElement(StoreDashboardView, { store, summary: null, landing: null, custom: { ...row, customPublicationId: 'h1' }, quiz: null, orders: [], products: [] }));
    expect(page).toContain('Tu landing custom ya está publicada.');
    // One link for the store's landing, whichever is live; no separate /custom link.
    expect(page).not.toContain('/guide/custom');
    expect(page.match(/Landing de la tienda/g)).toHaveLength(1);
    expect(page).toContain('Muestra tu landing custom: en este idioma va en lugar de la clásica.');
    expect(page).not.toContain('Abrir landing custom');
    expect(page).toContain('Tienda disponible');
  });

  it('warns when the store has no regular price and shows the validation errors', () => {
    const data = { landing: row, html: '<p>{{originalPrice}}</p>', live: false, pending: false, language: 'es', subdomain: 'guide', store: { language: 'es', currency: 'USD' }, productName: 'Guía', bonuses: [], price: 1700, compareAtPrice: null };
    const page = inRouter(createElement(CustomLandingEditor, { data, base: '/panel/tiendas/s', onSave: async () => {}, onPublish: async () => {} }));
    expect(page).toContain('Copiar prompt');
    expect(page).toContain('subir el archivo directo');
    // The second prompt needs a draft in the store to start from.
    expect(page).toContain('Copiar prompt de ajustes</button>');
    expect(inRouter(createElement(CustomLandingEditor, { data: { ...data, landing: null, html: '' }, base: '/panel/tiendas/s', onSave: async () => {}, onPublish: async () => {} }))).not.toContain('Copiar prompt de ajustes</button>');
    expect(page).toContain('no tiene un precio normal');
    expect(page).toContain('{{originalPrice}}');
    expect(page).toContain('/checkout');
    // Without a regular price, the editor lists what the store is not showing.
    const promo = '<div data-if="has_discount">🔥 -70% OFF hoy</div><span>Ahorrás {{savings}}</span><a href="/checkout">Comprar</a>';
    const hiding = inRouter(createElement(CustomLandingEditor, { data: { ...data, html: promo }, base: '/panel/tiendas/s', onSave: async () => {}, onPublish: async () => {} }));
    expect(hiding).toContain('no tiene precio tachado, así que no muestra lo siguiente');
    expect(hiding).toContain('🔥 -70% OFF hoy');
    expect(hiding).toContain('Ahorrás {{savings}}');
    const discounted = inRouter(createElement(CustomLandingEditor, { data: { ...data, compareAtPrice: 4700, html: HTML }, base: '/panel/tiendas/s', onSave: async () => {}, onPublish: async () => {} }));
    expect(discounted).not.toContain('no tiene un precio normal');
    expect(inRouter(createElement(CustomLandingEditor, { data: { ...data, compareAtPrice: 4700, html: promo }, base: '/panel/tiendas/s', onSave: async () => {}, onPublish: async () => {} }))).not.toContain('no muestra lo siguiente');
    expect(discounted).toContain('<iframe');
    expect(discounted).toContain('sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"');
  });

  it('follows a draft uploaded from outside, but never drops unsaved changes', () => {
    // Nothing new, or the seller's own save coming back.
    expect(draftArrival({ html: 'a', known: 'a', saved: 'a' })).toBeNull();
    expect(draftArrival({ html: 'mine', known: 'a', saved: 'a' })).toBeNull();
    expect(draftArrival({ html: 'mine', known: 'a', saved: 'mine' })).toBeNull();
    // The agent uploaded a file: an untouched field takes it, an edited one keeps its text.
    expect(draftArrival({ html: 'a', known: 'a', saved: 'b' })).toBe('follow');
    expect(draftArrival({ html: '', known: '', saved: 'b' })).toBe('follow');
    expect(draftArrival({ html: 'mine', known: 'a', saved: 'b' })).toBe('conflict');
  });

  it('says before the click that a custom landing takes the place of the classic one in its language, and never the other way', () => {
    const classicLive = { _id: 'k', template: 'classic', subdomain: 'guide', draft: {}, published: {}, publishedAt: 1 };
    const customLive = { ...row, customPublicationId: 'h1', publishedAt: 1 };
    expect(replacedBy([classicLive, row], 'custom')).toBe('classic');
    expect(replacedBy([{ ...classicLive, published: undefined }, customLive], 'classic')).toBeNull();
    expect(hiddenBy([{ ...classicLive, published: undefined }, customLive], 'classic')).toBe('custom');
    expect(hiddenBy([classicLive, row], 'classic')).toBeNull();
    expect(replacedBy([classicLive, customLive], 'quiz')).toBeNull();
    expect(replacedBy([row], 'classic')).toBeNull();
    // On the list of landings: the draft's card says what publishing it does.
    const classicToCustom = listing([classicLive, row]);
    expect(classicToCustom).toContain('Publicar en lugar de la clásica');
    expect(classicToCustom).toContain('la clásica sigue publicada para los demás');
    const customToClassic = listing([{ ...classicLive, published: undefined }, customLive]);
    expect(customToClassic).not.toContain('Publicar en lugar de');
    // While it is off, the classic landing's card offers nothing to do: only why.
    expect(customToClassic).toContain('No disponible por ahora');
    expect(listing([])).not.toMatch(/href="[^"]*\/landing"/);
    // One that is already live can still be taken down.
    expect(listing([classicLive])).toContain('Despublicar');
    expect(listing([classicLive])).toContain('sigue en línea hasta que la despubliques');
    // In the custom editor, while the classic one is live.
    const data = { landing: row, html: HTML, live: false, classicLive: true, pending: false, language: 'es', subdomain: 'guide', store: { language: 'es', currency: 'USD' }, productName: 'Guía', bonuses: [], price: 1700, compareAtPrice: null };
    const editor = props => inRouter(createElement(CustomLandingEditor, { data: { ...data, ...props }, base: '/panel/tiendas/s', onSave: async () => {}, onPublish: async () => {} }));
    expect(editor()).toContain('Publicar en lugar de la clásica');
    expect(editor()).toContain('Guardar no cambia lo que ven tus compradores.');
    expect(editor({ classicLive: false })).not.toContain('en lugar de la clásica');
    // Once the custom is the live one, it only publishes its changes.
    expect(editor({ live: true, classicLive: false, pending: true })).toContain('Publicar cambios');
  });
});
