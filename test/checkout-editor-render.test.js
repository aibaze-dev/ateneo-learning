import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { content, product } from './helpers';
import { normalizeContent } from '../src/templates/content.js';

// The editors only need their forms here: nothing is sent to a backend.
vi.mock('convex/react', () => ({ useAction: () => async () => ({}), useMutation: () => async () => ({}), useQuery: () => undefined, useConvex: () => ({ query: async () => null }), useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
const { LandingConfigurator } = await import('../src/panel/LandingEditPage.jsx');
const { DirectCheckout } = await import('../src/panel/StoreDashboardPage.jsx');

const products = [{ _id: 'p1', ...product('Guía', 'guide') }];
const draft = normalizeContent({ ...content, checkout: { pay: 'Pagar ahora {importe}' }, landingExit: { exitTitle: 'No te vayas todavía' } });
const store = {
  _id: 's1', name: 'Tienda', status: 'active', currency: 'usd', language: 'es', subdomain: 'guide',
  offer: { mainProductId: 'p1', price: 2700, bonuses: [], upsells: [] }, postPurchase: { enabled: false, price: 0 },
  purchaseDraft: { ...draft, checkout: { pay: 'Guardado en checkout {importe}', showTimer: false } }, purchasePublished: draft,
};
const render = props => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LandingConfigurator, { store, products, onSave: async () => {}, ...props })));

describe('the two editors', () => {
  it('leaves the landing with its sections and its exit popup', () => {
    const html = render({ landing: { subdomain: 'guide', draft, published: draft } });
    expect(html).toContain('Configurá tu landing');
    expect(html).toContain('Popup al salir de la landing');
    expect(html).toContain('No te vayas todavía');
    expect(html).not.toContain('Color del checkout');
    expect(html).not.toContain('Pagar ahora {importe}');
    // The checkout has saved changes of its own: the landing says where they are published.
    expect(html).toContain('Publicalos desde Checkout');
  });

  it('gives the checkout fixed language labels, its color and, without a published landing, the guarantee', () => {
    const html = render({ scope: 'purchase', landing: null, autoAccent: { quizColor: '#e83e8c' } });
    expect(html).toContain('Diseño y comportamiento');
    expect(html).not.toContain('Guardado en checkout {importe}');
    expect(html).not.toContain('Idioma del navegador');
    expect(html).not.toContain('Nombre del producto principal');
    expect(html).toContain('Publicar checkout');
    expect(html).toContain('Color del checkout');
    expect(html).toContain('Automático: el color del quiz');
    expect(html).toContain('value="#e83e8c"');
    expect(html).toContain('Hay cambios guardados sin publicar.');
    expect(html).not.toContain('Popup al salir de la landing');
    expect(html).not.toContain('Los maneja la landing publicada');
    expect(html).not.toMatch(/<fieldset disabled/);
  });

  it('shows the guarantee as the landing’s while a landing is published, and the checkout’s own color', () => {
    const own = { ...store, purchaseDraft: { ...store.purchaseDraft, purchaseStyle: { accentColor: '#0055aa' } } };
    const html = render({ scope: 'purchase', store: own, landing: { subdomain: 'guide', draft, published: draft }, autoAccent: { landingAccent: '#c15f3c' } });
    expect(html).toContain('Los maneja la landing publicada');
    expect(html).toMatch(/<fieldset disabled/);
    expect(html).toContain('Color propio: #0055aa');
    expect(html).toContain('Volver al color automático');
  });

  it('keeps direct access in the market and links to the offer preview', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(DirectCheckout, { store: { ...store, offerId: 'o1' } })));
    expect(html).toContain('/panel/ofertas/o1/checkout?mercado=s1');
    expect(html).toContain('Abrir el checkout sin landing ni quiz');
  });

  it('says the custom landing keeps showing in this language while it is published', () => {
    const classic = { _id: 'k', template: 'classic', subdomain: 'guide', draft };
    expect(render({ landing: classic, replacesCustom: true })).toContain('En este idioma el link de la tienda muestra la landing custom.');
    expect(render({ landing: classic, replacesCustom: true })).toContain('Guardar y publicar');
    expect(render({ landing: classic })).not.toContain('landing custom.');
    // The checkout's editor is not a landing: it says nothing about it.
    expect(render({ scope: 'purchase', landing: classic, replacesCustom: true })).not.toContain('landing custom.');
  });
});
