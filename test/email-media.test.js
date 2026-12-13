import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from './helpers';
import { emailFileUrl, emailImageUrl, storageUrl } from '../convex/lib/email_media';
import { deliveryEmail, recoveryEmail } from '../convex/lib/email_templates.ts';

const CLOUD = 'https://capable-test-1.convex.cloud';
const SITE = 'https://tienda.example.com';
const KEY = '2225ac1c-145e-45d2-92d2-f2b8ec025c3e';
const STORED = `${CLOUD}/api/storage/${KEY}`;
const env = { CONVEX_CLOUD_URL: CLOUD, SITE_URL: `${SITE}/` };

beforeEach(() => {
  vi.stubEnv('CONVEX_CLOUD_URL', CLOUD);
  vi.stubEnv('SITE_URL', SITE);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('email image addresses', () => {
  it('moves a stored file to the site domain', () => {
    expect(emailImageUrl(STORED, env)).toBe(`${SITE}/api/media/${KEY}`);
  });
  it('moves a stored download to the site domain', () => {
    expect(emailFileUrl(STORED, env)).toBe(`${SITE}/api/files/${KEY}`);
    expect(emailFileUrl('https://files.example.com/book.pdf', env)).toBe('https://files.example.com/book.pdf');
  });
  it('leaves any other image as it is', () => {
    for (const url of ['https://files.example.com/cover.jpg', `https://other-app-2.convex.cloud/api/storage/${KEY}`, `${CLOUD}/api/storage/not-a-key`, `${CLOUD}/api/storage/${KEY}/extra`]) {
      expect(emailImageUrl(url, env)).toBe(url);
    }
  });
  it('keeps the stored address without a site or deployment address', () => {
    expect(emailImageUrl(STORED, { CONVEX_CLOUD_URL: CLOUD })).toBe(STORED);
    expect(emailImageUrl(STORED, { SITE_URL: SITE })).toBe(STORED);
  });
  it('only builds storage addresses for storage keys', () => {
    expect(storageUrl(KEY, env)).toBe(STORED);
    expect(storageUrl('../functions', env)).toBe('');
    expect(storageUrl(`${KEY}/x`, env)).toBe('');
    expect(storageUrl(KEY, {})).toBe('');
  });
});

describe('emails use the site domain for stored covers', () => {
  it('delivery email', () => {
    const { html } = deliveryEmail({
      status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Ateneo', buyer: { email: 'a@example.com', name: '' },
      currency: 'USD', total: 2000, charged: null, reviewReason: 'amount', paymentIntentId: '',
      items: [{ name: 'Ebook', role: 'main', price: 2000 }],
      deliveries: [{ productName: 'Ebook', title: 'PDF', url: 'https://files.example.com/book.pdf', kind: 'file', role: 'main', coverUrl: STORED }],
    });
    expect(html).toContain(`src="${SITE}/api/media/${KEY}"`);
    expect(html).not.toContain('convex.cloud');
  });
  it('delivery email download links, in the HTML and in the plain text', () => {
    const { html, text } = deliveryEmail({
      status: 'paid', email: { status: 'pending', attempts: 0 }, storeName: 'Ateneo', buyer: { email: 'a@example.com', name: '' },
      currency: 'USD', total: 2000, charged: null, reviewReason: 'amount', paymentIntentId: '',
      items: [{ name: 'Ebook', role: 'main', price: 2000 }, { name: 'Bonus', role: 'bonus', price: 0 }],
      deliveries: [
        { productName: 'Ebook', title: 'PDF', url: STORED, kind: 'file', role: 'main' },
        // An old order: no `kind`, a file only because of its storage address.
        { productName: 'Bonus', title: 'Guide', url: STORED.replace('2225', '9999'), role: 'bonus' },
      ],
    });
    expect(html).toContain(`href="${SITE}/api/files/${KEY}"`);
    expect(html).toContain(`href="${SITE}/api/files/${KEY.replace('2225', '9999')}"`);
    expect(html).not.toContain('convex.cloud');
    expect(text).toContain(`- Ebook · PDF: ${SITE}/api/files/${KEY}`);
    expect(text).not.toContain('convex.cloud');
    // The old link is still a download, not a site.
    expect(html).not.toContain('Visit site');
    expect(text).not.toContain('[Web portal]');
  });
  it('recovery email', () => {
    const { html } = recoveryEmail({
      to: 'a@example.com', name: 'Ana', storeName: 'Ateneo', language: 'en', checkoutUrl: `${SITE}/l/ateneo/checkout`,
      items: [{ name: 'Ebook', role: 'main', coverUrl: STORED }, { name: 'Bonus', role: 'bonus', coverUrl: STORED }],
    });
    expect(html.split(`src="${SITE}/api/media/${KEY}"`).length - 1).toBe(3);
    expect(html).not.toContain('convex.cloud');
  });
});

describe('GET /api/media/<key>', () => {
  const stored = (type, body = 'image-bytes') => {
    const requested = [];
    vi.stubGlobal('fetch', async url => {
      requested.push(String(url));
      return new Response(body, { status: 200, headers: { 'Content-Type': type } });
    });
    return requested;
  };

  it('returns the stored image with a long cache', async () => {
    const requested = stored('image/png');
    const response = await backend().fetch(`/api/media/${KEY}`);
    expect(response.status).toBe(200);
    expect(requested).toEqual([STORED]);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await response.text()).toBe('image-bytes');
  });
  it('does not serve files that are not images', async () => {
    for (const type of ['text/html', 'image/svg+xml', 'application/pdf']) {
      stored(type);
      expect((await backend().fetch(`/api/media/${KEY}`)).status).toBe(404);
    }
  });
  it('answers 404 for a missing file or an address that is not a storage key', async () => {
    const requested = stored('image/png');
    expect((await backend().fetch('/api/media/..%2Ffunctions')).status).toBe(404);
    expect((await backend().fetch(`/api/media/${KEY}/more`)).status).toBe(404);
    expect(requested).toEqual([]);
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    expect((await backend().fetch(`/api/media/${KEY}`)).status).toBe(404);
  });
});

describe('GET /api/files/<key>', () => {
  it('redirects to the stored file without fetching it', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const response = await backend().fetch(`/api/files/${KEY}`);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(STORED);
    expect(fetched).not.toHaveBeenCalled();
  });
  it('answers 404 for anything that is not a storage key', async () => {
    for (const path of ['/api/files/', '/api/files/https:%2F%2Fevil.example.com', `/api/files/${KEY}/more`, '/api/files/..%2Ffunctions']) {
      const response = await backend().fetch(path);
      expect(response.status).toBe(404);
      expect(response.headers.get('location')).toBeNull();
    }
  });
});
