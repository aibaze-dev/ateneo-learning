// Only explicit origins belonging to this project are trusted, never domain suffixes.
// No local address is trusted on its own: a deployment used from `pnpm dev` names it, as its
// SITE_URL or in BETTER_AUTH_TRUSTED_ORIGINS, and production never does.
export function authOrigins(env) {
  const values = [env.SITE_URL, env.CONVEX_SITE_URL, ...(env.BETTER_AUTH_TRUSTED_ORIGINS || '').split(',')];
  if (Number(env.ATENEO_AUTH_PREVIEW_EXPIRES_AT) > Date.now()) values.push(env.ATENEO_AUTH_PREVIEW_ORIGIN);
  return [...new Set(values.filter(Boolean).map(value => {
    const url = new URL(value.trim());
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
      throw new Error('Invalid authentication origin');
    }
    return url.origin;
  }))];
}
