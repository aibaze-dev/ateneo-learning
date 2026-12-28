import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CUSTOM_VARIABLES, cleanCustomHtml, customDocument, customPriceValues, customStorePage, discountParts, fillCustomVariables, removeDiscountParts, resolveCustomHtml, validateCustomHtml } from '../shared/custom-landing.js';
import { customAdjustPrompt, customLandingPrompt } from '../shared/custom-landing-prompt.js';

const BIBLIA = readFileSync(new URL('../shared/custom-landing-reference.html', import.meta.url), 'utf8');
const MINIMAL = '<div class="x"><p>{{price}}</p><a href="/checkout">Comprar</a></div>';
// What the page shows without its styles and scripts, to look at its text alone.
const visible = html => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '');

describe('the pasted HTML contract', () => {
  it('accepts the Biblia Clara landing as it is', () => {
    expect(validateCustomHtml(BIBLIA)).toEqual([]);
  });

  it('rejects unknown variables, a page without a buy link, an empty one and one too large', () => {
    expect(validateCustomHtml(MINIMAL.replace('{{price}}', '{{originalPrice}}')).join(' ')).toContain('{{originalPrice}}');
    expect(validateCustomHtml(MINIMAL.replace('/checkout', '/comprar')).join(' ')).toContain('/checkout');
    expect(validateCustomHtml('   ')).toHaveLength(1);
    expect(validateCustomHtml(MINIMAL + ' '.repeat(400 * 1024)).join(' ')).toContain('400 KB');
    // Variables inside comments are not read; single quotes and query strings still buy.
    expect(validateCustomHtml("<!-- {{whatever}} --><a href='/checkout?plan=1'>Comprar</a>")).toEqual([]);
  });

  it('fills the prices of each store in its own currency', () => {
    const usd = resolveCustomHtml(BIBLIA, customPriceValues({ price: 1700, compareAtPrice: 4700, currency: 'usd' }));
    const brl = resolveCustomHtml(BIBLIA, customPriceValues({ price: 4990, compareAtPrice: 9990, currency: 'BRL' }));
    expect(visible(usd)).not.toMatch(/\{\{/);
    expect(usd).toContain('$17.00');
    expect(usd).toContain('$47.00');
    expect(usd).toContain('$30.00 USD');
    expect(brl).toContain('R$ 49,90');
    expect(brl).toContain('BRL');
    expect(brl).not.toContain('$17.00');
  });

  it('removes the regular price and the savings when the store has no discount', () => {
    const values = customPriceValues({ price: 1700, currency: 'USD' });
    expect(values.hasDiscount).toBe(false);
    const page = visible(resolveCustomHtml(BIBLIA, values));
    expect(page).not.toMatch(/\{\{/);
    expect(page).not.toContain('bc-hero-was');
    expect(page).not.toContain('bc-hero-save');
    expect(page).not.toContain('Precio normal:');
    expect(page).not.toMatch(/Ahorras/i);
    // The price stays, and so do the rest of the blocks and the buy links.
    expect(page).toContain('$17.00');
    expect(page).toContain('INCLUIDO');
    expect(page.match(/href="\/checkout"/g)?.length).toBe(BIBLIA.match(/href="\/checkout"/g).length);
    // A regular price equal to the price is no discount either.
    expect(customPriceValues({ price: 1700, compareAtPrice: 1700, currency: 'USD' }).hasDiscount).toBe(false);
  });

  it('removes a label left alone, a block marked has_discount, and keeps everything else', () => {
    const html = '<div class="a"><p class="was">Antes: <s>{{original_price}}</s></p><p>Hoy {{price}}</p><section data-if="has_discount"><h2>Oferta</h2></section><p>Te ahorrás <b>{{savings}}</b> hoy</p><a href="/checkout">Comprar</a></div>';
    const without = removeDiscountParts(html);
    expect(without).toBe('<div class="a"><p>Hoy {{price}}</p><p>Te ahorrás  hoy</p><a href="/checkout">Comprar</a></div>');
    expect(removeDiscountParts('<ul><li>Uno<li>Precio: <s>{{original_price}}</s></ul><a href="/checkout">x</a>')).toBe('<ul><li>Uno</ul><a href="/checkout">x</a>');
    expect(fillCustomVariables(html, { ...customPriceValues({ price: 100, compareAtPrice: 200, currency: 'USD' }) })).toContain('<section data-if="has_discount">');
  });

  it('keeps scripts and styles that use a discount variable, filling it with nothing', () => {
    const html = '<div class="b"><style>.b::after{content:"{{savings}}"}</style><p>Antes: <s>{{original_price}}</s></p><script>var was="{{original_price}}";startCarousel();</script><a href="/checkout">x</a></div>';
    const page = resolveCustomHtml(html, customPriceValues({ price: 1700, currency: 'USD' }));
    expect(page).toBe('<div class="b"><style>.b::after{content:""}</style><script>var was="";startCarousel();</script><a href="/checkout">x</a></div>');
  });

  it('names what a store without a regular price hides, and never lets a buy button go with it', () => {
    const banner = '<div class="bar" data-if="has_discount"><style>.bar{color:red}</style>🔥 -70% OFF &nbsp; Oferta por tiempo limitado</div>';
    const html = `${banner}<p>Precio normal: <s>{{original_price}}</s></p><span>Ahorrás {{savings}}</span><div data-if="has_discount"><img src="x.png"></div><a href="/checkout">{{price}}</a>`;
    expect(discountParts(html)).toEqual(['🔥 -70% OFF Oferta por tiempo limitado', 'Precio normal: {{original_price}}', 'Ahorrás {{savings}}', '<div>']);
    expect(discountParts('<p>' + 'a'.repeat(200) + ' {{savings}}</p><a href="/checkout">x</a>')[0]).toHaveLength(91);
    expect(discountParts(MINIMAL)).toEqual([]);
    expect(validateCustomHtml(html)).toEqual([]);
    // The variable loose in a block, the button itself, or a marked block that holds the button.
    for (const eaten of [
      '<section>Antes {{original_price}}<h1>Guía</h1><a href="/checkout">Comprar</a></section>',
      '<a href="/checkout">Comprar y ahorrar {{savings}}</a>',
      '<div data-if="has_discount"><a href="/checkout">Comprar con descuento</a></div><a href="/checkout">Comprar</a>',
    ]) expect(validateCustomHtml(eaten).join(' ')).toContain('Un botón de compra desaparece');
    expect(validateCustomHtml('<a href="/checkout">Comprar <span>y ahorrar {{savings}}</span></a>')).toEqual([]);
    expect(validateCustomHtml(BIBLIA)).toEqual([]);
  });

  it('escapes the values and builds a document whose buy links talk to the store', () => {
    expect(fillCustomVariables('{{price}} {{ currency }}', { price: '<b>', currency: 'USD' })).toBe('&lt;b&gt; USD');
    const page = customDocument({ html: MINIMAL, language: 'es', values: customPriceValues({ price: 1700, currency: 'USD' }) });
    expect(page.startsWith('<!doctype html><html lang="es">')).toBe(true);
    expect(page).toContain('width=device-width');
    expect(page).toContain("postMessage({type:'ateneo:checkout'}");
    // Anchors scroll inside the page and other links open outside the frame.
    expect(page).toContain('scrollIntoView');
    expect(page).toContain("window.open(link.href,'_blank','noopener')");
  });

  it('prioritizes one cover and defers the other 16 images in the reference landing', () => {
    const page = customDocument({ html: BIBLIA, language: 'es', values: customPriceValues({ price: 1700, currency: 'USD' }) });
    const images = page.match(/<img\b[^>]*>/g);
    expect(images).toHaveLength(17);
    expect(images[0]).toContain('fetchpriority="high"');
    expect(images[0]).not.toContain('loading=');
    for (const img of images.slice(1)) expect(img.match(/loading="lazy"/g)).toHaveLength(1);
  });

  it('keeps explicit image hints and recognizes a hero after a logo', () => {
    const marked = `<IMG SRC="cover" fetchPriority = 'HIGH'><img src="other" loading=eager><img loading="lazy" src="last">`;
    const html = '<img src="logo" data-loading="done" alt="loading=lazy > logo">' + marked;
    const page = customDocument({ html, language: 'es', values: { hasDiscount: true } });
    expect(page).toContain('<img loading="lazy" src="logo" data-loading="done" alt="loading=lazy > logo">' + marked);
  });

  it('chooses the hero after removing discounts and ignores inert markup and script strings', () => {
    const inert = `<!-- <img src="a"> --><script>const s = '<img src="b">'</script><template><img src="c"></template><img data-src="d">`;
    const html = inert + '<span data-if="has_discount"><img src="discount"></span><picture><img srcset="cover 2x" /></picture><img src="bonus" />';
    const page = customDocument({ html, language: 'es', values: { hasDiscount: false } });
    expect(page).toContain(inert + '<picture><img fetchpriority="high" srcset="cover 2x" /></picture><img loading="lazy" src="bonus" />');
  });

  it('asks the agent for the landing it already built, design untouched, under the store rules', () => {
    const images = [{ label: 'Portada de Biblia Clara', url: 'https://img.example/cover.webp' }];
    const upload = { url: 'https://example.convex.site/api/landings/assets', token: 'token-for-test' };
    const prompt = customLandingPrompt({ productName: 'Biblia Clara', images, upload, storeId: 'store123' });
    expect(prompt).toContain(`POST por archivo a ${upload.url}`);
    expect(prompt).toContain(`Authorization: Bearer ${upload.token}`);
    expect(prompt).toContain('tipo MIME real');
    expect(prompt).toContain('campo url de la respuesta JSON');
    expect(prompt).not.toContain('src=""');
    expect(prompt).toContain('«Biblia Clara»');
    expect(prompt).toContain('https://img.example/cover.webp');
    // The design comes first, then the rules.
    expect(prompt).toContain('NO TOQUES EL DISEÑO');
    expect(prompt).toContain('IDÉNTICA');
    expect(prompt.indexOf('NO TOQUES EL DISEÑO')).toBeLessThan(prompt.indexOf('REGLAS'));
    // A font stylesheet at the top holds the whole page back until it arrives.
    expect(prompt).toContain('Las fuentes de Google se cargan sin frenar la página');
    expect(prompt).toContain('<a href="/checkout">');
    for (const name of CUSTOM_VARIABLES) expect(prompt).toContain(`{{${name}}}`);
    expect(prompt).toContain('data-if="has_discount"');
    // Only what states a discount is marked: the promotional parts always show.
    expect(prompt).toContain('NO marques nada más: los banners y barras promocionales');
    expect(prompt).toContain('Ningún botón de compra va dentro de un elemento que se borra');
    expect(prompt).toContain('"hidden"');
    // What breaks once pasted: other checkouts, local images, the sandbox and duplicated pixels.
    expect(prompt).toContain('Hotmart');
    expect(prompt).toContain('rutas locales');
    expect(prompt).toContain('localStorage');
    expect(prompt).toContain('Meta Pixel');
    // The landing travels as a file to the store's own address, never through the chat.
    expect(prompt).toContain('curl -sS -X POST "https://example.convex.site/api/landings/custom/store123" -H "Authorization: Bearer token-for-test"');
    expect(prompt).toContain('--data-binary @ateneo-landing.html');
    expect(prompt).toContain('no pegues el HTML en el chat');
    // Where detail used to get lost: the file is built from the real page and compared with it.
    expect(prompt).toContain('CÓMO ARMAR EL ARCHIVO');
    expect(prompt).toContain('Nunca vuelvas a escribir el archivo ni una sección entera');
    expect(prompt).toContain('no recortes ni simplifiques');
    expect(prompt).toContain('Lo comparaste con el original');
    expect(prompt.indexOf('CÓMO ARMAR EL ARCHIVO')).toBeLessThan(prompt.indexOf('REGLAS'));
    expect(prompt).toContain('no se publica sola');
    // After the upload it looks at the page the store shows, not only at its own file.
    expect(prompt).toContain('curl -sS -f "https://example.convex.site/api/landings/custom/store123?view=store" -H "Authorization: Bearer token-for-test" -o ateneo-vista.html');
    expect(prompt.indexOf('CÓMO SUBIR LA LANDING')).toBeLessThan(prompt.indexOf('MIRALA COMO LA MUESTRA LA TIENDA'));
    expect(prompt).not.toContain('solo el HTML completo');
    // No reference page, no translation and no report on the offer.
    expect(prompt).not.toContain('LANDING DE REFERENCIA');
    expect(prompt).not.toContain(BIBLIA.trim().slice(0, 200));
    expect(prompt).toContain('la devolución del dinero se puede solicitar de por vida por soporte');
    expect(prompt).not.toMatch(/traduc|idioma|no coinciden/i);
    // Without images in the store, no images section.
    const bare = customLandingPrompt({ upload, storeId: 'store123' });
    expect(() => customLandingPrompt({})).toThrow('Faltan los datos de subida');
    expect(() => customLandingPrompt({ upload })).toThrow('Faltan los datos de subida');
    expect(bare).not.toContain('IMÁGENES DE LA TIENDA');
    expect(bare).not.toContain('(la de');
  });

  it('asks for the next changes on the draft the store has, and for nothing else', () => {
    const upload = { url: 'https://example.convex.site/api/landings/assets', token: 'token-for-test' };
    const prompt = customAdjustPrompt({ productName: 'Biblia Clara', upload, storeId: 'store123' });
    expect(prompt).toContain('«Biblia Clara»');
    expect(prompt).toContain('Hacé SOLO los cambios que te pido');
    // It starts from the store's file and keeps a copy to prove what changed.
    expect(prompt).toContain('curl -sS -f "https://example.convex.site/api/landings/custom/store123" -H "Authorization: Bearer token-for-test" -o ateneo-landing.html && cp ateneo-landing.html ateneo-landing.base.html');
    expect(prompt).toContain('no vuelvas a exportar la landing desde el proyecto');
    expect(prompt).toContain('diff ateneo-landing.base.html ateneo-landing.html');
    expect(prompt).toContain('?view=store"');
    // Nothing is uploaded twice, and nobody rewrites a section.
    expect(prompt).toContain('no los vuelvas a subir ni cambies esas URLs');
    expect(prompt).toContain('No reescribas el archivo ni una sección entera');
    // The same rules and the same way back to the store as the first prompt.
    const first = customLandingPrompt({ productName: 'Biblia Clara', upload, storeId: 'store123' });
    for (const line of first.split('\n').filter(line => /^[1-7]\. |^curl -sS -X POST/.test(line))) expect(prompt).toContain(line);
    expect(prompt).not.toContain('Exportá la landing');
    // The seller writes the changes right after the last line.
    expect(prompt.endsWith('CAMBIOS QUE TE PIDO\n- ')).toBe(true);
    expect(() => customAdjustPrompt({ upload })).toThrow('Faltan los datos de subida');
  });

  it('shows the draft as the storefront does, in a page that opens from a file', () => {
    const html = '<h1 title="a &amp; b">Guía</h1><s>{{original_price}}</s><a href="/checkout">Comprar por {{price}}</a>';
    const page = customStorePage({ html, language: 'es', title: 'Guía "clara"', values: customPriceValues({ price: 1700, compareAtPrice: null, currency: 'USD' }) });
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"');
    expect(page).toContain('<title>Guía &quot;clara&quot;</title>');
    // The frame holds the very document the store builds, as an attribute.
    const inner = customDocument({ html, language: 'es', values: customPriceValues({ price: 1700, compareAtPrice: null, currency: 'USD' }) });
    const srcdoc = /srcdoc="([^"]*)"/.exec(page)[1];
    expect(srcdoc.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')).toBe(inner);
    expect(inner).toContain('$17');
    expect(inner).not.toContain('<s>');
    expect(page).toContain('ateneo:checkout');
  });

  it('takes the HTML out of a Markdown code fence and leaves any other text as it is', () => {
    const html = '<div>\n<a href="/checkout">{{price}}</a>\n</div>';
    expect(cleanCustomHtml('```html\n' + html + '\n```\n')).toBe(html);
    expect(cleanCustomHtml('```\n' + html + '\n```')).toBe(html);
    expect(cleanCustomHtml(html + '\n')).toBe(html + '\n');
    expect(cleanCustomHtml(BIBLIA)).toBe(BIBLIA);
  });
});
