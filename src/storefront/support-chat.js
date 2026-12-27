// The buyer's support chat of a store, kept in this browser: the private key of the open
// conversation, the email they wrote with (to fill the form next time) and when the store's
// answers were last shown here. The server checks the key on every read; a key it rejects is
// forgotten. Storage may be blocked: then the chat lasts while the page is open, and its link
// (the one the answer emails carry, and the one the page offers to save) opens it again.
import { EMAIL_MAX } from '../../shared/limits.js';
import { local, storageKeys } from './storage.js';

const KEY = /^[A-Za-z0-9_-]{1,64}\.[0-9a-f]{64}$/;
const { supportChat: chatItem, supportEmail: emailItem, supportSeen: seenItem } = storageKeys;
const get = item => local.get(item) || '';

export const isChatKey = value => typeof value === 'string' && KEY.test(value);
export const readChat = subdomain => { const value = get(chatItem(subdomain)); return isChatKey(value) ? value : ''; };
// What was seen belongs to one conversation: another one starts with nothing seen.
export const saveChat = (subdomain, key) => {
  if (!subdomain || !isChatKey(key)) return;
  if (get(chatItem(subdomain)) !== key) local.remove(seenItem(subdomain));
  local.set(chatItem(subdomain), key);
};
export const forgetChat = (subdomain, key) => {
  if (get(chatItem(subdomain)) !== key) return;
  local.remove(chatItem(subdomain));
  local.remove(seenItem(subdomain));
};
export const readEmail = subdomain => get(emailItem(subdomain)).slice(0, EMAIL_MAX);
export const saveEmail = (subdomain, email) => { if (subdomain && email) local.set(emailItem(subdomain), email.slice(0, EMAIL_MAX)); };

// The address that opens a conversation on any device: this page with the key, like the button
// of the answer emails. A key is made of characters an address takes as they are.
export const chatLink = (key, { origin, pathname } = window.location) => (isChatKey(key) ? `${origin}${pathname}?chat=${key}` : '');

export const readSeen = subdomain => Number(get(seenItem(subdomain))) || 0;
export const saveSeen = (subdomain, at) => { if (subdomain && at > readSeen(subdomain)) local.set(seenItem(subdomain), at); };
// The store's answers the buyer has not read: the ones after their own last message that came
// since `seenAt`. What came before they wrote again, they answered to.
export function newReplies(messages, seenAt) {
  let first = messages.length;
  while (first > 0 && messages[first - 1].from === 'store' && messages[first - 1].at > seenAt) first--;
  return messages.slice(first);
}
