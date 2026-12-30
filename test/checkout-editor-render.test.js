import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { content, product } from './helpers';
import { DEFAULT_ACCENT } from '../shared/purchase-theme.js';
import { COLOR_LABELS, EMPTY_CHECKOUT, shownCheckout } from '../shared/checkout-content.js';
import { COLOR_ROWS, COLOR_ISSUES, colorFocusCss } from '../src/panel/checkout/color-roles.js';
import { COLOR_ROLES, purchaseTheme } from '../shared/purchase-theme.js';
import { Window } from 'happy-dom';
import { popupJourney } from '../shared/popup-journey.js';
import { CHECKOUT_SECTIONS } from '../shared/checkout-sections.js';
import { PreviewEditing } from '../src/storefront/PreviewEditing.jsx';
import { PostPurchasePreview } from '../src/panel/checkout/PostPurchasePreview.jsx';

// The editor only needs its form here: nothing is sent to a backend.
vi.mock('convex/react', () => ({ useAction: () => async () => ({}), useMutation: () => async () => ({}), useQuery: () => undefined, useConvex: () => ({ query: async () => null }), useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
const { CheckoutEditor } = await import('../src/panel/checkout/CheckoutEditor.jsx');
const { DirectCheckout } = await import('../src/panel/market/StoreDashboardPage.jsx');

const products = [{ _id: 'p1', ...product('Guía', 'guide') }];
const offer = { _id: 'o1', name: 'Oferta' };
// The market the preview shows, as OfferCheckoutPage builds it from what that market sells.
const store = {
  _id: 's1', name: 'Tienda', status: 'active', currency: 'usd', language: 'es', subdomain: 'guide',
  offer: { mainProductId: 'p1', price: 2700, bonuses: [], upsells: [] }, postPurchase: { enabled: false, price: 0 },
};
// What offer_checkout.get returns: a saved draft with changes over what is published.
const checkout = { sourceLanguage: 'es', draft: { ...content, checkout: { showExit: false, showTimer: false } }, published: content };
const render = props => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(CheckoutEditor, { offer, checkout, store, products, onSave: async () => {}, ...props })));
// Whether the switch of an option is on.
const isOn = (html, label) => html.match(new RegExp(`${label}.*?aria-checked="(true|false)"`))[1] === 'true';
const activeTab = html => html.match(/aria-selected="true"[^>]*>([^<]+)</)[1];
// The state each color row shows: the seller's own, the default one, or following the main color.
const chips = (html, label) => html.match(new RegExp(`rounded-full[^>]*>${label}<`, 'g')) ?? [];

describe('the checkout editor', () => {
  it('shows its three tabs, the saved options and what is left to publish', () => {
    const html = render();
    expect(html).toContain('Diseño y comportamiento');
    for (const tab of ['Checkout', 'Popups', 'Post-compra']) expect(html).toMatch(new RegExp(`role="tab"[^>]*>${tab}</button>`));
    expect(activeTab(html)).toBe('Checkout');
    expect(html).toContain('Guardar borrador');
    expect(html).toContain('Publicar checkout');
    expect(html).toContain('Hay cambios guardados sin publicar.');
    // An option the seller turned off is off; one nobody set keeps its default.
    expect(isOn(html, 'Mostrar popup al salir')).toBe(false);
    expect(isOn(html, 'Mostrar avisos de compra simulados')).toBe(false);
    expect(isOn(render({ checkout: { ...checkout, draft: content } }), 'Mostrar popup al salir')).toBe(true);
    // The options of the other tabs are in the form too.
    expect(html).toContain('14:59');
    // One row per color of the checkout, each following the main one until the seller chooses it.
    for (const label of Object.values(COLOR_LABELS)) expect(html).toContain(`>${label}</label>`);
    expect(chips(html, 'Automático')).toHaveLength(5);
    expect(chips(html, 'Por defecto')).toHaveLength(1);
    expect(html).not.toMatch(/Volver a automático|Volver todas las categorías|Color de la franja de pago seguro/);
    expect(html).toContain('Aviso al tocar «Volver a la oferta»');
    expect(html).toContain('00:00');
    expect(html).toContain('6 personas comprando ahora');
    expect(html).not.toMatch(/Mostrar contador|Barra roja|Cupos al entrar|Falta nombre|nameError|vuelve a empezar/);
    expect(html).toContain('Mostrar oferta al volver atrás en el checkout');
    expect(html).toContain('Mostrar portada de la oferta');
    // The fixed texts follow each market's language: the form has no field for them.
    expect(html).toContain('siguen el idioma del mercado');
    expect(html).not.toContain(' textos</small>');
    expect(html).not.toContain('Idioma del navegador');
    expect(html).not.toContain('Nombre del producto principal');
    expect(html).not.toContain('Popup al salir de la landing');
  });

  it('says whether the published checkout is up to date', () => {
    expect(render({ checkout: { ...checkout, draft: content } })).toContain('Lo publicado está al día.');
    expect(render({ checkout: { ...checkout, published: null } })).toContain('Hay cambios guardados sin publicar.');
    expect(render({ checkout: { sourceLanguage: 'es', draft: EMPTY_CHECKOUT, published: null } })).toContain('Se usa el checkout predeterminado.');
  });

  it('has the color of the checkout: the default one, or its own, and the prompt that sends it', () => {
    const html = render();
    expect(html).toContain('>Colores</h2>');
    expect(chips(html, 'Por defecto')).toHaveLength(1);
    expect(html).toContain(`value="${DEFAULT_ACCENT}"`);
    expect(html).toContain('Copiar prompt de color');
    expect(html).not.toContain('Volver al color por defecto');
    // No other color reaches it: not the quiz's, not a landing's.
    expect(html).not.toContain('color del quiz');
    expect(html).not.toContain('color automático');
    const own = render({ checkout: { ...checkout, draft: { ...checkout.draft, purchaseStyle: { accentColor: '#0055aa' } } } });
    expect(chips(own, 'Propio')).toHaveLength(1);
    expect(own).toContain('value="#0055aa"');
    expect(own).toContain('Volver al color por defecto');
    expect(own).toContain('Copiar prompt de color');
  });

  it('fixes the lifetime guarantee and keeps the legal links editable, whatever the store has published', () => {
    const draft = { ...checkout.draft, guarantee: { enabled: true, text: '30 días.', days: 30 }, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms', privacyUrl: '' } };
    const legalOf = html => html.slice(html.indexOf('id="checkoutLegal"'), html.indexOf('</details>', html.indexOf('id="checkoutLegal"')));
    const html = render({ checkout: { ...checkout, draft } });
    const legal = legalOf(html);
    for (const label of ['Marca', 'URL de privacidad', 'URL de términos', 'URL de la política de devoluciones', 'Nombre del cargo', 'de por vida']) expect(legal).toContain(label);
    expect(legal).toContain('value="Marca"');
    expect(legal).toContain('value="https://example.com/terms"');
    expect(legal).not.toMatch(/30 días|Días de garantía|Activar garantía|Condiciones de garantía/);
    expect(legal).not.toMatch(/ disabled=""/);
    expect(html).not.toContain('Los maneja la landing publicada');
    expect(html).not.toMatch(/<fieldset disabled/);
    // Only a save or an upload in course holds the form.
    expect(legalOf(render({ checkout: { ...checkout, draft }, uploading: true }))).toMatch(/ disabled=""/);
  });

  it('opens on the tab of the section a link names', () => {
    expect(activeTab(render({ hash: '#checkoutColor' }))).toBe('Checkout');
    expect(activeTab(render({ hash: '#popupBack' }))).toBe('Popups');
    expect(render({ hash: '#popupBack' })).toContain('El comprador pide un descuento en el aviso del checkout.');
    expect(render()).toContain('El comprador revisa el pedido');
    expect(render({ hash: '#postPurchaseVideo' })).toContain('Con tarjeta guardada, compra el adicional en un clic.');
    expect(activeTab(render({ hash: '#postPurchaseVideo' }))).toBe('Post-compra');
  });

  it('shows each color the seller chose as their own, what it did with it, and the old band color', () => {
    const withStyle = (purchaseStyle, options = {}) => render({ checkout: { ...checkout, draft: { ...content, checkout: options, purchaseStyle } } });
    const own = withStyle({ accentColor: '#2040a0', buttonColor: '#0b7a75', highlightColor: '#ffe45c' });
    expect(chips(own, 'Propio')).toHaveLength(3);
    expect(chips(own, 'Automático')).toHaveLength(3);
    expect(own).toContain('value="#0b7a75"');
    expect(own).toContain('Volver al color por defecto');
    expect(own.match(/Volver a automático/g)).toHaveLength(2);
    expect(own).toContain('Volver todas las categorías a automático');
    expect(own).toContain(COLOR_ISSUES.darkened);
    // A page background too dark for its text is told before saving: the server refuses it too.
    expect(withStyle({ backgroundColor: '#111827' })).toContain(COLOR_ISSUES['too-dark']);
    expect(withStyle({ backgroundColor: '#f3ead7' })).not.toContain(COLOR_ISSUES['too-dark']);
    // A checkout that colored only its band keeps it, shown in the row that now paints the headers too.
    const band = withStyle({}, { urgencyColor: '#aa5500' });
    expect(band).toContain('value="#aa5500"');
    expect(band).toContain('Hoy pinta solo la franja');
    expect(chips(band, 'Propio')).toHaveLength(1);
  });

  it('has one screen index and marks only destinations disabled by the market', () => {
    for (const enabled of [true, false]) {
      const market = { ...store, downsell: { enabled, percent: 20 },
        postPurchase: { enabled, productId: 'p1', price: 4700, downsellPercent: 20 } };
      const draft = { ...content, checkout: { showExit: enabled } };
      const html = render({ store: market, checkout: { ...checkout, draft } });
      const panel = html.split('class="editor-preview-panel"')[1];
      expect(panel).toMatch(/Pantalla.*Antes del pago.*Después del pago.*<details><summary[^>]*>Otros estados.*Estado del checkout/);
      expect(html).not.toMatch(/Mapa de modales|Reiniciar recorrido|Simular regreso|Ver la ruleta|Ver último descuento|Ver post-compra|Ver oferta con descuento/);
      const index = panel.split('</select>')[0];
      expect(index.match(/<option /g)).toHaveLength(11);
      expect(index).not.toMatch(/popup-offer-return|popup-offer-unlocked|Procesando pago/);
      const entries = popupJourney({ content: draft, postPurchaseOffer: enabled && view.postPurchaseOffer,
        downsell: enabled && { price: 2160, finalPrice: 1890 } });
      for (const { target, enabled } of entries) {
        const option = index.match(new RegExp('<option value="' + target + '">([^<]+)'))[1];
        expect(option.endsWith(' · desactivado'), target).toBe(!enabled);
      }
      expect(index.match(/ · desactivado/g) ?? []).toHaveLength(entries.filter(entry => !entry.enabled).length);
    }
  });

  it('shows the card variant only for available offers before the final discount', () => {
    const market = { ...store, postPurchase: { enabled: true, productId: 'p1', price: 4700, downsellPercent: 20 } };
    for (const hash of ['#postPurchase', '#postPurchaseDownsell']) {
      const html = render({ store: market, hash });
      expect(html).toMatch(/aria-pressed="true"[^>]*>Con tarjeta guardada.*aria-pressed="false"[^>]*>Sin tarjeta guardada/);
      expect(html).toContain('Ver en pop-up');
    }
    expect(render({ store: market, hash: '#postPurchaseFinal' })).not.toContain('Tarjeta de la vista previa');
    expect(render({ hash: '#postPurchaseDownsell' })).not.toContain('Tarjeta de la vista previa');
  });

  it('previews the purchase of a market, or says what that market lacks', () => {
    const empty = 'La vista previa requiere un mercado con producto principal, traducción y precio.';
    expect(render()).toContain('Vista previa');
    // The pages a buyer sees, and the email that delivers the purchase.
    expect(render()).toContain('<option value="email">Email de entrega</option>');
    expect(render()).not.toContain(empty);
    // A market without a main product or a price sells nothing yet: the form is still there.
    const unpriced = render({ store: { ...store, offer: { bonuses: [], upsells: [] }, postPurchase: {} } });
    expect(unpriced).toContain(empty);
    expect(unpriced).toContain('Publicar checkout');
  });

  it('keeps direct access in the market and links to the offer preview', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(DirectCheckout, { store: { ...store, offerId: 'o1' } })));
    expect(html).toContain('/panel/ofertas/o1/checkout?mercado=s1');
    expect(html).toContain('Abrir el checkout sin landing ni quiz');
  });
});

