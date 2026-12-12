import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, product } from './helpers';
import { sentSubdomain, typedSubdomain } from '../shared/subdomain.js';

const ADMIN = 'owner@example.com';
beforeEach(() => { vi.stubEnv('ADMIN_EMAILS', ADMIN); });
afterEach(() => { vi.unstubAllEnvs(); });

async function fixture() {
  const t = backend(), admin = await signedIn(t, ADMIN);
  // Each store is the first one of its own offer.
  const create = async (subdomain, name = 'Tienda') => {
    const offerId = await admin.mutation(api.offers.create, { name, sourceLanguage: 'en' });
    const main = await admin.mutation(api.products.create, { offerId, ...product('Guía', 'guide') });
    return admin.mutation(api.stores.create, {
      offerId, language: 'en', status: 'draft', currency: 'usd', prices: [{ productId: main, price: 2700 }], ...(subdomain === undefined ? {} : { subdomain }),
    });
  };
  const stores = () => t.run(ctx => ctx.db.query('stores').collect());
  return { t, admin, create, stores };
}

describe('the subdomain of a new store', () => {
  it('saves a valid address trimmed and in lowercase', async () => {
    const f = await fixture();
    const id = await f.create('  Mi-Tienda-2  ');
    expect((await f.admin.query(api.stores.get, { id })).subdomain).toBe('mi-tienda-2');
    const longest = 'a'.repeat(63);
    expect((await f.admin.query(api.stores.get, { id: await f.create(longest) })).subdomain).toBe(longest);
    expect((await f.admin.query(api.stores.get, { id: await f.create('7') })).subdomain).toBe('7');
    expect((await f.admin.query(api.stores.get, { id: await f.create('a--b') })).subdomain).toBe('a--b');
  });

  it.each([
    ['mi tienda'], ['mi_tienda'], ['mi.tienda'], ['-tienda'], ['tienda-'], ['tiénda'], ['tienda/otra'], ['https://tienda.com'], ['a'.repeat(64)],
    ['xn--tienda'], ['ab--cd'],
    ['www'], ['WWW'], ['api'], ['panel'], ['l'], ['admin'], ['app'],
  ])('rejects %s and creates no store', async subdomain => {
    const f = await fixture();
    await expect(f.create(subdomain)).rejects.toThrow(/Subdominio/);
    expect(await f.stores()).toHaveLength(0);
  });

  it('rejects an address another store already uses, in any case, and creates no store', async () => {
    const f = await fixture();
    await f.create('guia');
    await expect(f.create('GUIA', 'Otra')).rejects.toThrow('Subdominio: ya lo usa otra tienda.');
    expect(await f.stores()).toHaveLength(1);
  });

  it('creates the store without an address when the field is empty', async () => {
    const f = await fixture();
    for (const empty of [undefined, '', '   ']) expect((await f.admin.query(api.stores.get, { id: await f.create(empty) })).subdomain).toBeUndefined();
  });

  it('only lets admins set it', async () => {
    const f = await fixture();
    const id = await f.create('guia');
    await expect(f.t.mutation(api.stores.setSubdomain, { id, subdomain: 'otra' })).rejects.toThrow();
    await expect((await signedIn(f.t, 'buyer@example.com')).mutation(api.stores.setSubdomain, { id, subdomain: 'otra' })).rejects.toThrow();
  });
});

describe('the subdomain field while the seller types', () => {
  it('writes a hyphen for a space, spells accented letters plainly and leaves out what is not allowed', () => {
    expect(typedSubdomain('Co zjadłby dzisiaj Jezus')).toBe('co-zjadlby-dzisiaj-jezus');
    expect(typedSubdomain('Niño  Straße_İstanbul!.com/')).toBe('nino-strasseistanbulcom');
    expect(typedSubdomain(' -mi--tienda ')).toBe('mi-tienda-');
    expect(typedSubdomain('xn--tienda')).toBe('xn-tienda');
    expect(typedSubdomain('a'.repeat(80))).toHaveLength(63);
    expect(typedSubdomain('日本語')).toBe('');
  });

  it('sends it without the hyphen left at the end', () => {
    expect(sentSubdomain('mi tienda ')).toBe('mi-tienda');
    expect(sentSubdomain(' - ')).toBe('');
  });
});
