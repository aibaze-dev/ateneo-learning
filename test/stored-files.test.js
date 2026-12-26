import { describe, expect, it } from 'vitest';
import { api } from './api';
import { fileExists, mockStripe, rows, storedFile } from './helpers';
import { campaign, campaignEnv, start } from './campaign-fixture';

campaignEnv();

// An upload of the panel: the file in storage and the address the form saves.
async function upload(f, contentType = 'image/webp', kind = 'image') {
  const id = await storedFile(f.t, contentType);
  const { url } = await f.admin.mutation(api.media.finalize, { storageId: id, kind });
  return { id, url };
}
const pdf = f => upload(f, 'application/pdf', 'file');
const product = (f, id) => f.t.run(ctx => ctx.db.get(id));
// The product form sends every field back; `change` is what the seller edits in it.
async function edit(f, id, change) {
  const { _id, _creationTime, offerId, position, shortDescription, previousTexts, pendingBonusStores, ...saved } = await product(f, id);
  await f.admin.mutation(api.products.update, { id, ...saved, ...change });
}
const files = url => [{ language: 'en', deliverables: [{ kind: 'file', title: 'PDF', url }] }];

describe('the files a product stops using', () => {
  it('are deleted from storage when the seller takes them out or replaces them', async () => {
    const f = await campaign();
    const cover = await upload(f), file = await pdf(f), next = await pdf(f);
    await edit(f, f.ids.bonus, { coverUrl: cover.url, files: files(file.url) });
    expect(await rows(f.t, 'storedFiles')).toHaveLength(3);
    // Nothing goes while the product still points to it.
    await edit(f, f.ids.bonus, { name: 'Plantillas nuevas' });
    expect(await fileExists(f.t, cover.id)).toBe(true);
    await edit(f, f.ids.bonus, { coverUrl: '', files: files(next.url) });
    expect(await fileExists(f.t, cover.id)).toBe(false);
    expect(await fileExists(f.t, file.id)).toBe(false);
    expect(await fileExists(f.t, next.id)).toBe(true);
    expect((await rows(f.t, 'storedFiles')).map(row => row.url)).toEqual([next.url]);
  });

  it('go with the product when it is removed', async () => {
    const f = await campaign();
    const cover = await upload(f), file = await pdf(f);
    await edit(f, f.ids.upsellB, { coverUrl: cover.url, files: files(file.url) });
    await f.admin.mutation(api.products.remove, { id: f.ids.upsellB });
    expect(await fileExists(f.t, cover.id)).toBe(false);
    expect(await fileExists(f.t, file.id)).toBe(false);
  });

  it('stay while another product or a landing of the offer uses them', async () => {
    const f = await campaign();
    const shared = await upload(f), shown = await upload(f);
    await edit(f, f.ids.bonus, { coverUrl: shared.url });
    await edit(f, f.ids.upsellA, { coverUrl: shared.url });
    await edit(f, f.ids.bonus, { coverUrl: shown.url });
    expect(await fileExists(f.t, shared.id)).toBe(true);
    // The custom landing's prompt hands out the covers: its HTML may show one.
    await f.admin.mutation(api.custom_landings.save, { storeId: f.storeId, html: `<div><img src="${shown.url}"><a href="/checkout">Comprar por {{price}}</a></div>` });
    await edit(f, f.ids.bonus, { coverUrl: '' });
    expect(await fileExists(f.t, shown.id)).toBe(true);
    // The last product using it lets it go.
    await edit(f, f.ids.upsellA, { coverUrl: '' });
    expect(await fileExists(f.t, shared.id)).toBe(false);
  });

  it('stay once the offer has orders, whose emails link to them', async () => {
    const f = await campaign();
    const cover = await upload(f), file = await pdf(f);
    await edit(f, f.ids.bonus, { coverUrl: cover.url, files: files(file.url) });
    mockStripe();
    await start(f.t);
    await edit(f, f.ids.bonus, { coverUrl: '', files: files('https://files.example.com/bonus-v2.pdf') });
    expect(await fileExists(f.t, cover.id)).toBe(true);
    expect(await fileExists(f.t, file.id)).toBe(true);
  });

  it('stay when the product only linked to them', async () => {
    const f = await campaign();
    // A file some other screen uploaded, typed into a product as a link.
    const other = await upload(f, 'video/mp4', 'video');
    const linked = [{ language: 'en', deliverables: [{ kind: 'file', title: 'PDF', url: 'https://files.example.com/bonus.pdf' }, { kind: 'link', title: 'Video', url: other.url }] }];
    await edit(f, f.ids.bonus, { files: linked });
    await edit(f, f.ids.bonus, { files: files('https://files.example.com/bonus.pdf') });
    expect(await fileExists(f.t, other.id)).toBe(true);
  });

  it('stay when they were uploaded before uploads were noted', async () => {
    const f = await campaign();
    const id = await storedFile(f.t, 'image/webp');
    const url = await f.t.run(ctx => ctx.storage.getUrl(id));
    await edit(f, f.ids.bonus, { coverUrl: url });
    await edit(f, f.ids.bonus, { coverUrl: '' });
    expect(await fileExists(f.t, id)).toBe(true);
  });
});
