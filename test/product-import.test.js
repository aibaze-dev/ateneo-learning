import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { api } from './api';
import { ADMIN, backend, fileExists, rows, signedIn, storedFile } from './helpers';
import { IMAGE_MAX_SIDE, IMAGE_QUALITY, MEDIA } from '../shared/media.js';
import { ROLE_LIMITS } from '../shared/limits.js';
import { PRODUCT_IMPORT_PATH, PRODUCT_UPLOAD_URL_PATH, importFolderError, importPath, languageFolder, productImportPrompt, readImport } from '../shared/product-import.js';
import { ProductImport, importMarkets } from '../src/panel/products/ProductsPage.jsx';

const token = 'test-upload-token';
// Opening a market in another language queues the translation of the products: it never runs here.
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('UPLOAD_TOKEN', token); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const PDF = 'application/pdf';

// An offer in Spanish with its first market open and no products, and an agent with the token.
async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { offerId, storeId } = await admin.mutation(api.offers.open, { name: 'Oferta', language: 'es' });
  const post = (path, body, authorization = `Bearer ${token}`) => t.fetch(path, {
    method: 'POST', headers: { authorization, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const send = (products, { store = storeId, authorization } = {}) => post(PRODUCT_IMPORT_PATH + store, { products }, authorization);
  // One product of the sheet, with its two files already uploaded.
  const item = async (role, name, { description = `Descripción de ${name}`, cover = 'image/webp', file = PDF, coverSize = 2048, fileSize = 4096, ...extra } = {}) => ({
    role, name, description, cover: await storedFile(t, cover, coverSize), file: await storedFile(t, file, fileSize), ...extra,
  });
  const products = (offer = offerId) => t.run(ctx => ctx.db.query('products').withIndex('by_offer', q => q.eq('offerId', offer)).collect());
  const url = id => t.run(ctx => ctx.storage.getUrl(id));
  return { t, admin, offerId, storeId, post, send, item, products, url };
}

// A product without what tells one offer's from another's.
const bare = ({ _id, _creationTime, offerId, ...product }) => product;
const named = ({ role, name, _id }) => ({ role, name, productId: _id });

describe('the first load of the products of an offer', () => {
  it('takes nothing without the upload token', async () => {
    const f = await fixture();
    for (const authorization of ['', 'Bearer wrong']) {
      expect((await f.post(PRODUCT_UPLOAD_URL_PATH, undefined, authorization)).status).toBe(401);
      expect((await f.send([await f.item('main', 'Guía')], { authorization })).status).toBe(401);
    }
    vi.stubEnv('UPLOAD_TOKEN', '');
    expect((await f.send([await f.item('main', 'Guía')])).status).toBe(401);
    expect(await f.products()).toEqual([]);
  });

  it('hands out an address to upload one file straight to storage', async () => {
    const f = await fixture();
    const response = await f.post(PRODUCT_UPLOAD_URL_PATH);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ uploadUrl: expect.stringContaining('/api/storage/upload') });
  });

  it('creates the products the form of the panel would create', async () => {
    const f = await fixture();
    const sheet = [
      await f.item('main', '  Guía de huerta  '), await f.item('bonus', 'Calendario de siembra'), await f.item('bonus', 'Recetas'),
      await f.item('upsell', 'Audiolibro'), await f.item('post_purchase', 'Curso avanzado', { cover: 'image/png' }),
    ];
    const response = await f.send(sheet);
    expect(response.status).toBe(200);
    const imported = await f.products();
    expect(await response.json()).toEqual({
      ok: true, updated: [], skipped: [], missing: [],
      created: sheet.map((item, index) => ({ role: item.role, name: item.name.trim(), productId: imported[index]._id, file: { bytes: 4096 }, cover: { bytes: 2048 } })),
    });
    // The same products, loaded by hand in another offer: what the form sends for each one.
    const twin = await f.admin.mutation(api.offers.open, { name: 'Melliza', language: 'es' });
    for (const item of sheet) {
      await f.admin.mutation(api.products.create, {
        offerId: twin.offerId, type: 'e-book', role: item.role, name: item.name, description: item.description, featured: false, covers: {}, texts: {},
        coverUrl: await f.url(item.cover), files: [{ language: 'es', deliverables: [{ kind: 'file', title: item.name.trim(), url: await f.url(item.file) }] }],
      });
    }
    expect(imported.map(bare)).toEqual((await f.products(twin.offerId)).map(bare));
    // In the order of the sheet, each in its place of the offer.
    expect(imported.map(({ role, name, position }) => [role, name, position])).toEqual([
      ['main', 'Guía de huerta', 0], ['bonus', 'Calendario de siembra', 0], ['bonus', 'Recetas', 1], ['upsell', 'Audiolibro', 0], ['post_purchase', 'Curso avanzado', 0],
    ]);
    // Nothing is priced and the post-purchase offer stays off: that is set in the panel.
    expect((await f.admin.query(api.stores.get, { id: f.storeId })).prices).toEqual([]);
    expect((await f.admin.query(api.offers.get, { id: f.offerId })).postPurchase.enabled).toBe(false);
  });

  it('creates nothing when one product of the sheet is wrong', async () => {
    const f = await fixture();
    const good = await f.item('main', 'Guía');
    const epub = await f.item('bonus', 'Bono en EPUB', { file: 'application/epub+zip' });
    const heavy = await f.item('bonus', 'Bono pesado', { coverSize: MEDIA.image.maxBytes + 1 });
    const page = await f.item('upsell', 'Extra', { cover: 'text/html' });
    const long = await f.item('upsell', 'x'.repeat(121));
    const lost = { role: 'bonus', name: 'Sin archivo', description: '', cover: good.cover, file: 'no-es-un-id' };
    const response = await f.send([good, epub, heavy, page, long, lost]);
    expect(response.status).toBe(422);
    const { error, errors } = await response.json();
    expect(error).toBe('invalid_import');
    expect(errors).toEqual([
      'PDF de «Bono en EPUB»: El entregable tiene que ser un PDF (Content-Type: application/pdf).',
      expect.stringMatching(/^Portada de «Bono pesado»: Este archivo pesa .* MB y el máximo es 5 MB\.$/),
      expect.stringMatching(/^Portada de «Extra»: Elegí un archivo JPG, PNG, WebP, GIF o AVIF de hasta 5 MB\.$/),
      expect.stringMatching(/: Nombre: usá hasta 120 caracteres\.$/),
      'PDF de «Sin archivo»: no está en el storage. Subilo de nuevo y usá el storageId de la respuesta.',
    ]);
    expect(await f.products()).toEqual([]);
    // Nothing is deleted on the word of the agent, not even a refused file: the good ones wait
    // for the corrected sheet.
    for (const kept of [good.cover, good.file, epub.cover, epub.file, heavy.cover, page.cover]) expect(await fileExists(f.t, kept)).toBe(true);
    expect(await rows(f.t, 'storedFiles')).toEqual([]);
    expect((await f.send([good])).status).toBe(200);
  });

  it('refuses a sheet that is not one', async () => {
    const f = await fixture();
    const good = await f.item('main', 'Guía');
    for (const body of ['not json', {}, { products: [] }, { products: [{ ...good, role: 'gift' }] }, { products: [{ ...good, file: '' }] }, { products: [{ ...good, cover: '' }] }, { products: [{ ...good, name: 7 }] }]) {
      const response = await f.post(PRODUCT_IMPORT_PATH + f.storeId, body);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ error: 'invalid_import', errors: [expect.any(String)] });
    }
    expect(readImport({ products: Array(Object.values(ROLE_LIMITS).reduce((a, b) => a + b) + 1).fill(good) }).errors).toHaveLength(1);
    for (const store of ['nope', f.offerId]) expect((await f.send([good], { store })).status).toBe(404);
    expect(await f.products()).toEqual([]);
  });

  it('keeps to the places an offer has', async () => {
    const f = await fixture();
    const twice = await f.send([await f.item('main', 'Guía'), await f.item('main', 'Otra guía')]);
    expect(await twice.json()).toMatchObject({ error: 'invalid_import', errors: ['La oferta ya tiene un producto principal.'] });
    const repeated = await f.send([await f.item('bonus', 'Recetas'), await f.item('bonus', ' recetas ')]);
    expect((await repeated.json()).errors).toEqual(['«recetas»: está dos veces en la ficha.']);
    // The first load has no other cover to show.
    const bare = await f.send([{ ...await f.item('main', 'Guía'), cover: '', productId: 'x' }]);
    expect((await bare.json()).errors).toEqual(['Portada de «Guía»: falta "cover".']);
    expect(await f.products()).toEqual([]);
  });

  it('leaves the products the offer already has as they are', async () => {
    const f = await fixture();
    const sheet = [await f.item('main', 'Guía'), await f.item('bonus', 'Recetas')];
    await f.send(sheet);
    const first = await f.products();
    // The same sheet again: nothing new, and the files in use stay.
    expect(await (await f.send(sheet)).json()).toEqual({ ok: true, created: [], updated: [], missing: [], skipped: [{ role: 'main', name: 'Guía' }, { role: 'bonus', name: 'Recetas' }] });
    expect(await f.products()).toEqual(first);
    for (const item of sheet) for (const id of [item.cover, item.file]) expect(await fileExists(f.t, id)).toBe(true);
    // Sent again with new uploads and one more product: only that one is created, and the
    // product that existed keeps its own files.
    const again = await f.item('main', 'guía'), added = await f.item('bonus', 'Calendario');
    expect(await (await f.send([again, added])).json()).toMatchObject({ created: [{ role: 'bonus', name: 'Calendario' }], skipped: [{ role: 'main', name: 'guía' }] });
    expect((await f.products()).map(product => product.name)).toEqual(['Guía', 'Recetas', 'Calendario']);
    expect((await f.products())[0].coverUrl).toBe(await f.url(sheet[0].cover));
    expect(await rows(f.t, 'storedFiles')).toHaveLength(6);
  });
});

