import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { backend, signedIn, content, openStore } from './helpers';
import { DOWNSELL_DEFAULTS } from '../src/storefront/downsell.js';

const ADMIN = 'library@example.com';
beforeEach(() => vi.stubEnv('ADMIN_EMAILS', ADMIN));
afterEach(() => vi.unstubAllEnvs());

const storeWith = (admin, name, downsellVideo) => openStore(admin, {
  name, main: { key: 'main', name: 'Ebook', price: 2700 },
  downsell: { enabled: true, percent: 20, ...DOWNSELL_DEFAULTS, ...(downsellVideo ? { videoUrl: downsellVideo } : {}) },
});

describe('video library', () => {
  it('lists each store with the videos it already uses and lets another store reuse the same file', async () => {
    const t = backend(), admin = await signedIn(t, ADMIN), stranger = await signedIn(t, 'visitor@example.com');
    const vsl = 'https://example-123.convex.cloud/api/storage/4e364f57-c5e6-4e8f-a3cb-0d97e097b5dc';
    const kit = 'https://example-123.convex.cloud/api/storage/8b0f2a51-6c1d-4f2e-9a7b-3d5e6f708192';
    const quiz = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    const { offerId } = await storeWith(admin, 'Tienda con videos', vsl);
    // The kit video is in the checkout's draft and in what is published; the library shows it once.
    await admin.mutation(api.offer_checkout.saveDraft, { offerId, content: { ...content, postPurchaseVideo: { enabled: true, title: 'VSL', url: kit } } });
    await admin.mutation(api.offer_checkout.publish, { offerId });
    // Quiz drafts are free-form: videos nested in steps are found too; empty fields are skipped.
    await t.run(ctx => ctx.db.insert('landings', { offerId, language: 'en', kind: 'quiz', quizDraft: { steps: [{ id: 'a', videoUrl: '' }, { id: 'b', videoUrl: quiz }] } }));
    const target = await storeWith(admin, 'Tienda nueva');

    for (const client of [t, stranger]) await expect(client.query(api.media.videoLibrary, {})).rejects.toThrow();

    expect(await admin.query(api.media.videoLibrary, {})).toEqual([{
      offerId, name: 'Tienda con videos',
      videos: [{ url: vsl, label: 'VSL del downsell' }, { url: quiz, label: 'Quiz · Video' }, { url: kit, label: 'Página de compra · VSL post-compra' }],
    }]);

    // Reusing keeps the same storage URL: both stores point to one stored file.
    const saved = await admin.query(api.offers.get, { id: target.offerId });
    await admin.mutation(api.offers.update, { id: target.offerId, downsell: { ...saved.downsell, videoUrl: vsl } });
    const library = await admin.query(api.media.videoLibrary, {});
    expect(library.map(store => store.name)).toEqual(['Tienda nueva', 'Tienda con videos']);
    expect(library[0].videos).toEqual([{ url: vsl, label: 'VSL del downsell' }]);
  });
});