// What the editor hands its preview (CheckoutEditor builds it from the market it shows): the
// checkout as that market reads it, what it sells and its post-purchase offer.
const view = {
  subdomain: store.subdomain, previewExtras: [], downsell: null,
  content: { ...shownCheckout({ ...content, footer: { brandName: 'Marca', termsUrl: 'https://example.com/terms', privacyUrl: 'https://example.com/privacy' }, postPurchaseBenefits: { enabled: true, items: [{ title: 'Plantillas', description: 'Listas para usar' }] } }, 'es'), language: 'es' },
  store: { name: 'Marca', currency: 'usd', language: 'es' },
  offer: { main: { productId: 'p1', name: 'Guía', description: 'Descripción de Guía', coverUrl: '', price: 2700 }, bonuses: [{ productId: 'p2', name: 'Bono', description: '', coverUrl: '' }], upsells: [{ productId: 'p3', name: 'Extra', description: '', coverUrl: '', price: 900 }] },
  postPurchaseOffer: { productId: 'p4', name: 'Curso', description: 'Descripción de Curso', coverUrl: '', price: 4700, downsellPercent: 20, downsellPrice: 3760, finalPercent: 30, finalPrice: 3290 },
};
const previewOf = props => renderToStaticMarkup(createElement(MemoryRouter, null,
  createElement(PreviewEditing, { onSelectSection: () => {} }, createElement(PostPurchasePreview, { view, ...props }))));