describe('a new language of the products of an offer', () => {
  // The offer loaded in Spanish, with its market in Portuguese just opened.
  async function translated() {
    const f = await fixture();
    await f.send([await f.item('main', 'Guía'), await f.item('bonus', 'Recetas'), await f.item('bonus', 'Calendario'), await f.item('upsell', 'Audiolibro')]);
    const pt = await f.admin.mutation(api.stores.create, { offerId: f.offerId, language: 'pt' });
    const [main, recipes, calendar, audio] = await f.products();
    const sendPt = products => f.send(products, { store: pt });
    return { ...f, pt, main, recipes, calendar, audio, sendPt };
  }

  it('adds to each product what the form of the panel would save in that language', async () => {
    const f = await translated();
    const sheet = [
      await f.item('main', 'Guia da horta', { productId: f.main._id }),
      await f.item('bonus', 'Calendário', { productId: f.calendar._id, description: '' }),
      { ...await f.item('upsell', 'Audiolivro', { productId: f.audio._id }), cover: '' },
    ];
    const before = await f.products();
    const response = await f.sendPt(sheet);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true, created: [], skipped: [], missing: [named(f.recipes)],
      updated: [
        { role: 'main', name: 'Guia da horta', productId: f.main._id, file: { bytes: 4096 }, cover: { bytes: 2048 } },
        { role: 'bonus', name: 'Calendário', productId: f.calendar._id, file: { bytes: 4096 }, cover: { bytes: 2048 } },
        { role: 'upsell', name: 'Audiolivro', productId: f.audio._id, file: { bytes: 4096 } },
      ],
    });
    const after = await f.products();
    // No product is created, and the one left out of the sheet is as it was.
    expect(after.map(product => product._id)).toEqual(before.map(product => product._id));
    expect(after[1]).toEqual(before[1]);
    const [main, , calendar, audio] = after;
    expect(main).toMatchObject({
      name: 'Guía', coverUrl: before[0].coverUrl, covers: { pt: await f.url(sheet[0].cover) },
      // Written for that language: never translated again.
      texts: { pt: { name: 'Guia da horta', description: 'Descripción de Guia da horta' } },
      files: [before[0].files[0], { language: 'pt', deliverables: [{ kind: 'file', title: 'Guia da horta', url: await f.url(sheet[0].file) }] }],
    });
    // Without a description of its own, that one is still the translator's to write.
    expect(calendar.texts.pt).toEqual({ name: 'Calendário' });
    // Without a cover of its own, the language shows the original.
    expect(audio.covers).toBeUndefined();
    expect(audio.files.map(entry => entry.language)).toEqual(['es', 'pt']);

    // The same change made by hand in the form of the product, in another offer.
    const twin = await fixture();
    await twin.send([{ ...sheet[0], name: 'Guía', description: before[0].description, productId: '', cover: await storedFile(twin.t, 'image/webp'), file: await storedFile(twin.t, PDF) }]);
    await twin.admin.mutation(api.stores.create, { offerId: twin.offerId, language: 'pt' });
    const [{ _id, _creationTime, offerId, position, texts, ...saved }] = await twin.products();
    const cover = await twin.url(await storedFile(twin.t, 'image/webp')), file = await twin.url(await storedFile(twin.t, PDF));
    await twin.admin.mutation(api.products.update, { id: _id, ...saved, covers: { pt: cover },
      files: [...saved.files, { language: 'pt', deliverables: [{ kind: 'file', title: 'Guia da horta', url: file }] }],
      textChanges: { pt: { name: 'Guia da horta', description: 'Descripción de Guia da horta' } } });
    const [byHand] = await twin.products();
    const shape = product => ({ ...bare(product), coverUrl: '', covers: Object.keys(product.covers ?? {}), files: product.files.map(entry => ({ language: entry.language, titles: entry.deliverables.map(link => [link.kind, link.title]) })) });
    expect(shape(main)).toEqual(shape(byHand));
  });

  it('leaves a product that already has its file in that language as it is', async () => {
    const f = await translated();
    await f.sendPt([await f.item('main', 'Guia da horta', { productId: f.main._id })]);
    const [loaded] = await f.products();
    const again = await f.sendPt([await f.item('main', 'Outra guia', { productId: f.main._id }), await f.item('bonus', 'Receitas', { productId: f.recipes._id })]);
    expect(await again.json()).toMatchObject({ updated: [{ name: 'Receitas', productId: f.recipes._id }], skipped: [named(f.main)], missing: [named(f.calendar), named(f.audio)] });
    expect((await f.products())[0]).toEqual(loaded);
  });

  it('changes nothing when a product of the sheet does not belong', async () => {
    const f = await translated();
    const other = await fixture();
    await other.send([await other.item('main', 'Ajena')]);
    const [foreign] = await other.products();
    const before = await f.products();
    const refused = await f.sendPt([
      await f.item('main', 'Guia da horta', { productId: f.main._id }),
      await f.item('bonus', 'Receitas'),
      await f.item('bonus', 'Alheio', { productId: foreign._id }),
      await f.item('upsell', 'Calendário', { productId: f.calendar._id }),
      await f.item('main', 'Guia repetida', { productId: f.main._id }),
    ]);
    expect(refused.status).toBe(422);
    expect((await refused.json()).errors).toEqual([
      '«Receitas»: "productId" no es un producto de esta oferta. Usá el id de la lista del prompt.',
      '«Alheio»: "productId" no es un producto de esta oferta. Usá el id de la lista del prompt.',
      '«Calendário»: su "role" es upsell y «Calendario» es bonus. Revisá a qué producto corresponde.',
      '«Guia repetida»: «Guía» está dos veces en la ficha.',
    ]);
    expect(await f.products()).toEqual(before);
    // An app delivers a link, the same in every language.
    const app = await f.admin.mutation(api.products.create, { offerId: f.offerId, type: 'app', role: 'upsell', name: 'Planificador', description: '', coverUrl: '', appUrl: 'https://app.example.com' });
    expect((await (await f.sendPt([await f.item('upsell', 'Planejador', { productId: app })])).json()).errors).toEqual(['«Planejador»: «Planificador» es una app y no lleva archivo.']);
  });
});

