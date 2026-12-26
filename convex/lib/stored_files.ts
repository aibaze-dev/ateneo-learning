import type { GenericId } from 'convex/values';
import type { Doc, Id, MutationCtx } from './functions';
import { offerRows } from './landing_records';

// Products save the address of a stored file, and storage deletes by id. The uploads of the panel
// (media.finalize) and of the product import (products.importMarket) are noted here, so a file a
// product stops using can be deleted instead of staying in storage forever. This is the only
// place that deletes a stored file a product had.

type ProductFiles = Pick<Doc<'products'>, 'coverUrl' | 'covers' | 'files' | 'previousTexts'>;
// An offer with more quizzes and landings than this keeps its files: reading them all to look
// for one address is not worth a product that cannot be saved.
const MOST_LANDINGS = 16;

const noted = (ctx: MutationCtx, url: string) => ctx.db.query('storedFiles').withIndex('by_url', q => q.eq('url', url)).first();

export async function rememberFile(ctx: MutationCtx, storageId: GenericId<'_storage'>, url: string) {
  if (!(await noted(ctx, url))) await ctx.db.insert('storedFiles', { url, storageId });
}

// Every address a product points to: its covers (the ones a pending translation still shows
// included) and what it delivers in each language. `uploadsOnly` leaves out the links the seller
// typed: a link was never a file uploaded for this product, even when it points to storage.
export function productUrls(product: ProductFiles, uploadsOnly = false) {
  return new Set([
    product.coverUrl,
    ...Object.values(product.covers ?? {}),
    ...Object.values(product.previousTexts ?? {}).map(copy => copy.coverUrl),
    ...(product.files ?? []).flatMap(entry => entry.deliverables.filter(link => !uploadsOnly || link.kind !== 'link').map(link => link.url)),
  ].filter((url): url is string => Boolean(url)));
}

// Deletes the files a product of this offer just stopped using. Call it after the change is
// saved, with the uploads the product had (productUrls(product, true)). A file stays, as it always
// did, when someone may still need it: the offer has orders, whose emails link to the covers and
// the files; another product of the offer uses it; or the checkout, a quiz or a custom landing
// of the offer shows it (the custom landing's prompt hands out the covers).
export async function releaseFiles(ctx: MutationCtx, offerId: Id<'offers'>, urls: Iterable<string>) {
  const files = (await Promise.all([...new Set(urls)].map(url => noted(ctx, url)))).filter(row => row !== null);
  if (!files.length) return;
  if (await ctx.db.query('orders').withIndex('by_offer_status_email', q => q.eq('offerId', offerId)).first()) return;
  const landings = await offerRows(ctx, offerId);
  if (landings.length > MOST_LANDINGS) return;
  const products = await ctx.db.query('products').withIndex('by_offer', q => q.eq('offerId', offerId)).collect();
  const used = new Set(products.flatMap(product => [...productUrls(product)]));
  // What each market has saved and published; older publications are shown to nobody.
  const pages = await Promise.all(landings.flatMap(row => [row.customDraftId, row.customPublicationId, row.publicationId])
    .filter(id => id !== undefined).map(id => ctx.db.get(id)));
  const shown = JSON.stringify([await ctx.db.get(offerId), landings, pages]);
  for (const file of files) {
    // As JSON writes it, which is how it would appear in `shown`.
    if (used.has(file.url) || shown.includes(JSON.stringify(file.url).slice(1, -1))) continue;
    await ctx.storage.delete(file.storageId);
    await ctx.db.delete(file._id);
  }
}
