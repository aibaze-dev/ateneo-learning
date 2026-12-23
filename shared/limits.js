// Limits and formats the server enforces and the forms show. They live here, once, so a form
// never promises what the server rejects.

// How many products of each role an offer takes.
export const ROLE_LIMITS = { main: 1, bonus: 20, upsell: 10, post_purchase: 1 };
// Documents and links a product delivers in one language.
export const MAX_DELIVERABLES = 30;
export const CHECKOUT_IDENTITY_MAX = 120;
// Each source keeps only the latest events. A full history may be truncated.
export const PAYMENT_HISTORY_LIMIT = 12;
export const PRODUCT_NAME_MAX = 120;
export const PRODUCT_DESCRIPTION_MAX = 2000;

// Discounts (downsell, post-purchase downsell) are whole percentages from 1 to this one.
export const MAX_DISCOUNT_PERCENT = 90;

// A buyer's contact, wherever it is typed: the checkout, the quiz and the support form.
export const EMAIL_MAX = 254;
export const NAME_MAX = 100;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Canonical form of a buyer email, used for matching contacts: the address a buyer typed (or
// Stripe returned) is stored as is, so "  Ana@Example.COM " and "ana@example.com" must match.
// Trims and removes any whitespace or zero-width character, folds compatibility forms
// (full-width letters) and lowercases. Provider aliases (gmail dots, "+tag") are not merged:
// those are different addresses as far as delivery goes.
export function emailKey(value) {
  return (value ?? '').normalize('NFKC').replace(/[\s​-‍⁠﻿]/g, '').toLowerCase();
}

// A support message of a buyer, and a reply of the store.
export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 2000;
export const REPLY_MAX = 5000;

// A color as the panel saves it: #rrggbb.
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
export const isHexColor = value => typeof value === 'string' && HEX_COLOR.test(value);
