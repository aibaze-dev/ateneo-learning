// The buyer's support chat of a store, kept in this browser: the private key of the open
// conversation and the email they wrote with (to fill the form next time). The server checks
// the key on every read; a key it rejects is forgotten. Storage may be blocked: then the chat
// lasts while the page is open, and the link in the answer email opens it again.
const KEY = /^[A-Za-z0-9_-]{1,64}\.[0-9a-f]{64}$/;
const chatItem = subdomain => `support-chat:${String(subdomain).toLowerCase()}`;
const emailItem = subdomain => `support-email:${String(subdomain).toLowerCase()}`;

const get = item => { try { return window.localStorage.getItem(item) || ''; } catch { return ''; } };
const set = (item, value) => { try { window.localStorage.setItem(item, value); } catch { /* blocked */ } };
const remove = item => { try { window.localStorage.removeItem(item); } catch { /* blocked */ } };

export const isChatKey = value => typeof value === 'string' && KEY.test(value);
export const readChat = subdomain => { const value = get(chatItem(subdomain)); return isChatKey(value) ? value : ''; };
export const saveChat = (subdomain, key) => { if (subdomain && isChatKey(key)) set(chatItem(subdomain), key); };
export const forgetChat = (subdomain, key) => { if (get(chatItem(subdomain)) === key) remove(chatItem(subdomain)); };
export const readEmail = subdomain => get(emailItem(subdomain)).slice(0, 254);
export const saveEmail = (subdomain, email) => { if (subdomain && email) set(emailItem(subdomain), email.slice(0, 254)); };
