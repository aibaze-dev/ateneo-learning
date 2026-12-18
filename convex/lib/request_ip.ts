// Native transport metadata (mutations, actions and HTTP actions); queries have none.
// Never an IP or forwarded header supplied by the client. Kept alone so tests can replace it:
// convex-test does not implement getRequestMetadata.
export async function clientRequest(ctx: any): Promise<{ userAgent: string | null; ip: string | null } | null> {
  return ctx?.meta?.getRequestMetadata ? await ctx.meta.getRequestMetadata() : null;
}

export async function clientIp(ctx: any): Promise<string | null> {
  return (await clientRequest(ctx))?.ip ?? null;
}