const sectionsOf = html => [...html.matchAll(/data-editor-section="([^"]+)"/g)].map(match => match[1]);

it('puts checkout extras between the card and pay button, outside the summary', async () => {
  const { CheckoutView } = await import('../src/storefront/CheckoutPages.jsx');
  const renderCheckout = (offer, props) => renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(CheckoutView, { preview: true, view: { ...view, offer }, ...props })));
  const html = renderCheckout(view.offer);
  expect(html).toMatch(/<\/aside>.*1234 1234 1234 1234.*id="checkout-extras".*checkout-pay/);
  expect(html.match(/id="checkout-extras"/g)).toHaveLength(1);
  expect(html).toMatch(/Pago seguro.*14:59.*Garantía de devolución de por vida.*type="email".*checkout-pay.*6 personas están comprando ahora/);
  expect(html).toContain('No recordarme');
  expect(renderCheckout(view.offer, { view: { ...view, postPurchaseOffer: null } })).not.toContain('No recordarme');
  expect(renderCheckout(view.offer, { previewState: 'unavailable' })).not.toContain('No recordarme');
  expect(html).toMatch(/Pago exprés.*type="email".*Medio de pago/);
  expect(html).not.toMatch(/autocomplete="name"|name="name"/);
  expect(renderCheckout({ ...view.offer, upsells: [] })).not.toContain('checkout-extras');
});

