// The buyer's support chat of a store, kept in this browser: the private key of the open
// conversation and the email they wrote with (to fill the form next time). The server checks
// the key on every read; a key it rejects is forgotten. Storage may be blocked: then the chat
// lasts while the page is open, and the link in the answer email opens it again.
import { EMAIL_MAX } from '../../shared/limits.js';
import { local, storageKeys } from './storage.js';

const KEY = /^[A-Za-z0-9_-]{1,64}\.[0-9a-f]{64}$/;
const { supportChat: chatItem, supportEmail: emailItem } = storageKeys;
const get = item => local.get(item) || '';

export const isChatKey = value => typeof value === 'string' && KEY.test(value);
export const readChat = subdomain => { const value = get(chatItem(subdomain)); return isChatKey(value) ? value : ''; };
export const saveChat = (subdomain, key) => { if (subdomain && isChatKey(key)) local.set(chatItem(subdomain), key); };
export const forgetChat = (subdomain, key) => { if (get(chatItem(subdomain)) === key) local.remove(chatItem(subdomain)); };
export const readEmail = subdomain => get(emailItem(subdomain)).slice(0, EMAIL_MAX);
export const saveEmail = (subdomain, email) => { if (subdomain && email) local.set(emailItem(subdomain), email.slice(0, EMAIL_MAX)); };
