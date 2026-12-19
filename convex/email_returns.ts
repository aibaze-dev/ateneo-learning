import { v } from 'convex/values';
import { mutation, query } from './lib/functions';
import { resolveEmailReturn } from './lib/email_returns';
import { emailDestination, emailFlow } from './schema';

const link = { subdomain: v.string(), flow: emailFlow, token: v.string(), sessionId: v.optional(v.string()) };

// Link scanners and preloading must be able to read the destination without
// spending the token, creating an order or registering a commercial visit.
export const resolve = query({
  args: link,
  handler: async (ctx, args) => (await resolveEmailReturn(ctx, args))?.view ?? null,
});

export const click = mutation({
  args: { ...link, navigationId: v.string(), destination: emailDestination },
  handler: async (ctx, args) => {
    const { navigationId, flow, destination } = args;
    if (!/^[A-Za-z0-9-]{16,64}$/.test(navigationId)) return false;
    const found = await resolveEmailReturn(ctx, args);
    if (!found || found.view.destination !== destination || !found.email.emailKey) return false;
    const { email, step } = found;
    const duplicate = await ctx.db.query('emailClicks').withIndex('by_email_navigation',
      q => q.eq('emailId', email._id).eq('navigationId', navigationId)).first();
    if (!duplicate) await ctx.db.insert('emailClicks', {
      flow, storeId: email.storeId, emailId: email._id, emailKey: found.email.emailKey,
      step, ...('parentOrderId' in found && { parentOrderId: found.parentOrderId }),
      clickedAt: Date.now(), navigationId, destination,
    });
    return true;
  },
});