it('distinguishes an ended email promotion from the independent checkout timer', async () => {
  const { CheckoutView } = await import('../src/storefront/CheckoutPages.jsx');
  const renderReturn = ended => renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(CheckoutView, { preview: true, view, cartReturn: { view: { ended } } })));
  const running = renderReturn(false);
  expect(running).not.toContain('No recordarme');
  expect(running).not.toContain('La oferta termina en');
  expect(running).toContain('14:59');
  const ended = renderReturn(true);
  expect(ended).toContain('Esta promoción terminó');
  expect(ended).toContain('14:59');
  expect(ended).not.toContain('La oferta termina en');
  expect(ended).toContain('checkout-pay');
});

describe('the simulated post-purchase journey', () => {
  it.each([true, false])('renders the page and pop-up with saved card = %s', withCard => {
    const page = previewOf({ withCard, modal: false });
    const dialog = previewOf({ withCard }).split('<dialog')[1];
    expect(page.includes('Pagar $47.00 USD · VISA •••• 4242')).toBe(withCard);
    expect(dialog.includes('Sí, comprar ahora')).toBe(withCard);
    expect(dialog).not.toContain('4242');
    for (const modal of [true, false]) {
      const wheel = previewOf({ withCard, stage: 'wheel', modal });
      expect(wheel).toContain('wheel-invite');
      expect(wheel).not.toMatch(/4242|Usar otro medio de pago|Comprar ahora con descuento/);
      const prize = previewOf({ withCard, stage: 'downsell', modal });
      const result = modal ? prize.split('<dialog')[1] : prize;
      expect(result).toContain('$37.60 USD');
      expect(result.includes('Comprar ahora con descuento')).toBe(withCard);
      expect(result.includes('Usar otro medio de pago')).toBe(withCard);
      expect(result).not.toContain('VISA');
    }
    for (const html of [previewOf({ withCard, stage: 'final' }), previewOf({ withCard, state: 'payment' })]) {
      expect(html).not.toMatch(/No recordarme|4242|Usar otro medio de pago/);
    }
  });

  it('shows the configured purchase sender in the email hint only when appropriate', () => {
    const withSender = { ...view, sender: 'Ateneo Learning <support@mail.ateneolearning.store>' };
    for (const state of ['paid', 'pending']) {
      expect(previewOf({ view: withSender, state })).toContain('Ateneo Learning &lt;support@mail.ateneolearning.store&gt;');
    }
    expect(previewOf({ view: withSender, state: 'saved' })).not.toContain('spam-notice');
    expect(previewOf({ state: 'paid' })).not.toContain('spam-notice');
  });
  it('keeps the first offer, the confirmation and the wheel separate', () => {
    const celebration = previewOf({ state: 'celebration' });
    expect(celebration).toContain('purchase-celebration');
    expect(celebration).not.toContain('<dialog');
    const initial = previewOf();
    expect(initial).toContain('<dialog');
    expect(initial).toContain('offer-intro');
    expect(initial).not.toContain('page-wheel');
    const page = previewOf({ modal: false });
    expect(page).toContain('offer-pitch');
    expect(page).not.toContain('<dialog');
    expect(page).not.toContain('page-wheel');
    const wheel = previewOf({ stage: 'wheel' });
    expect(wheel).toContain('page-wheel');
    expect(wheel).not.toContain('<dialog');
    expect(wheel).not.toContain('wheel-checkout');
    const disabled = { ...view, content: { ...view.content, popupOptions: { postDownsell: false } } };
    expect(previewOf({ view: disabled, stage: 'wheel' })).not.toContain('page-wheel');
  });

  it('loads only one player at a time and keeps the price and actions outside the scrolling media', () => {
    const postPurchaseVideo = { enabled: true, url: 'https://example.com/intro.mp4', format: 'reel' };
    const videoView = { ...view, content: { ...view.content, postPurchaseVideo } };
    const intro = previewOf({ view: videoView });
    expect(intro.match(/<video /g)).toHaveLength(1);
    expect(intro).toMatch(/offer-intro-body.*<video .*offer-intro-decision.*47.00 USD.*offer-actions/s);
    const wheel = previewOf({ view: videoView, stage: 'wheel' });
    expect(wheel.match(/<video /g)).toHaveLength(1);
    expect(wheel).not.toContain('<dialog');
  });

  it.each([['offer', '47.00'], ['downsell', '37.60'], ['final', '32.90']])('opens payment at the %s price without collecting a second contact', (stage, price) => {
    const dialog = previewOf({ stage, state: 'payment' }).split('<dialog')[1];
    expect(dialog).toContain('post-payment-summary');
    expect(dialog).toContain('Curso');
    expect(dialog).not.toContain('Descripción de Curso');
    expect(dialog).toContain('checkout-pay');
    expect(dialog).toContain(`Pagar $${price} USD`);
    expect(dialog).not.toContain('type="email"');
    expect(dialog).toMatch(/Pago exprés.*Medio de pago/s);
    expect(dialog).not.toContain('<iframe');
  });

  it('shows the selected products and their actual file and site labels without live links', () => {
    const main = { ...view.offer.main, deliverables: [
      { title: 'Cuaderno', kind: 'file', url: 'https://example.org/download.pdf' },
      { title: 'Curso online', kind: 'link', url: 'https://example.org/app' },
    ] };
    const receipt = previewOf({ state: 'paid', view: { ...view, offer: { ...view.offer, main } } });
    expect(receipt).toContain('Cuaderno');
    expect(receipt).toContain('Curso online');
    expect(receipt).toContain('is-web');
    expect(receipt).toContain('$36.00 USD');
    expect(receipt).not.toContain('https://example.org/');
  });
});