describe('the folder an offer is imported from', () => {
  it('is named after each language and remembered by the offer', async () => {
    expect(['es', 'en', 'pt', 'nb'].map(languageFolder)).toEqual(['espanol', 'ingles', 'portugues', 'noruego-bokmal']);
    expect(importPath(' huerta-en-casa ', 'en')).toBe('OFERTAS_CREADAS/huerta-en-casa/ingles/');
    expect(importFolderError('huerta en casa')).toBe('');
    for (const wrong of ['', '  ', 'a/b', 'a\\b', '..', 'x'.repeat(121), 'a\nb']) expect(importFolderError(wrong)).not.toBe('');
    const f = await fixture();
    await f.admin.mutation(api.offers.update, { id: f.offerId, importFolder: '  huerta-en-casa ' });
    expect((await f.admin.query(api.offers.get, { id: f.offerId })).importFolder).toBe('huerta-en-casa');
    await expect(f.admin.mutation(api.offers.update, { id: f.offerId, importFolder: '../otra' })).rejects.toThrow(/sin barras/);
  });
});

describe('the prompt that imports the products', () => {
  const upload = { url: 'https://tienda.example/api/landings/assets', token: 'tok_123' };
  const products = [{ id: 'p1', role: 'main', name: 'Guía', hasFile: true }, { id: 'p2', role: 'bonus', name: 'Recetas', hasFile: false }];

  it('carries the addresses, the token, the store, the folder and the recipe of the panel for images', () => {
    const prompt = productImportPrompt({ upload, storeId: 'store123', offerName: 'Huerta', folder: 'huerta-en-casa', language: 'es', original: 'es', products });
    expect(prompt).toContain('curl -sS -X POST "https://tienda.example/api/products/upload-url" -H "Authorization: Bearer tok_123"');
    expect(prompt).toContain('curl -sS -X POST "https://tienda.example/api/products/import/store123" -H "Authorization: Bearer tok_123"');
    expect(prompt).toContain('Cargá en mi tienda de Ateneo los productos de la oferta «Huerta», en español');
    expect(prompt).toContain('Los archivos están en OFERTAS_CREADAS/huerta-en-casa/espanol/');
    expect(prompt).toContain(`calidad ${IMAGE_QUALITY * 100}`);
    expect(prompt).toContain(`achicala hasta ${IMAGE_MAX_SIDE} px`);
    expect(prompt).toContain(`hasta ${MEDIA.image.maxMB} MB; cada PDF hasta ${MEDIA.file.maxMB} MB`);
    for (const folder of ['producto/', 'bonos/', 'upsells/', 'post-purchase/']) expect(prompt).toContain(`- ${folder} →`);
    expect(prompt).toContain('PRODUCTOS QUE LA OFERTA YA TIENE');
    expect(prompt).toContain('- bonos: Recetas');
    expect(prompt).toContain('PREGUNTAME ANTES DE SUBIR');
    expect(prompt).not.toContain('productId');
    expect(prompt).not.toMatch(/sha/i);
    expect(productImportPrompt({ upload, storeId: 'store123' })).not.toContain('YA TIENE');
    expect(() => productImportPrompt({ upload: { url: upload.url }, storeId: 'store123' })).toThrow();
  });

  it('tells which product each file of a new language belongs to', () => {
    const prompt = productImportPrompt({ upload, storeId: 'store456', offerName: 'Huerta', folder: 'huerta-en-casa', language: 'en', original: 'es', products });
    expect(prompt).toContain('Sumá a mi tienda de Ateneo la versión en inglés de los productos de la oferta «Huerta»');
    expect(prompt).toContain('Los archivos están en OFERTAS_CREADAS/huerta-en-casa/ingles/');
    expect(prompt).toContain('la carpeta en español (OFERTAS_CREADAS/huerta-en-casa/espanol/)');
    expect(prompt).toContain('- bonos: Recetas → "productId": "p2"');
    expect(prompt).toContain('Estos ya tienen su archivo en inglés: no los mandes.\n- producto principal: Guía');
    expect(prompt).not.toContain('"productId": "p1"');
    expect(prompt).toContain('/api/products/import/store456');
    expect(prompt).toContain('"productId": "<id de la lista>"');
    expect(prompt).toContain('PREGUNTAME ANTES DE SUBIR');
    expect(prompt).not.toContain('PRODUCTOS QUE LA OFERTA YA TIENE');
  });
});

