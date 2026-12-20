import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LandingsView } from '../src/panel/market/LandingsPage.jsx';
import { CustomLandingEditor, draftArrival } from '../src/panel/market/CustomLandingPage.jsx';
import { StoreDashboardView } from '../src/panel/market/StoreDashboardPage.jsx';

const HTML = '<div class="x"><p>{{price}}</p><a href="/checkout">Comprar</a></div>';
const inRouter = element => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const row = { _id: 'c', kind: 'custom', customDraftId: 'h1' };
const listing = rows => inRouter(createElement(LandingsView, { storeId: 's', rows, quiz: null, address: 'guide', onPublish: async () => {}, onUnpublish: async () => {} }));

describe('the custom landing in the panel', () => {
  it('shows the rejection counts and a searchable Convex reference only on a failed brief', () => {
    const live = { ...row, language: 'es', customPublicationId: 'h1', landingBriefId: 'ref-test',
      briefFailure: 'rejectedQuotes', briefDiagnostic: { at: 1, characters: 16000, truncated: true, rejected: { notLiteral: 3, numbers: 1 } } };
    const html = listing([{ ...live, briefStatus: 'failed' }]);
    expect(html).toContain('Sin coincidencia literal en el texto analizado (3)');
    expect(html).toContain('texto recortado');
    expect(html).toContain('ref-test');
    expect(html).toContain('landingBrief.failed');
    expect(listing([{ ...live, briefStatus: 'ready' }])).not.toContain('Ver diagnóstico');
  });

  it('shows how to fix rejected credentials only for a failed analysis', () => {
    const live = { ...row, customPublicationId: 'h1', briefFailure: 'authentication' };
    expect(listing([{ ...live, briefStatus: 'failed' }])).toContain('Anthropic rechazó la clave (401)');
    expect(listing([{ ...live, briefStatus: 'pending' }])).not.toContain('ANTHROPIC_API_KEY');
  });

  it.each([
    ['pending', 'Te avisamos en la campanita solo si falla el análisis'],
    ['ready', 'Ficha comercial lista'],
    ['failed', 'La landing sigue publicada'],
  ])('shows the live brief (%s) in both publishing screens, separately from draft changes', (briefStatus, message) => {
    const landing = { ...row, customPublicationId: 'h0', briefStatus, landingBriefId: 'b' };
    const data = { landing, live: true, pending: true, html: HTML, store: { currency: 'USD', language: 'es' }, bonuses: [], price: 1700 };
    const editor = inRouter(createElement(CustomLandingEditor, { data, storeId: 's' }));
    for (const html of [listing([landing]), editor]) {
      expect(html).toContain(message);
      expect(html.includes('Reintentar análisis')).toBe(briefStatus === 'failed');
      expect(html).toContain('con cambios');
    }
    expect(listing([{ ...landing, customPublicationId: undefined }])).not.toContain(message);
  });

  it('is a landing type of its own, with its own state, on the store address', () => {
    expect(listing([])).toContain('Landing custom');
    expect(listing([])).toContain('Ninguna publicada todavía');
    expect(listing([row])).toContain('Borrador');
    const live = listing([{ ...row, customPublicationId: 'h1', publishedAt: 1 }]);
    // Two cards: the custom landing and the quiz.
    expect(live).toContain('1 de 2 publicada');
    expect(live).toContain('/l/guide"');
    expect(live).not.toContain('/guide/custom');
    expect(live).not.toContain('con cambios');
    expect(listing([{ ...row, customPublicationId: 'h0' }])).toContain('Publicada · con cambios');
  });

  it('shows the published custom landing on the store home', () => {
    const store = { _id: 's', name: 'Tienda', status: 'active', subdomain: 'guide', currency: 'USD', offer: { mainProductId: 'p', price: 1700, bonuses: [], upsells: [] }, postPurchase: { enabled: false, price: 0 }, tracking: { metaPixelIds: [] } };
    // The store's row of offers.checklist: what says whether it sells.
    const market = { storeId: 's', language: 'es', status: 'active', subdomain: 'guide', published: true, issues: [], pendingTexts: 0, pendingProducts: [], unpriced: [] };
    const view = { store, summary: null, custom: { ...row, customPublicationId: 'h1' }, quiz: null, orders: [], products: [] };
    const page = inRouter(createElement(StoreDashboardView, { ...view, market }));
    expect(page).toContain('Tu landing custom ya está publicada.');
    // One link for the store's landing, whichever is live; no separate /custom link.
    expect(page).not.toContain('/guide/custom');
    expect(page.match(/Landing del mercado/g)).toHaveLength(1);
    expect(page).not.toContain('Abrir landing custom');
    expect(page).toContain('Mercado disponible');
    // What the server says the market lacks keeps it in preparation, whatever it has published.
    const lacking = inRouter(createElement(StoreDashboardView, { ...view, market: { ...market, issues: [{ kind: 'price', message: 'Cargá el precio del producto principal en este mercado.' }] } }));
    expect(lacking).toContain('En preparación');
    expect(lacking).toContain('Cargá el precio del producto principal en este mercado.');
    expect(lacking).toContain('/panel/tiendas/s/precios');
  });

  it('warns when the store has no regular price and shows the validation errors', () => {
    const data = { landing: row, html: '<p>{{originalPrice}}</p>', live: false, pending: false, language: 'es', subdomain: 'guide', store: { language: 'es', currency: 'USD' }, productName: 'Guía', bonuses: [], price: 1700, compareAtPrice: null };
    const page = inRouter(createElement(CustomLandingEditor, { data, storeId: 's', onSave: async () => {}, onPublish: async () => {} }));
    expect(page).toContain('Copiar prompt');
    expect(page).toContain('subir el archivo directo');
    // The second prompt needs a draft in the store to start from.
    expect(page).toContain('Copiar prompt de ajustes</button>');
    expect(inRouter(createElement(CustomLandingEditor, { data: { ...data, landing: null, html: '' }, storeId: 's', onSave: async () => {}, onPublish: async () => {} }))).not.toContain('Copiar prompt de ajustes</button>');
    expect(page).toContain('no tiene un precio normal');
    expect(page).toContain('{{originalPrice}}');
    expect(page).toContain('/checkout');
    // Without a regular price, the editor lists what the store is not showing.
    const promo = '<div data-if="has_discount">🔥 -70% OFF hoy</div><span>Ahorrás {{savings}}</span><a href="/checkout">Comprar</a>';
    const hiding = inRouter(createElement(CustomLandingEditor, { data: { ...data, html: promo }, storeId: 's', onSave: async () => {}, onPublish: async () => {} }));
    expect(hiding).toContain('no tiene precio tachado, así que no muestra lo siguiente');
    expect(hiding).toContain('🔥 -70% OFF hoy');
    expect(hiding).toContain('Ahorrás {{savings}}');
    const discounted = inRouter(createElement(CustomLandingEditor, { data: { ...data, compareAtPrice: 4700, html: HTML }, storeId: 's', onSave: async () => {}, onPublish: async () => {} }));
    expect(discounted).not.toContain('no tiene un precio normal');
    expect(inRouter(createElement(CustomLandingEditor, { data: { ...data, compareAtPrice: 4700, html: promo }, storeId: 's', onSave: async () => {}, onPublish: async () => {} }))).not.toContain('no muestra lo siguiente');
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

  it('publishes its changes once it is live, and can be taken down from the list', () => {
    const data = { landing: row, html: HTML, live: false, pending: false, language: 'es', subdomain: 'guide', store: { language: 'es', currency: 'USD' }, productName: 'Guía', bonuses: [], price: 1700, compareAtPrice: null };
    const editor = props => inRouter(createElement(CustomLandingEditor, { data: { ...data, ...props }, storeId: 's', onSave: async () => {}, onPublish: async () => {} }));
    expect(editor()).toContain('Publicar</button>');
    expect(editor({ live: true, pending: true })).toContain('Publicar cambios');
    const live = { ...row, customPublicationId: 'h1', publishedAt: 1 };
    expect(listing([row])).not.toContain('Despublicar');
    expect(listing([live])).toContain('Despublicar');
    expect(listing([live])).toContain('Publicar cambios');
  });

  it('leaves the color of the purchase pages to the offer’s checkout', () => {
    const data = { landing: row, html: HTML, live: false, pending: false, language: 'es', subdomain: 'guide', store: { language: 'es', currency: 'USD' }, productName: 'Guía', bonuses: [], price: 1700, compareAtPrice: 4700 };
    const editor = props => inRouter(createElement(CustomLandingEditor, { data, storeId: 's', onSave: async () => {}, onPublish: async () => {}, ...props }));
    const page = editor({ checkoutPath: '/panel/ofertas/o/checkout?mercado=s#checkoutColor' });
    expect(page).toContain('href="/panel/ofertas/o/checkout?mercado=s#checkoutColor"');
    expect(page).toContain('Checkout de la oferta');
    expect(page).not.toContain('Quitar color');
    expect(editor()).not.toContain('Checkout de la oferta');
  });
});