describe('the parts of the preview that open a section of the editor', () => {
  it('name a section the editor has, in every page a buyer sees', () => {
    const found = pattern => ['storefront'].flatMap(folder => readdirSync(new URL(`../src/${folder}/`, import.meta.url))
      .filter(name => name.endsWith('.jsx'))
      .flatMap(name => [...readFileSync(new URL(`../src/${folder}/${name}`, import.meta.url), 'utf8').matchAll(pattern)].map(match => [`${folder}/${name}`, match[1]])));
    // A part names its section in the call, or a page passes it down as a prop.
    const called = found(/edit\('([^']+)'\)/g);
    const passed = found(/\b(?:editKey|editorSection) ?= ?['"]([^'"]+)['"]/g);
    expect(called.length).toBeGreaterThan(0);
    expect(called.map(([file]) => file)).toContain('storefront/PostPurchaseContent.jsx');
    expect(passed.length).toBeGreaterThan(0);
    const ids = [...called, ...passed];
    expect(ids.filter(([, id]) => !Object.hasOwn(CHECKOUT_SECTIONS, id))).toEqual([]);
  });

  it('keeps all six editable benefits behind the three-title dialog preview', () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ title: `Título ${i}`, description: `Detalle ${i}` }));
    const content = { ...view.content, postPurchaseBenefits: { enabled: true, items } };
    const html = previewOf({ view: { ...view, content }, stage: 'offer' });
    const dialog = html.slice(html.indexOf('<dialog'), html.indexOf('</dialog>'));
    expect(sectionsOf(dialog)).toContain('postPurchaseBenefits');
    expect(dialog.match(/Título \d/g)).toHaveLength(3);
    expect(dialog).not.toContain('Detalle 0');
    expect(html).toContain('Detalle 5');
    expect(items).toHaveLength(6);
  });

  it('are drawn in the thank-you page and every step of its offer without breaking the preview', () => {
    const steps = { offer: 'postPurchase', downsell: 'postPurchaseDownsell', final: 'postPurchaseFinal' };
    for (const [stage, section] of Object.entries(steps)) {
      const html = previewOf({ stage });
      expect(html, stage).toMatch(/<footer[^>]*data-editor-section="checkoutLegal"/);
      expect(sectionsOf(html), stage).toEqual(expect.arrayContaining([section, 'postPurchaseBenefits']));
      expect(html, stage).toContain('Curso');
    }
    // The page after the payment, with no offer over it.
    const paid = previewOf({ state: 'paid' });
    expect(paid).toMatch(/<footer[^>]*data-editor-section="checkoutLegal"/);
    expect(paid).toContain('© ' + new Date().getFullYear() + ' Marca.');
    expect(paid).not.toContain('role="dialog"');
    // Every part drawn names a section of the editor, and outside the editor none is marked.
    for (const id of sectionsOf(previewOf({ stage: 'final' }) + paid)) expect(CHECKOUT_SECTIONS).toHaveProperty(id);
    expect(renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PostPurchasePreview, { view })))).not.toContain('data-editor-section');
  });
});

