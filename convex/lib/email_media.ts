// Images and files in emails are addressed through the store's own domain. Stored files live on
// the Convex API host (`*.convex.cloud`), and a custom domain only covers HTTP actions, so an
// address on the Convex host does not match the sending domain and mail providers (Gmail above
// all) trust it less. Emails point to these routes on SITE_URL instead (http.ts): MEDIA_ROUTE
// returns the stored image itself, and FILE_ROUTE redirects to the stored file, because a
// download can be larger than an HTTP action may return.
export const MEDIA_ROUTE = '/api/media/';
export const FILE_ROUTE = '/api/files/';

const STORAGE_PATH = '/api/storage/';
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Env = { SITE_URL?: string; CONVEX_CLOUD_URL?: string };

const base = (value?: string) => {
  try { return value ? new URL(value).origin : ''; } catch { return ''; }
};

// The address of a stored file on this deployment, or '' when the key is not a storage key.
export function storageUrl(key: string, env: Env = process.env) {
  const cloud = base(env.CONVEX_CLOUD_URL);
  return cloud && KEY.test(key) ? `${cloud}${STORAGE_PATH}${key}` : '';
}

// A file stored on this deployment is addressed through the site's domain. Any other address
// (an external one, another deployment) stays as it is.
function siteUrl(url: string, route: string, env: Env) {
  const site = base(env.SITE_URL);
  const prefix = `${base(env.CONVEX_CLOUD_URL)}${STORAGE_PATH}`;
  if (!site || !url.startsWith(prefix)) return url;
  const key = url.slice(prefix.length);
  return storageUrl(key, env) ? `${site}${route}${key.toLowerCase()}` : url;
}

export const emailImageUrl = (url: string, env: Env = process.env) => siteUrl(url, MEDIA_ROUTE, env);
export const emailFileUrl = (url: string, env: Env = process.env) => siteUrl(url, FILE_ROUTE, env);
