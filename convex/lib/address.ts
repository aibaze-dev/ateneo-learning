import type { Id, MutationCtx, QueryCtx } from './functions';
import { cleanSubdomain, fail } from './validation';

// The public address of a store: its subdomain. It is the store's own and is written from two
// places only, both through setAddress: when the store is opened (lib/markets.ts openStore) and
// from its settings (stores.setSubdomain).
export async function publicStore(ctx: QueryCtx, subdomain: string) {
  return await ctx.db.query('stores').withIndex('by_subdomain', q => q.eq('subdomain', subdomain.toLowerCase())).first();
}
export async function setAddress(ctx: MutationCtx, storeId: Id<'stores'>, address: string) {
  const subdomain = cleanSubdomain(address);
  const taken = await publicStore(ctx, subdomain);
  if (taken && taken._id !== storeId) fail('Subdominio: ya lo usa otro mercado.');
  await ctx.db.patch(storeId, { subdomain });
  return subdomain;
}