describe('the colors of the checkout in its preview', () => {
  it('lists every color the checkout saves, each with the page that shows it', () => {
    expect(COLOR_ROWS.map(row => row.role)).toEqual(COLOR_ROLES);
    for (const row of COLOR_ROWS) expect(row, row.role).toMatchObject({ label: COLOR_LABELS[row.role], hint: expect.any(String), target: expect.any(String) });
    // Every category follows the main color through one tone of the palette; the main color follows none.
    expect(COLOR_ROWS.map(row => row.token && Object.hasOwn(purchaseTheme(), row.token))).toEqual([null, true, true, true, true, true]);
    expect(colorFocusCss('accentColor')).toBe('');
    expect(colorFocusCss('buttonColor')).toContain('.checkout-pay');
    expect(colorFocusCss(null)).toBe('');
  });

  it('outlines something on the page it opens for each color', async () => {
    const { CheckoutView } = await import('../src/storefront/CheckoutPages.jsx');
    const pages = {
      checkout: renderToStaticMarkup(createElement(MemoryRouter, null, createElement(CheckoutView, { preview: true, view }))),
      'post-wheel': previewOf({ stage: 'wheel' }),
    };
    for (const row of COLOR_ROWS.filter(item => item.marks.length)) {
      const { document } = new Window();
      document.body.innerHTML = pages[row.target];
      expect(pages[row.target], row.role).toBeTruthy();
      const found = row.marks.filter(mark => { try { return document.querySelector(mark); } catch { return false; } });
      expect(found, `${row.role} on ${row.target}`).not.toEqual([]);
    }
  });

  it('lets the band of the preview open the colors of the editor', async () => {
    const { CheckoutView } = await import('../src/storefront/CheckoutPages.jsx');
    const page = createElement(CheckoutView, { preview: true, view });
    const edited = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PreviewEditing, { onSelectSection: () => {} }, page)));
    expect(edited).toMatch(/<header[^>]*class="checkout-urgency-bar"[^>]*data-editor-section="checkoutColor"/);
    expect(renderToStaticMarkup(createElement(MemoryRouter, null, page))).not.toContain('data-editor-section');
  });
});