// The whole way an agent goes, reading only what the prompt says: the addresses, the token, the
// shape of the sheet and the ids of the products come out of its text, never from the test.
describe('an agent that follows the prompt', () => {
  const site = 'https://tienda.example';
  const upload = { url: `${site}/api/landings/assets`, token };
  // The path and the header of the curl command that calls an address of the store.
  const command = (prompt, path) => {
    const [, url, bearer] = prompt.match(new RegExp(`curl -sS -X POST "(${site}${path}[^"]*)" -H "Authorization: (Bearer [^"]+)"`));
    return { path: new URL(url).pathname, authorization: bearer };
  };
  // The sheet of the prompt's example, with the keys it names.
  const example = prompt => JSON.parse(prompt.split('\n').find(line => line.startsWith('{ "products":'))).products[0];
  // What the panel hands the prompt for a market, as ProductImportForm does.
  const listed = (products, language) => products.map(product => ({ id: product._id, role: product.role, name: product.name,
    hasFile: Boolean(product.files?.some(entry => entry.language === language && entry.deliverables.length)) }));

  it('loads an offer and then adds a language to it, sheet by sheet', async () => {
    const f = await fixture();
    const send = async (prompt, products) => {
      const { path, authorization } = command(prompt, '/api/products/import/');
      const response = await f.post(path, { products }, authorization);
      return { status: response.status, ...await response.json() };
    };
    // One file of the offer's folder: the address is asked for as the prompt says, then the file
    // goes to storage (convex-test has no storage host to post it to).
    const uploaded = async (prompt, type, size) => {
      const { path, authorization } = command(prompt, '/api/products/upload-url');
      expect(await (await f.post(path, undefined, authorization)).json()).toEqual({ uploadUrl: expect.any(String) });
      return storedFile(f.t, type, size);
    };

    // 1. The first load, from espanol/.
    const market = importMarkets({ sourceLanguage: 'es' }, [{ _id: f.storeId, language: 'es' }], [])[0];
    expect(market).toMatchObject({ original: true, disabled: false, status: 'sin productos' });
    const first = productImportPrompt({ upload, storeId: market.storeId, offerName: 'Oferta', folder: 'habla-con-confianza', language: 'es', original: 'es', products: [] });
    expect(Object.keys(example(first))).toEqual(['role', 'name', 'description', 'cover', 'file']);
    const folder = [['main', 'Habla con confianza'], ['bonus', 'Mejora tu confianza'], ['bonus', 'Guiones para hablar'], ['upsell', 'Audio de práctica'], ['post_purchase', 'Curso avanzado']];
    const sheet = [];
    for (const [role, name] of folder) sheet.push({ ...example(first), role, name, description: `Qué trae ${name}.`, cover: await uploaded(first, 'image/webp', 90_000), file: await uploaded(first, PDF, 30 * 1024 * 1024) });
    const loaded = await send(first, sheet);
    expect(loaded).toMatchObject({ status: 200, ok: true, updated: [], skipped: [], missing: [] });
    // What the prompt tells the agent to check: the bytes of each file it sent.
    expect(loaded.created.map(product => [product.name, product.file.bytes, product.cover.bytes])).toEqual(folder.map(([, name]) => [name, 30 * 1024 * 1024, 90_000]));
    // Run again, the prompt lists what the offer has and the same sheet changes nothing.
    const products = await f.products();
    const again = productImportPrompt({ upload, storeId: market.storeId, offerName: 'Oferta', folder: 'habla-con-confianza', language: 'es', original: 'es', products: listed(products, 'es') });
    for (const [, name] of folder) expect(again).toContain(`: ${name}`);
    expect(await send(again, sheet)).toMatchObject({ status: 200, created: [], skipped: folder.map(([role, name]) => ({ role, name })) });
    expect(await f.products()).toEqual(products);

    // 2. The market in English is opened and its language loaded, from ingles/.
    const english = await f.admin.mutation(api.stores.create, { offerId: f.offerId, language: 'en' });
    const stores = [{ _id: english, language: 'en' }, { _id: f.storeId, language: 'es' }];
    const [, target] = importMarkets({ sourceLanguage: 'es' }, stores, products);
    expect(target).toMatchObject({ storeId: english, original: false, disabled: false, status: 'faltan 5 de 5' });
    const second = productImportPrompt({ upload, storeId: target.storeId, offerName: 'Oferta', folder: 'habla-con-confianza', language: 'en', original: 'es', products: listed(products, 'en') });
    expect(second).toContain('OFERTAS_CREADAS/habla-con-confianza/ingles/');
    expect(Object.keys(example(second))).toEqual(['role', 'productId', 'name', 'description', 'cover', 'file']);
    // The id of each product, read from the list of the prompt by its name in Spanish.
    const idOf = name => second.match(new RegExp(`: ${name} → "productId": "([^"]+)"`))[1];
    const translation = { 'Habla con confianza': 'Speak with confidence', 'Mejora tu confianza': 'Improve my confidence', 'Guiones para hablar': 'Speaking scripts', 'Audio de práctica': 'Practice audio', 'Curso avanzado': 'Advanced course' };
    const englishSheet = [];
    // The agent loads four now: the last bonus is not in ingles/ yet.
    for (const [role, name] of folder.filter(([, name]) => name !== 'Guiones para hablar')) {
      englishSheet.push({ ...example(second), role, productId: idOf(name), name: translation[name], description: `What ${translation[name]} brings.`, cover: await uploaded(second, 'image/webp', 80_000), file: await uploaded(second, PDF, 4096) });
    }
    const added = await send(second, englishSheet);
    expect(added).toMatchObject({ status: 200, created: [], skipped: [], missing: [{ role: 'bonus', name: 'Guiones para hablar' }] });
    expect(added.updated.map(product => product.name)).toEqual(englishSheet.map(product => product.name));
    const after = await f.products();
    expect(after).toHaveLength(5);
    expect(after.map(product => [product.name, product.texts?.en?.name, product.files.map(entry => entry.language).join()])).toEqual([
      ['Habla con confianza', 'Speak with confidence', 'es,en'], ['Mejora tu confianza', 'Improve my confidence', 'es,en'], ['Guiones para hablar', undefined, 'es'],
      ['Audio de práctica', 'Practice audio', 'es,en'], ['Curso avanzado', 'Advanced course', 'es,en'],
    ]);
    // A buyer of each market gets the file and the cover of its language.
    for (const [language, url] of [['es', await f.url(sheet[0].file)], ['en', await f.url(englishSheet[0].file)]]) {
      expect(after[0].files.find(entry => entry.language === language).deliverables).toEqual([{ kind: 'file', title: language === 'es' ? 'Habla con confianza' : 'Speak with confidence', url }]);
    }
    expect(after[0].covers).toEqual({ en: await f.url(englishSheet[0].cover) });

    // 3. The panel now offers only what is left, and the prompt asks for that one alone.
    expect(importMarkets({ sourceLanguage: 'es' }, stores, after)[1]).toMatchObject({ status: 'falta 1 de 5', disabled: false });
    const third = productImportPrompt({ upload, storeId: english, offerName: 'Oferta', folder: 'habla-con-confianza', language: 'en', original: 'es', products: listed(after, 'en') });
    expect(third.match(/→ "productId"/g)).toHaveLength(1);
    expect(third).toContain('Estos ya tienen su archivo en inglés: no los mandes.');
    const last = await send(third, [{ ...example(third), role: 'bonus', productId: third.match(/: Guiones para hablar → "productId": "([^"]+)"/)[1], name: 'Speaking scripts', description: '', cover: '', file: await uploaded(third, PDF, 4096) }]);
    expect(last).toMatchObject({ status: 200, updated: [{ name: 'Speaking scripts' }], missing: [] });
    expect(importMarkets({ sourceLanguage: 'es' }, stores, await f.products())[1]).toMatchObject({ status: 'completo', disabled: true });

    // 4. The seller corrects a file in the form of the product: the wrong one leaves storage.
    const [{ _id, _creationTime, offerId, position, texts, previousTexts, ...saved }] = await f.products();
    const fixed = await f.url(await storedFile(f.t, PDF));
    await f.admin.mutation(api.products.update, { id: _id, ...saved, files: saved.files.map(entry => (entry.language === 'en' ? { ...entry, deliverables: [{ kind: 'file', title: 'Speak with confidence', url: fixed }] } : entry)) });
    expect(await fileExists(f.t, englishSheet[0].file)).toBe(false);
    expect(await fileExists(f.t, sheet[0].file)).toBe(true);
  });
});

describe('importing from the products screen', () => {
  const offer = { name: 'Huerta', sourceLanguage: 'es' };
  const file = language => ({ language, deliverables: [{ title: 'PDF', url: 'https://files.example.com/a.pdf' }] });
  const stores = [{ _id: 'pt', language: 'pt' }, { _id: 'es', language: 'es' }, { _id: 'en', language: 'en' }];

  it('offers each market with what it still lacks, the original one first', () => {
    const products = [
      { type: 'e-book', files: [file('es'), file('pt')] }, { type: 'e-book', files: [file('es'), file('pt')] },
      { type: 'e-book', files: [file('es'), { language: 'en', deliverables: [] }] }, { type: 'app' },
    ];
    expect(importMarkets(offer, stores, products).map(({ storeId, original, pending, disabled, status }) => [storeId, original, pending, disabled, status])).toEqual([
      ['es', true, 0, false, '4 cargados'], ['pt', false, 1, false, 'falta 1 de 3'], ['en', false, 3, false, 'faltan 3 de 3'],
    ]);
    // A language with every file is not offered again, and none is before the first load.
    const full = products.slice(0, 2);
    expect(importMarkets(offer, stores, full).find(market => market.storeId === 'pt')).toMatchObject({ disabled: true, status: 'completo' });
    expect(importMarkets(offer, stores, []).map(market => [market.storeId, market.disabled, market.status])).toEqual([
      ['es', false, 'sin productos'], ['pt', true, 'primero cargá el original'], ['en', true, 'primero cargá el original'],
    ]);
  });

  it('needs the original market open', () => {
    const open = renderToStaticMarkup(createElement(ProductImport, { offer, stores, products: [] }));
    expect(open).toContain('Importar con un prompt');
    const closed = renderToStaticMarkup(createElement(ProductImport, { offer, stores: [stores[0]], products: [] }));
    expect(closed).not.toContain('Importar con un prompt');
    expect(closed).toContain('abrí primero el mercado en español');
  });
});
