import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, openStore, ADMIN } from './helpers';
import { CUSTOM_MAX_BYTES, CUSTOM_UPLOAD_PATH } from '../shared/custom-landing.js';

const token = 'test-upload-token';
const HTML = '<div class="hero"><style>.hero{color:#111}</style><h1>Guía — ñandú</h1><s>{{original_price}}</s><a href="/checkout">Comprar por {{price}}</a></div>\n';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); vi.stubEnv('UPLOAD_TOKEN', token); });
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  const { storeId, ids } = await openStore(admin, { name: 'Tienda', language: 'es', subdomain: 'guide', main: { key: 'main', name: 'Guía', price: 1700 } });
  const send = (body, { store = storeId, authorization = `Bearer ${token}` } = {}) => t.fetch(CUSTOM_UPLOAD_PATH + store, {
    method: 'POST', headers: { authorization, 'Content-Type': 'text/html; charset=utf-8' }, body,
  });
  const read = ({ store = storeId, authorization = `Bearer ${token}`, view = '' } = {}) => t.fetch(CUSTOM_UPLOAD_PATH + store + view, { headers: { authorization } });
  const editor = () => admin.query(api.custom_landings.get, { storeId });
  return { t, admin, storeId, mainProductId: ids.main, send, read, editor };
}

describe('the direct upload of a custom landing', () => {
  it('stores the file byte for byte as the draft, without publishing it', async () => {
    const f = await fixture();
    const response = await f.send(HTML);
    expect(response.status).toBe(200);
    const bytes = Buffer.byteLength(HTML);
    expect(await response.json()).toEqual({ ok: true, status: 'draft', bytes, sha256: createHash('sha256').update(HTML).digest('hex'), live: false, pending: false, hidden: ['{{original_price}}'] });
    expect(await f.editor()).toMatchObject({ html: HTML, live: false, store: { id: f.storeId } });
    // Buyers see nothing until an admin publishes in the panel.
    expect(await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).toBeNull();
    await f.admin.mutation(api.custom_landings.publish, { storeId: f.storeId });
    expect(await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).toMatchObject({ html: HTML });
  });

  it('leaves the live landing alone when a new file arrives', async () => {
    const f = await fixture();
    await f.send(HTML);
    await f.admin.mutation(api.custom_landings.publish, { storeId: f.storeId });
    const liveBrief = (await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).landingBriefId;
    expect(liveBrief).toBeTruthy();
    const next = HTML.replace('Guía', 'Guía nueva');
    expect(await (await f.send(next)).json()).toMatchObject({ ok: true, live: true, pending: true });
    expect(await f.editor()).toMatchObject({ html: next, live: true, pending: true });
    expect(await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).toMatchObject({ html: HTML });
    expect((await f.t.query(api.storefront.getHome, { subdomain: 'guide' })).landingBriefId).toBe(liveBrief);
    expect(await f.t.run(ctx => ctx.db.query('landingBriefs').collect())).toHaveLength(1);
    // The same file again is not a change.
    expect(await (await f.send(HTML)).json()).toMatchObject({ ok: true, live: true, pending: false });
  });

  it('says which parts the store hides today for lack of a regular price', async () => {
    const f = await fixture();
    const promo = '<div data-if="has_discount">🔥 -70% OFF · Oferta por tiempo limitado</div><p>Ahorrás <b>{{savings}}</b></p><a href="/checkout">Comprar por {{price}}</a>';
    expect((await (await f.send(promo)).json()).hidden).toEqual(['🔥 -70% OFF · Oferta por tiempo limitado', '{{savings}}']);
    // With a regular price above the price, everything shows.
    await f.admin.mutation(api.stores.setPrices, { id: f.storeId, prices: [{ productId: f.mainProductId, price: 1700, reference: 4700 }] });
    expect((await (await f.send(promo + ' ')).json()).hidden).toEqual([]);
    // A buy button inside a part that goes away is refused: without a discount it would vanish.
    const eaten = await f.send('<section>Antes {{original_price}}<a href="/checkout">Comprar</a></section><a href="/checkout">Comprar</a>');
    expect(eaten.status).toBe(422);
    expect((await eaten.json()).errors.join(' ')).toContain('Un botón de compra desaparece');
  });

  it('answers with what to fix instead of saving an invalid file', async () => {
    const f = await fixture();
    const invalid = await f.send('<div>{{originalPrice}}</div>');
    expect(invalid.status).toBe(422);
    const { error, errors } = await invalid.json();
    expect(error).toBe('invalid_html');
    expect(errors.join(' ')).toContain('{{originalPrice}}');
    expect(errors.join(' ')).toContain('/checkout');
    expect((await f.send('')).status).toBe(422);
    expect((await f.send('<a href="/checkout">x</a>' + ' '.repeat(CUSTOM_MAX_BYTES))).status).toBe(413);
    expect((await f.send(new Uint8Array([0x3c, 0x61, 0xff, 0xfe]))).status).toBe(422);
    expect((await f.editor()).html).toBe('');
  });

  it('needs the upload token and a real store', async () => {
    const f = await fixture();
    for (const authorization of ['', 'Bearer wrong-token', token]) expect((await f.send(HTML, { authorization })).status).toBe(401);
    vi.stubEnv('UPLOAD_TOKEN', '');
    expect((await f.send(HTML)).status).toBe(401);
    vi.stubEnv('UPLOAD_TOKEN', token);
    expect((await f.send(HTML, { store: 'not-a-store' })).status).toBe(404);
    expect((await f.send(HTML, { store: '' })).status).toBe(404);
    expect((await f.send(HTML, { store: `${f.storeId}/extra` })).status).toBe(404);
    expect((await f.editor()).html).toBe('');
  });

  it('gives the draft back as the same file, to keep working from what the store has', async () => {
    const f = await fixture();
    expect((await f.read()).status).toBe(404);
    expect(await (await f.read()).json()).toEqual({ error: 'no_draft' });
    await f.send(HTML);
    await f.admin.mutation(api.custom_landings.publish, { storeId: f.storeId });
    const next = HTML.replace('Guía', 'Guía nueva');
    await f.send(next);
    const response = await f.read();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe('attachment');
    // The draft, not what is live, byte for byte.
    expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(next))).toBe(true);
    // A change made by hand in the panel is part of it.
    const edited = next.replace('Comprar', 'Quiero comprar');
    await f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, html: edited });
    expect(await (await f.read()).text()).toBe(edited);
  });

  it('shows the draft as the store would, with its prices and without what it hides', async () => {
    const f = await fixture();
    await f.send(HTML);
    const page = await (await f.read({ view: '?view=store' })).text();
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"');
    expect(page).toContain('Comprar por $17');
    expect(page).not.toContain('{{');
    expect(page).not.toContain('&lt;s&gt;');
    await f.admin.mutation(api.stores.setPrices, { id: f.storeId, prices: [{ productId: f.mainProductId, price: 1700, reference: 4700 }] });
    expect(await (await f.read({ view: '?view=store' })).text()).toContain('&lt;s&gt;$47');
    // Any other view is the file.
    expect(await (await f.read({ view: '?view=other' })).text()).toBe(HTML);
  });

  it('reads with the same token and only a real store', async () => {
    const f = await fixture();
    await f.send(HTML);
    for (const authorization of ['', 'Bearer wrong-token', token]) expect((await f.read({ authorization })).status).toBe(401);
    for (const store of ['not-a-store', '', `${f.storeId}/extra`]) {
      const response = await f.read({ store });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'store_not_found' });
    }
  });
});
