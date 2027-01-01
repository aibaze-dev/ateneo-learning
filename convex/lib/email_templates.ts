import type { Doc } from './functions';
import { adminEmails } from './admin_emails';
import { emailFileUrl, emailImageUrl } from './email_media';
import { escapeHtml, safeUrl, type EmailMessage } from './resend';
import type { RecoveryCopy } from './recovery_ai';
import { presentationColors, purchaseTheme, DEFAULT_ACCENT } from '../../shared/purchase-theme.js';
import { attributionMetadata } from '../../shared/attribution.js';
import { checkoutDefaults } from '../../shared/checkout-copy.js';
import { emailStep, POST_HELP_STEP } from '../../shared/email-calendar.js';
import { RECOVERY_CAMPAIGN } from '../../shared/recovery.js';
import { FROM_EMAIL, POST_PURCHASE_PATH, UNSUBSCRIBE_PATH } from '../../shared/post-purchase.js';
import { legalLinks, offerEmailCopy, wheelCopy, postLabels, purchaseText, recoveryCopy, RECOVERY_COPY, supportChatCopy, supportReplyCopy, SUPPORT_REPLY_COPY } from '../../shared/purchase-copy.js';
import { groupDeliveries } from '../../shared/delivery-groups.js';
import { installSteps, mainIsApp } from '../../shared/app-install.js';
import { isDownloadable } from '../../shared/download.js';
import { formatMoney, paidTotal, buyerAmount } from '../../shared/currencies.js';
import { STORE_LANGUAGE_CODES, joinsLetters } from '../../shared/languages.js';
import { isHexColor } from '../../shared/limits.js';

// The emails of the app as pure functions: data in, `{ to, subject, html, text }` out. Queueing
// and sending live in the modules that call them (emails.ts, recovery.ts, contact_requests.ts).
// - deliveryEmail: the buyer receives their delivery links after a verified payment.
// - supportReplyEmail: what an admin answered in the panel's inbox.
// - recoveryEmail: sent to someone who typed their email in the checkout and did not buy.
// - postPurchaseEmail: sent to a buyer who did not take the post-purchase offer.
// Both commercial flows include a page and a one-click link for unsubscribing.
// - reviewEmail: the admins learn that Stripe charged something the order does not explain.
// Tables and inline styles only, so they also work when mail clients strip CSS; gradients and
// rounded corners degrade to solid colors in Outlook.

type Message = Omit<EmailMessage, 'from'>;
type Delivery = { productName: string; title: string; url: string; kind?: 'file' | 'link'; app?: true; coverUrl?: string; role?: string };
type Presentation = { language?: string; accentColor?: string; colors?: Record<string, string>; brandName?: string; termsUrl?: string; privacyUrl?: string; refundUrl?: string; statementDescriptor?: string };
type Labels = Record<string, string>;

// What `emails.context` reads of a transaction: the data of the delivery and review emails.
export type EmailContext = {
  status: string; email: { status: string; attempts: number } | null; storeName: string; buyer: { email: string; name: string } | null;
  presentation?: Presentation; supportUrl?: string;
  currency: string; total: number; items: { name: string; role?: string; price: number }[]; deliveries: Delivery[];
  charged: { amount: number; currency: string } | null; reviewReason: NonNullable<Doc<'transactions'>['reviewReason']>; paymentIntentId: string;
  // The order was bought from the offer's app, not on a page of the store.
  fromApp?: boolean;
};
export type SupportReply = { to: string; reply: string; question: string; storeName: string; language?: string; presentation?: Presentation; supportUrl?: string };
type Unsubscribe = { page: string; post: string };
export type Recovery = {
  step?: number; percent?: number; unsubscribe?: Unsubscribe; declineSupportUrl?: string;
  to: string; name: string; storeName: string; language?: string; presentation?: Presentation;
  checkoutUrl: string; items: { name: string; role?: string; coverUrl?: string }[]; copy?: RecoveryCopy;
};

// ---------------------------------------------------------------------------------------
// Addresses the emails link to. Built from SITE_URL on the server; the /l/<subdomain> address
// works with or without the store's own subdomain.

// The store's public support form.
export function supportUrl(subdomain: string, siteUrl = process.env.SITE_URL) {
  if (!subdomain || !siteUrl) return '';
  try { return `${new URL(siteUrl).origin}/l/${encodeURIComponent(subdomain)}/soporte`; } catch { return ''; }
}

// The store's public checkout, tagged so the visit shows up as coming from the recovery email.
export function checkoutUrl(subdomain: string, siteUrl = process.env.SITE_URL) {
  if (!subdomain || !siteUrl) return '';
  try { return `${new URL(siteUrl).origin}/l/${encodeURIComponent(subdomain)}/checkout?${new URLSearchParams(attributionMetadata(RECOVERY_CAMPAIGN))}`; } catch { return ''; }
}

// The buyer's page of one purchase.
export function postPurchaseUrl(subdomain: string, sessionId: string, siteUrl = process.env.SITE_URL) {
  if (!subdomain || !sessionId || !siteUrl) return '';
  try { return `${new URL(siteUrl).origin}/l/${encodeURIComponent(subdomain)}/${POST_PURCHASE_PATH}?${new URLSearchParams({ session_id: sessionId, ...FROM_EMAIL })}`; } catch { return ''; }
}

// Separate the reference to a send from the existing post-purchase credential.
// Only the browser sees the fragment, which it clears before mounting analytics.
export function commercialUrl(subdomain: string, email: Pick<Doc<'recoveryEmails'>, 'returnToken' | 'destination'>, sessionId?: string, siteUrl = process.env.SITE_URL) {
  const { returnToken, destination } = email;
  if (!returnToken || !destination || !subdomain || !siteUrl) return '';
  const post = destination === 'post';
  if (post && !sessionId?.startsWith('cs_')) return '';
  const path = post ? POST_PURCHASE_PATH : destination === 'offer' ? 'oferta' : 'checkout';
  const search = new URLSearchParams(post ? FROM_EMAIL : attributionMetadata(RECOVERY_CAMPAIGN));
  const hash = new URLSearchParams({ return: returnToken });
  if (post && sessionId) hash.set('session_id', sessionId);
  try { return `${new URL(siteUrl).origin}/l/${encodeURIComponent(subdomain)}/${path}?${search}#${hash}`; } catch { return ''; }
}

// Where a promotional email is stopped: the store's page, for the person, and the address the
// mail client's own button posts to.
export const UNSUBSCRIBE_API_PATH = '/api/email/unsubscribe';
export function unsubscribeUrls(subdomain: string, id: string, siteUrl = process.env.SITE_URL) {
  if (!siteUrl) return { page: '', post: '' };
  try {
    const { origin } = new URL(siteUrl), query = `?id=${encodeURIComponent(id)}`;
    return { page: subdomain ? `${origin}/l/${encodeURIComponent(subdomain)}/${UNSUBSCRIBE_PATH}${query}` : '', post: `${origin}${UNSUBSCRIBE_API_PATH}${query}` };
  } catch { return { page: '', post: '' }; }
}

// ---------------------------------------------------------------------------------------
// The palette: the one of the purchase pages (purchaseTheme), from the checkout's colors or the
// default when it has none. Its tones already are hex, which is all a mail client reads; the
// few tints only an email has are mixed here from them.

const hex = (value: string) => (isHexColor(value) ? value : DEFAULT_ACCENT);
// Mixes `color` toward `other`: amount 0 keeps the color, 1 gives `other`.
function mix(color: string, other: string, amount: number) {
  const a = hex(color); const b = hex(other);
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - amount) + parseInt(b.slice(i, i + 2), 16) * amount).toString(16).padStart(2, '0')).join('');
}

function palette(colors: Record<string, string> | string = '') {
  const theme = purchaseTheme(colors);
  const accent = theme['--purchase-accent'];
  return {
    accent, action: theme['--purchase-action'], onAction: theme['--purchase-on-action'],
    // The buttons that open or sell: the page's own, with the text measured against their darker end.
    cta: theme['--purchase-cta-start'], ctaEnd: theme['--purchase-cta-end'], ctaText: theme['--purchase-cta-text'],
    heroStart: theme['--purchase-banner-start'], heroMid: theme['--purchase-banner-mid'], heroEnd: theme['--purchase-banner-end'], heroText: theme['--purchase-on-banner'],
    pill: mix(theme['--purchase-banner-mid'], '#ffffff', .2), pillLine: mix(theme['--purchase-banner-mid'], '#ffffff', .42), heroSoftText: mix(theme['--purchase-on-banner'], theme['--purchase-banner-mid'], .08),
    // The canvas, the cards on it, the text and the rules: the page's own, so an email never keeps
    // the tones of another color.
    cream: theme['--purchase-paper'], paper: '#ffffff', soft: theme['--purchase-cream'], peach: mix(accent, '#ffffff', .91), peachLine: mix(accent, theme['--purchase-line'], .76),
    kicker: mix(accent, '#ffffff', .89), ink: theme['--purchase-ink'], muted: theme['--purchase-muted'], line: theme['--purchase-line'],
    night: theme['--purchase-night-2'], nightEnd: theme['--purchase-deep'],
    // The admin alert (reviewEmail) has its own background, header and border: a little greyer
    // than `cream`, `soft` and `line`.
    alertCanvas: '#f6f1eb', alertSoft: '#fcf6ef', alertLine: '#e9ddd1',
  };
}
type Palette = ReturnType<typeof palette>;

const FONT = "'Nunito Sans','Segoe UI',Helvetica,Arial,sans-serif";
const GROUP_GLYPH: Record<string, string> = { main: '&#9733;', bonus: '&#127873;', extras: '+' };
const THUMB_GLYPH: Record<string, string> = { main: '&#128214;', bonus: '&#127873;', extras: '&#10010;', web: '&#127760;' };

// The main product first, then bonuses, upsells and post-purchase offers; no role goes last.
const ROLE_ORDER: Record<string, number> = { main: 0, bonus: 1, upsell: 2, post_purchase: 3 };
const byRole = <T extends { role?: string }>(items: T[]) => [...items].sort((a, b) => (ROLE_ORDER[a.role ?? ''] ?? 9) - (ROLE_ORDER[b.role ?? ''] ?? 9));

// ---------------------------------------------------------------------------------------
// The document of every email: head, hidden preheader and one centered column of 600px.
// `css` holds the rules for a phone; `content` is the table of that column.

const PHONE_CSS = '.email-shell{padding:16px 10px!important}.email-pad{padding:26px 20px!important}';
const PHONE_HERO_CSS = '.email-hero{padding:34px 20px 36px!important}.email-title{font-size:30px!important;line-height:1.08!important}';

type Document = { lang: string; title: string; preheader: string; css: string; background: string; ink: string; content: string; font?: string; padding?: string; lightOnly?: boolean };

function shell({ lang, title, preheader, css, background, ink, content, font = FONT, padding = '32px 16px 40px', lightOnly = true }: Document) {
  const joined = joinsLetters(lang);
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${lightOnly ? '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">' : ''}<title>${escapeHtml(title)}</title>
<style>@media only screen and (max-width:600px){${css}}${joined ? '.email-title{line-height:1.3!important}' : ''}</style></head>
<body style="margin:0;padding:0;background-color:${background};font-family:${font};color:${ink};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${background}" style="width:100%;border-collapse:collapse"><tr><td class="email-shell" align="center" style="padding:${padding}">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
${joined ? content.replace(/letter-spacing:[^;"]+;?/g, '') : content}
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

// ---------------------------------------------------------------------------------------
// What the three emails a buyer reads share: how the checkout dresses them, the brand name on
// top, the legal footer and their parts (button, cover, hero, support card).

// The same texts, color, brand and legal links as the thank-you page.
function dress(data: { presentation?: Presentation; storeName: string }) {
  const presentation = data.presentation ?? {};
  return {
    presentation, labels: postLabels(presentation) as Labels, c: palette(presentationColors(presentation)),
    store: presentation.brandName || data.storeName || '',
  };
}
type Dress = ReturnType<typeof dress>;

// The one legal footer: the email's own note (HTML, if it has one), the copyright line and the
// checkout's legal links.
function legalFooter({ presentation, labels, c, store }: Dress, note?: string) {
  const link = (url: string | undefined, label: string) => (url && safeUrl(url) ? `<a href="${escapeHtml(url)}" style="color:${c.muted};text-decoration:underline">${escapeHtml(label)}</a>` : '');
  const legal = legalLinks(presentation).map(({ url, label }) => link(url, label)).filter(Boolean).join(' &nbsp;·&nbsp; ');
  return `<tr><td align="center" style="padding:28px 24px 0;font-family:${FONT};font-size:13px;line-height:1.7;color:${c.muted}">
${note === undefined ? '' : `${note}\n`}<p style="margin:0">&copy; ${new Date().getFullYear()} ${escapeHtml(store)}. ${escapeHtml(labels.rights)}</p>
${legal ? `<p style="margin:6px 0 0">${legal}</p>` : ''}
</td></tr>`;
}
const footerNote = (text: string) => `<p style="margin:0 0 14px">${escapeHtml(text)}</p>`;

// A buyer's email: the brand name, the email's own rows and the legal footer, in the shell.
function buyerShell(look: Dress, { lang, subject, preheader, rows, note, hero = false }: { lang: string; subject: string; preheader: string; rows: string; note?: string; hero?: boolean }) {
  const { c, store } = look;
  return shell({
    lang, title: subject, preheader, css: PHONE_CSS + (hero ? PHONE_HERO_CSS : ''), background: c.cream, ink: c.ink,
    content: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;border-collapse:separate;table-layout:fixed">
${store ? `<tr><td align="center" style="padding:0 0 16px;font-family:${FONT};font-size:12px;line-height:1;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:${c.muted}">${escapeHtml(store)}</td></tr>` : ''}
${rows}
${legalFooter(look, note)}</table>`,
  });
}

function button(href: string, label: string, c: Palette, variant: 'solid' | 'outline' | 'white', size: 'lg' | 'md' = 'md') {
  const pad = size === 'lg' ? '16px 32px' : '11px 20px';
  const font = size === 'lg' ? 16 : 14;
  const look = variant === 'white' ? { bg: '#ffffff', fg: c.action, border: '#ffffff' } : variant === 'solid' ? { bg: c.cta, fg: c.ctaText, border: c.cta } : { bg: '#ffffff', fg: c.action, border: c.peachLine };
  const gradient = variant === 'solid' ? `background-image:linear-gradient(135deg,${c.cta},${c.ctaEnd});` : '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr><td align="center" bgcolor="${look.bg}" style="border-radius:12px;${gradient}mso-padding-alt:${pad}"><a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:${pad};border:1px solid ${look.border};border-radius:12px;font-family:${FONT};font-size:${font}px;line-height:20px;font-weight:800;text-decoration:none;color:${look.fg};mso-padding-alt:0">${label}</a></td></tr></table>`;
}

// Stored images go out under the site's domain (email_media.ts), like every link in the email.
const imageSrc = (url: string) => escapeHtml(emailImageUrl(url));

// The cover as a book: the product image, or a designed dark cover with its name.
function cover(link: Delivery | undefined, name: string, c: Palette, width: number) {
  const height = Math.round(width * 1.386);
  if (link?.coverUrl && safeUrl(link.coverUrl)) {
    return `<img src="${imageSrc(link.coverUrl)}" width="${width}" alt="${escapeHtml(name)}" style="display:block;width:${width}px;max-width:${width}px;height:auto;border:0;border-radius:4px 10px 10px 4px;box-shadow:10px 14px 28px rgba(42,18,5,.35)">`;
  }
  return `<table role="presentation" width="${width}" cellpadding="0" cellspacing="0" style="width:${width}px;border-collapse:separate"><tr><td width="${width}" height="${height}" valign="bottom" bgcolor="${c.night}" style="height:${height}px;padding:0 16px 18px 20px;border-radius:4px 10px 10px 4px;background-image:linear-gradient(160deg,${c.night},${c.nightEnd});box-shadow:10px 14px 28px rgba(42,18,5,.35);text-align:left">
<div style="font-size:${width > 100 ? 26 : 18}px;line-height:1;margin-bottom:${width > 100 ? 14 : 8}px">&#128214;</div>
<div style="font-family:${FONT};font-size:${width > 100 ? 17 : 11}px;line-height:1.15;font-weight:900;color:#ffffff;overflow-wrap:anywhere">${escapeHtml(name)}</div>
<div style="width:40px;height:3px;margin-top:${width > 100 ? 14 : 8}px;background:${c.accent};font-size:0;line-height:0">&nbsp;</div></td></tr></table>`;
}

// The colored top of the delivery and recovery emails: cover, pill, title, a short intro and
// the main button. `book`, `pill`, `price` and `action` are HTML; an empty one is left out.
function hero(c: Palette, { book, pill, title, greeting, intro, price = '', action }: { book: string; pill: string; title: string; greeting: string; intro: string; price?: string; action: string }) {
  const centered = (html: string, margin: string) => (html ? `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:${margin}"><tr><td>${html}</td></tr></table>` : '');
  return `<tr><td class="email-hero" align="center" bgcolor="${c.heroMid}" style="padding:44px 36px 46px;border-radius:24px 24px 0 0;background-image:linear-gradient(125deg,${c.heroStart},${c.heroMid} 52%,${c.heroEnd});text-align:center;color:${c.heroText}">
${centered(book, '0 auto 28px')}
${pill}
<h1 class="email-title" style="margin:20px 0 14px;font-family:${FONT};font-size:38px;line-height:1.05;font-weight:900;letter-spacing:-1px;color:${c.heroText}">${escapeHtml(title)}</h1>
${intro ? `<p style="margin:0 auto;max-width:440px;font-family:${FONT};font-size:16px;line-height:1.6;color:${c.heroSoftText}">${greeting ? `<strong style="color:${c.heroText}">${escapeHtml(greeting)}</strong><br>` : ''}${escapeHtml(intro)}</p>` : ''}
${price}${centered(action, '28px auto 0')}
</td></tr>`;
}

// "Need help?": a card with a link to the store's public support form.
function support(url: string, labels: Labels, c: Palette, variant: 'solid' | 'outline' = 'outline') {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin-top:16px"><tr><td class="email-pad" bgcolor="${c.paper}" style="padding:24px 32px;border:1px solid ${c.line};border-radius:24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse"><tr>
<td width="52" valign="top" style="width:52px;padding-right:16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="52" height="52" align="center" bgcolor="${c.soft}" style="width:52px;height:52px;border-radius:16px;font-size:24px;line-height:1">&#128172;</td></tr></table></td>
<td valign="middle" style="font-family:${FONT}"><p style="margin:0;font-size:18px;line-height:1.3;font-weight:850;color:${c.ink}">${escapeHtml(labels.supportTitle)}</p>${labels.supportText ? `<p style="margin:4px 0 0;font-size:14px;line-height:1.55;color:${c.muted}">${escapeHtml(labels.supportText)}</p>` : ''}</td>
</tr></table>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:16px"><tr><td>${button(url, `${escapeHtml(labels.supportLink)} &nbsp;&#8594;`, c, variant)}</td></tr></table>
</td></tr></table>`;
}

// ---------------------------------------------------------------------------------------
// Delivery email: the thank-you page in email form. Hero in the checkout's color with the
// product cover, the buyer's library (main product, free bonuses, added products) and a receipt.

type DeliveryGroup = { key: string; links: Delivery[] };

// A file is downloaded; a page (an app, an external link) is opened.
const openLabel = (link: Delivery, labels: Labels) => (isDownloadable(link) ? `&#8595;&nbsp; ${escapeHtml(labels.download)}` : `${escapeHtml(labels.openSite)} &nbsp;&#8599;`);
const groupTitles = (labels: Labels): Record<string, string> => ({ main: labels.groupMain, bonus: labels.groupBonus, extras: labels.groupExtras });

function deliveryRow(link: Delivery, group: string, labels: Labels, c: Palette, first: boolean) {
  const main = group === 'main';
  const file = isDownloadable(link);
  const thumbWidth = main ? 64 : 48;
  const glyph = file ? THUMB_GLYPH[group] ?? THUMB_GLYPH.main : THUMB_GLYPH.web;
  const thumb = link.coverUrl && safeUrl(link.coverUrl)
    ? cover(link, link.productName, c, thumbWidth)
    : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="${thumbWidth}" height="${thumbWidth}" align="center" bgcolor="${main ? '#ffffff' : c.soft}" style="width:${thumbWidth}px;height:${thumbWidth}px;border-radius:14px;font-size:${main ? 28 : 22}px;line-height:1">${glyph}</td></tr></table>`;
  const free = group === 'bonus' && labels.free ? ` <span style="display:inline-block;padding:2px 8px;border-radius:99px;background:${c.kicker};color:${c.action};font-size:10px;line-height:16px;font-weight:800;letter-spacing:1px;text-transform:uppercase;vertical-align:2px">${escapeHtml(labels.free)}</span>` : '';
  // Pages (apps, external links) are named as a site, so nobody waits for a file.
  const web = !file && labels.webBadge ? ` <span style="display:inline-block;padding:2px 8px;border:1px solid ${c.peachLine};border-radius:99px;background:#ffffff;color:${c.action};font-size:10px;line-height:14px;font-weight:800;letter-spacing:1px;text-transform:uppercase;vertical-align:2px">&#127760; ${escapeHtml(labels.webBadge)}</span>` : '';
  const action = button(link.url, openLabel(link, labels), c, 'solid');
  const inner = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;table-layout:fixed"><tr>
<td width="${thumbWidth}" valign="top" style="width:${thumbWidth}px">${thumb}</td>
<td valign="top" style="padding-left:16px;font-family:${FONT};overflow-wrap:anywhere;word-wrap:break-word">
<div style="font-size:${main ? 18 : 16}px;line-height:1.3;font-weight:800;color:${c.ink}">${escapeHtml(link.productName)}${free}${web}</div>
${link.title && link.title !== link.productName ? `<div style="margin-top:3px;font-size:13px;line-height:1.5;color:${c.muted}">${escapeHtml(link.title)}</div>` : ''}
<div style="margin-top:12px">${action}</div></td></tr></table>`;
  if (main) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin-top:4px"><tr><td bgcolor="${c.peach}" style="padding:16px;border:1px solid ${c.peachLine};border-radius:16px;background-image:linear-gradient(120deg,${c.peach},${c.cream})">${inner}</td></tr></table>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse"><tr><td style="padding:14px 0;${first ? '' : `border-top:1px solid ${c.line};`}">${inner}</td></tr></table>`;
}

function library(groups: DeliveryGroup[], labels: Labels, c: Palette) {
  const titles = groupTitles(labels);
  if (groups.length === 0) return `<p style="margin:20px 0 0;padding:20px;border:1px dashed ${c.line};border-radius:14px;background:${c.soft};font-family:${FONT};font-size:15px;line-height:1.6;text-align:center;color:${c.ink}">${escapeHtml(labels.emptyLinks)}</p>`;
  return groups.map(({ key, links: rows }) => {
    const group = key === 'all' ? 'main' : key;
    const title = titles[key];
    const heading = title ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 8px;border-collapse:separate"><tr>
<td width="28" height="28" align="center" bgcolor="${c.soft}" style="width:28px;height:28px;border-radius:9px;font-size:13px;line-height:1;color:${c.action};font-weight:800">${GROUP_GLYPH[key] ?? '&#9733;'}</td>
<td style="padding-left:10px;font-family:${FONT};font-size:12px;line-height:1;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${c.muted}">${escapeHtml(title)}</td>
<td style="padding-left:8px"><span style="display:inline-block;min-width:8px;padding:3px 8px;border-radius:99px;background:${c.soft};font-family:${FONT};font-size:12px;line-height:16px;font-weight:800;color:${c.action}">${rows.length}</span></td></tr></table>` : '<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>';
    return heading + rows.map((link, index) => deliveryRow(link, group, labels, c, index === 0)).join('');
  }).join('');
}

// «Install the app on your phone», under the library of a purchase whose main product is an app.
// An email cannot know which phone opens it: it carries the steps of both.
function installGuide(labels: Labels, c: Palette) {
  const steps = installSteps(labels).map(step => `<tr><td width="18" valign="top" style="width:18px;font-family:${FONT};font-size:14px;line-height:1.55;font-weight:800;color:${c.action}">&#8226;</td>
<td style="padding-bottom:6px;font-family:${FONT};font-size:14px;line-height:1.55;color:${c.ink}">${escapeHtml(step)}</td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin-top:20px"><tr><td bgcolor="${c.soft}" style="padding:18px 20px;border:1px solid ${c.line};border-radius:16px">
<p style="margin:0;font-family:${FONT};font-size:16px;line-height:1.3;font-weight:800;color:${c.ink}">&#128242;&nbsp; ${escapeHtml(labels.installTitle)}</p>
<p style="margin:4px 0 12px;font-family:${FONT};font-size:14px;line-height:1.55;color:${c.muted}">${escapeHtml(labels.installText)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse">${steps}</table>
<p style="margin:6px 0 0;font-family:${FONT};font-size:13px;line-height:1.5;color:${c.muted}">${escapeHtml(labels.installNote)}</p>
</td></tr></table>`;
}
const installText = (labels: Labels) => ['', labels.installTitle.toUpperCase(), labels.installText, ...installSteps(labels).map(step => `- ${step}`), labels.installNote];

// The order is in the currency the buyer paid in: the receipt reads like their card statement.
const itemPrice = (data: EmailContext, item: EmailContext['items'][number]) => buyerAmount(item.price, data.currency);

function receipt(data: EmailContext, labels: Labels, c: Palette) {
  const rows = byRole(data.items).map(item => `<tr><td style="padding:7px 12px 7px 0;font-family:${FONT};font-size:14px;line-height:1.4;color:${c.ink};overflow-wrap:anywhere;word-wrap:break-word">${escapeHtml(item.name)}</td>
<td align="right" style="padding:7px 0;font-family:${FONT};white-space:nowrap;${item.price > 0 ? `font-size:14px;font-weight:800;color:${c.ink}` : `font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${c.action}`}">${escapeHtml(item.price > 0 ? itemPrice(data, item) : labels.free)}</td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin-top:16px"><tr><td class="email-pad" bgcolor="${c.paper}" style="padding:28px 32px;border:1px solid ${c.line};border-radius:24px">
<div style="margin:0 0 14px;font-family:${FONT};font-size:18px;line-height:1.3;font-weight:800;color:${c.ink}">&#129534;&nbsp; ${escapeHtml(labels.summaryTitle)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;table-layout:fixed"><col><col width="110">${rows}</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin-top:16px;border-top:2px dashed ${c.line}"><tr>
<td style="padding-top:18px;font-family:${FONT};font-size:14px;font-weight:700;color:${c.muted}">${escapeHtml(labels.summaryTotal)}</td>
<td align="right" style="padding-top:14px;font-family:${FONT};font-size:28px;line-height:1;font-weight:900;letter-spacing:-.5px;color:${c.ink};white-space:nowrap">${escapeHtml(paidTotal(data))}</td></tr></table>
</td></tr></table>`;
}

export function deliveryEmail(data: EmailContext): Message {
  const look = dress(data);
  const { presentation, labels, c, store } = look;
  const checkout = checkoutDefaults(presentation.language);
  const guarantee = [checkout.lifetimeGuarantee, checkout.refundHelp].join('. ');
  const descriptor = presentation.statementDescriptor ? `${checkout.statementLabel} · ${presentation.statementDescriptor}` : '';
  const name = data.buyer?.name?.trim() ?? '';
  // Without a name the greeting drops it, and the comma some languages write before it:
  // "Hi {nombre}," becomes "Hi,"; "Здравствуйте, {nombre}!" becomes "Здравствуйте!".
  const greeting = purchaseText(labels, 'emailGreeting', { nombre: name }).replace(/[\s,]+([,!.։])/g, '$1').trim();
  const intro = purchaseText(labels, 'emailIntro', { tienda: store }).replace(/\s+([,!.])/g, '$1');
  const subject = purchaseText(labels, 'emailSubject', { tienda: store }).replace(/\s+$/, '');
  const preheader = purchaseText(labels, 'emailPreheader', { tienda: store });
  // Stored files go out under the site's domain (email_media.ts). Links of old orders have no
  // `kind` and are told apart by their address, so it is set before the address changes.
  const links = data.deliveries.filter(link => safeUrl(link.url))
    .map(link => ({ ...link, kind: link.kind ?? (isDownloadable(link) ? 'file' as const : 'link' as const), url: emailFileUrl(link.url) }));
  const groups = groupDeliveries(links) as DeliveryGroup[];
  const install = mainIsApp(links);
  const main = groups[0]?.links[0];
  const mainName = main?.productName ?? data.items[0]?.name ?? '';
  const help = data.supportUrl && safeUrl(data.supportUrl) ? data.supportUrl : '';
  const pill = `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;border-collapse:separate"><tr><td bgcolor="${c.pill}" style="padding:5px 14px 5px 5px;border:1px solid ${c.pillLine};border-radius:99px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="24" height="24" align="center" bgcolor="#ffffff" style="width:24px;height:24px;border-radius:12px;font-size:13px;line-height:24px;font-weight:900;color:${c.action}">&#10003;</td>
<td style="padding-left:9px;font-family:${FONT};font-size:11px;line-height:1;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:${c.heroText}">${escapeHtml(labels.paidEyebrow)}</td></tr></table></td></tr></table>`;

  const html = buyerShell(look, {
    lang: (STORE_LANGUAGE_CODES as readonly string[]).includes(presentation.language ?? '') ? presentation.language ?? 'en' : 'en',
    subject, preheader, hero: true, note: [labels.emailKeep, guarantee, descriptor].filter(Boolean).map(footerNote).join(''),
    rows: `${hero(c, { book: cover(main, mainName, c, 150), pill, title: labels.paidTitle, greeting, intro, action: main ? button(main.url, openLabel(main, labels), c, 'white', 'lg') : '' })}
<tr><td class="email-pad" bgcolor="${c.paper}" style="padding:34px 32px 32px;border:1px solid ${c.line};border-top:0;border-radius:0 0 24px 24px;overflow-wrap:anywhere;word-wrap:break-word">
${labels.linksEyebrow ? `<span style="display:inline-block;padding:4px 12px;border-radius:6px;background:${c.kicker};font-family:${FONT};font-size:11px;line-height:16px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase;color:${c.action}">${escapeHtml(labels.linksEyebrow)}</span>` : ''}
<h2 style="margin:12px 0 0;font-family:${FONT};font-size:28px;line-height:1.15;font-weight:850;letter-spacing:-.6px;color:${c.ink}">${escapeHtml(labels.linksTitle)}</h2>
${labels.linksSubtitle ? `<p style="margin:8px 0 0;font-family:${FONT};font-size:15px;line-height:1.6;color:${c.muted}">${escapeHtml(labels.linksSubtitle)}</p>` : ''}
${library(groups, labels, c)}${install ? installGuide(labels, c) : ''}
</td></tr>
<tr><td>${data.items.length ? receipt(data, labels, c) : ''}</td></tr>
${help ? `<tr><td>${support(help, labels, c)}</td></tr>` : ''}`,
  });

  const titles = groupTitles(labels);
  const text = [
    labels.paidTitle, '',
    ...(greeting ? [greeting] : []), intro, '',
    labels.linksTitle.toUpperCase(),
    ...groups.flatMap(group => [
      ...(titles[group.key] ? ['', `${titles[group.key]}:`] : ['']),
      ...group.links.map(link => `- ${link.productName}${link.title && link.title !== link.productName ? ` · ${link.title}` : ''}${group.key === 'bonus' ? ` (${labels.free})` : ''}${isDownloadable(link) ? '' : ` [${labels.webBadge}]`}: ${link.url}`),
    ]),
    ...(install ? installText(labels) : []),
    '', labels.summaryTitle.toUpperCase(),
    ...byRole(data.items).map(item => [item.name, item.price > 0 ? itemPrice(data, item) : labels.free].filter(Boolean).join(': ')),
    `${labels.summaryTotal}: ${paidTotal(data)}`, '',
    ...(help ? [`${labels.supportTitle} ${labels.supportText}`.trim(), `${labels.supportLink}: ${help}`, ''] : []),
    labels.emailKeep, guarantee,
    ...(descriptor ? [descriptor] : []),
    ...(presentation.refundUrl && safeUrl(presentation.refundUrl) ? [checkout.refundPolicy + ': ' + presentation.refundUrl] : []),
  ].join('\n');
  return { to: data.buyer?.email ? [data.buyer.email] : [], subject, html, text };
}

// ---------------------------------------------------------------------------------------
// Support reply: what an admin answered in the panel's inbox, followed by the buyer's own
// message. The buyer is asked not to answer the email: the button opens the store's support
// form, the same page as "Contact support" in the delivery email, so the answer lands in the
// inbox. Its own texts are not editable: they follow the store's language (supportReplyCopy).

const paragraphs = (value: string) => escapeHtml(value).replace(/\r?\n/g, '<br>');

export function supportReplySubject(language: string, store: string) {
  return purchaseText(supportReplyCopy(language), 'subject', { tienda: store }).trim();
}

// This goes to an unverified address. Never echo public form input or include a private chat key.
export function acknowledgementEmail(data: Omit<SupportReply, 'question' | 'reply'>): Message {
  const look = dress(data);
  const lang = data.language || 'en';
  const text = supportChatCopy(lang).acknowledgement;
  const subject = postLabels({}, lang).supportSentTitle + ' · ' + look.store;
  const html = buyerShell(look, {
    lang, subject, preheader: text,
    rows: `<tr><td class="email-pad" style="padding:32px;background:${look.c.paper};color:${look.c.ink};border-radius:18px;font-size:16px;line-height:1.6">${escapeHtml(text)}</td></tr>`,
  });
  return { to: [data.to], subject, html, text };
}

export function supportReplyEmail(data: SupportReply): Message {
  const look = dress(data);
  const { c, store } = look;
  const lang = data.language && Object.hasOwn(SUPPORT_REPLY_COPY, data.language) ? data.language : 'en';
  const copy = supportReplyCopy(lang);
  const subject = supportReplySubject(lang, store);
  const help = data.supportUrl && safeUrl(data.supportUrl) ? data.supportUrl : '';

  const html = buyerShell(look, {
    lang, subject, preheader: data.reply.replace(/\s+/g, ' ').slice(0, 140),
    rows: `<tr><td class="email-pad" bgcolor="${c.paper}" style="padding:34px 32px 32px;border:1px solid ${c.line};border-top:6px solid ${c.accent};border-radius:24px;overflow-wrap:anywhere;word-wrap:break-word">
<p style="margin:0;font-family:${FONT};font-size:16px;line-height:1.7;color:${c.ink}">${paragraphs(data.reply)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin-top:28px"><tr><td bgcolor="${c.soft}" style="padding:16px 18px;border-left:4px solid ${c.peachLine};border-radius:0 12px 12px 0">
<p style="margin:0 0 6px;font-family:${FONT};font-size:11px;line-height:1.4;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:${c.muted}">${escapeHtml(copy.quote)}</p>
<p style="margin:0;font-family:${FONT};font-size:14px;line-height:1.6;color:${c.muted}">${paragraphs(data.question)}</p>
</td></tr></table>
</td></tr>
${help ? `<tr><td>${support(help, { supportTitle: copy.title, supportText: copy.note, supportLink: copy.button }, c, 'solid')}</td></tr>` : ''}`,
  });

  const text = [
    data.reply, '',
    `${copy.quote}:`,
    ...data.question.split(/\r?\n/).map(line => `> ${line}`),
    ...(help ? ['', `${copy.title}. ${copy.note}`, `${copy.button}: ${help}`] : []),
  ].join('\n');
  return { to: data.to ? [data.to] : [], subject, html, text };
}

// ---------------------------------------------------------------------------------------
function promotionalFooter(c: Palette, lang: string, urls?: Unsubscribe) {
  const label = (offerEmailCopy(lang) as Labels).unsubscribe;
  const page = safeUrl(urls?.page ?? ''), post = safeUrl(urls?.post ?? '');
  return {
    html: page ? `<p style="margin:0 0 14px"><a href="${escapeHtml(page)}" style="color:${c.muted};text-decoration:underline">${escapeHtml(label)}</a></p>` : '',
    text: page ? [`${label}: ${page}`] : [],
    headers: post ? { 'List-Unsubscribe': `<${post}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
  };
}

// The personal letter is independent of the current offer, price and checkout state.
// The server always supplies those, even when Claude wrote the rest of the email.
function personalLetter(c: Palette, name: string, personal?: RecoveryCopy) {
  const letter = personal ? personal.intro.split('\n').map(line => line.trim()).filter(Boolean) : [];
  // A short first line that names the person is the greeting ("Cześć Eżbieta,"): shown in bold.
  const greets = letter.length > 1 && letter[0].length <= 60 && Boolean(name) && letter[0].includes(name);
  const focus = personal?.focusTitle && personal.focus.length ? { title: personal.focusTitle, items: personal.focus } : null;
  const ps = personal?.ps || '';
  const kicker = (text: string, margin: string, color = c.muted) => `<div style="margin:${margin};font-family:${FONT};font-size:12px;line-height:1.3;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${color}">${escapeHtml(text)}</div>`;
  const letterHtml = letter.map((line, index) => index === 0 && greets
    ? `<p style="margin:0 0 12px;font-family:${FONT};font-size:18px;line-height:1.4;font-weight:800;color:${c.ink}">${escapeHtml(line)}</p>`
    : `<p style="margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:1.7;color:${c.ink}">${escapeHtml(line)}</p>`).join('');
  const focusHtml = focus ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:${letter.length ? '14px' : '0'} 0 30px;border-collapse:separate"><tr><td bgcolor="${c.peach}" style="padding:20px 22px 14px;border:1px solid ${c.peachLine};border-radius:18px">
${kicker(focus.title, '0 0 8px', c.action)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;table-layout:fixed">${focus.items.map(item => `<tr><td width="32" valign="top" style="width:32px;padding:6px 0"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr><td width="22" height="22" align="center" valign="middle" bgcolor="${c.action}" style="width:22px;height:22px;border-radius:99px;font-family:${FONT};font-size:12px;line-height:22px;font-weight:900;color:${c.onAction}">&#10003;</td></tr></table></td><td valign="top" style="padding:6px 0;font-family:${FONT};font-size:15px;line-height:22px;font-weight:700;color:${c.ink};overflow-wrap:anywhere;word-wrap:break-word">${escapeHtml(item)}</td></tr>`).join('')}</table>
</td></tr></table>` : '';
  return {
    kicker, html: letterHtml + focusHtml, summaryMargin: letter.length && !focus ? '16px 0 4px' : '0 0 4px',
    after: ps ? `<p style="margin:30px 0 0;padding-top:20px;border-top:1px solid ${c.line};font-family:${FONT};font-size:14px;line-height:1.65;font-style:italic;color:${c.muted}">${escapeHtml(ps)}</p>` : '',
    text: [
      ...letter.flatMap(line => [line, '']),
      ...(focus ? [focus.title.toUpperCase(), ...focus.items.map(item => `- ${item}`), ''] : []),
    ],
    ps: ps ? [ps, ''] : [],
  };
}

// Recovery email: sent on its own (recovery.ts) to someone who typed their email in the checkout
// and did not buy. What they were getting (no prices: the checkout shows the current ones) and a
// button back to the store's checkout. Texts follow the store's language.

export function recoveryEmail(data: Recovery): Message {
  const look = dress(data);
  const { c, store } = look;
  const lang = data.language && Object.hasOwn(RECOVERY_COPY, data.language) ? data.language : 'en';
  const help = data.declineSupportUrl && safeUrl(data.declineSupportUrl) ? data.declineSupportUrl : '';
  const labels = postLabels({}, lang) as Labels;
  const checkout = checkoutDefaults(lang);
  const copy: Labels = {
    ...recoveryCopy(lang),
    ...(help && {
      title: labels.failedTitle, subject: labels.failedTitle, intro: checkout.retryPayment,
      preheader: checkout.retryPayment, button: checkout.retry,
    }),
  };
  const name = data.name.trim();
  // Personal texts from Claude (recovery_ai.ts) replace the fixed ones. They read as a letter
  // in the white body (greeting first, then one or two paragraphs); the hero keeps only the title.
  const personal = data.copy;
  const greeting = name && !personal ? purchaseText(copy, 'greeting', { nombre: name }).trim() : '';
  const intro = personal ? '' : purchaseText(copy, 'intro', { tienda: store });
  const letter = personalLetter(c, name, personal);
  const { kicker } = letter;
  const stop = promotionalFooter(c, lang, data.unsubscribe);
  const fallback = emailStep('cart', data.step)?.fallback ?? 'subject';
  const subject = personal?.subject || purchaseText(copy, fallback, { tienda: store }).trim();
  const title = personal?.title || (fallback === 'subject' ? copy.title : subject);
  const discount = data.percent ? purchaseText(copy, 'discount', { porcentaje: data.percent }) : '';
  const flat = personal?.intro.replace(/\s+/g, ' ').trim();
  const preheader = discount || (flat ? (flat.length > 140 ? `${flat.slice(0, 139).trimEnd()}…` : flat) : copy.preheader);
  const url = safeUrl(data.checkoutUrl);
  const items = byRole(discount ? data.items.filter(item => item.role !== 'upsell') : data.items);
  const main = items[0];
  const back = (variant: 'solid' | 'white') => (url ? button(url, `${escapeHtml(copy.button)} &nbsp;&#8594;`, c, variant, 'lg') : '');
  // Each item with its cover as a small book, or a tinted tile with the role's glyph.
  const thumb = (item: (typeof items)[number]) => item.coverUrl && safeUrl(item.coverUrl)
    ? `<img src="${imageSrc(item.coverUrl)}" width="40" alt="" style="display:block;width:40px;max-width:40px;height:auto;border:0;border-radius:2px 5px 5px 2px;box-shadow:3px 4px 10px rgba(42,18,5,.22)">`
    : `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr><td width="40" height="54" align="center" valign="middle" bgcolor="${c.peach}" style="width:40px;height:54px;border:1px solid ${c.peachLine};border-radius:6px;font-size:18px;line-height:1">${THUMB_GLYPH[item.role === 'main' ? 'main' : item.role === 'bonus' ? 'bonus' : 'extras']}</td></tr></table>`;
  // «Gratis» sits under the bonus name, so long names keep the row's width on a phone.
  const rows = items.map((item, index) => `<tr><td width="56" valign="middle" style="width:56px;padding:12px 0;${index ? `border-top:1px solid ${c.line};` : ''}">${thumb(item)}</td>
<td valign="middle" style="padding:12px 0;${index ? `border-top:1px solid ${c.line};` : ''}font-family:${FONT};font-size:15px;line-height:1.4;font-weight:${item.role === 'main' ? 800 : 600};color:${c.ink};overflow-wrap:anywhere;word-wrap:break-word">${escapeHtml(item.name)}${item.role === 'bonus' ? `<div style="margin-top:3px;font-size:11px;line-height:1.3;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${c.action}">${escapeHtml(copy.free)}</div>` : ''}</td></tr>`).join('');
  const pill = `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;border-collapse:separate"><tr><td bgcolor="${c.pill}" style="padding:6px 14px;border:1px solid ${c.pillLine};border-radius:99px;font-family:${FONT};font-size:11px;line-height:1;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:${c.heroText}">${escapeHtml(copy.eyebrow)}</td></tr></table>`;

  const html = buyerShell(look, {
    lang, subject, preheader, hero: true, note: footerNote(copy.note) + stop.html,
    rows: `${hero(c, { book: main ? cover(main.coverUrl ? { productName: main.name, title: '', url: '', coverUrl: main.coverUrl } : undefined, main.name, c, 150) : '', pill, title, greeting, intro: [intro, discount].filter(Boolean).join(' '), action: back('white') })}
<tr><td class="email-pad" bgcolor="${c.paper}" style="padding:34px 36px 34px;border:1px solid ${c.line};border-top:0;border-radius:0 0 24px 24px;overflow-wrap:anywhere;word-wrap:break-word">
${letter.html}${rows ? `${kicker(copy.summaryTitle, letter.summaryMargin)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;table-layout:fixed"><col width="56"><col>${rows}</table>` : ''}
${url ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:26px"><tr><td>${back('solid')}</td></tr></table>` : ''}
${letter.after}
</td></tr>
${help ? `<tr><td>${support(help, labels, c)}</td></tr>` : ''}`,
  });

  const text = [
    title, '',
    ...(greeting ? [greeting] : []), ...(intro ? [intro, ''] : []),
    ...(discount ? [discount, ''] : []), ...letter.text,
    ...(items.length ? [copy.summaryTitle.toUpperCase(), ...items.map(item => `- ${item.name}${item.role === 'bonus' ? ` (${copy.free})` : ''}`), ''] : []),
    ...(url ? [`${copy.button}: ${url}`, ''] : []),
    ...(help ? [labels.supportTitle, `${labels.supportLink}: ${help}`, ''] : []),
    ...letter.ps, copy.note, ...stop.text,
  ].join('\n');
  return { to: data.to ? [data.to] : [], subject, html, text, headers: stop.headers };
}

// ---------------------------------------------------------------------------------------
// Amounts in minor units at send time, after applying the buyer's unlocked stage.
export type PostPurchaseOffer = {
  to: string; name: string; storeName: string; language?: string; presentation?: Presentation;
  product: { name: string; description: string; coverUrl?: string };
  price: { total: number; currency: string; original?: number };
  kind: 'spin' | 'won' | 'offer' | 'final'; percent: number; url: string; unsubscribe: Unsubscribe;
  step?: number; includesHelp?: boolean; copy?: RecoveryCopy;
};

export function postPurchaseEmail(data: PostPurchaseOffer): Message {
  const look = dress(data);
  const { c, store } = look;
  const lang = data.language && Object.hasOwn(RECOVERY_COPY, data.language) ? data.language : 'en';
  const copy = offerEmailCopy(lang) as Labels;
  const { product, percent } = data;
  const values = { producto: product.name, porcentaje: percent, tienda: store };
  const help = data.includesHelp || data.step === POST_HELP_STEP.step;
  const kind = help && data.kind === 'spin' ? 'offer' : data.kind;
  const step = emailStep('post', data.step);
  const fallback = step?.fallback;
  // When the final discount is off, use a distinct subject from the reminder.
  const reminder = step && 'unlockFinal' in step && step.unlockFinal && kind !== 'final';
  const subject = data.copy?.subject || (reminder ? (postLabels({}, lang) as Labels).offerDescription
    : purchaseText(copy, fallback ?? `${kind}Subject`, values).trim());
  const title = data.copy?.title || (fallback === 'help' ? product.name : subject);
  const intro = [help && copy.help, purchaseText(copy, `${kind}Text`, values)].filter(Boolean).join(' ');
  const name = data.name.trim();
  const greeting = name && !data.copy ? purchaseText(recoveryCopy(lang) as Labels, 'greeting', { nombre: name }).trim() : '';
  const letter = personalLetter(c, name, data.copy);
  const label = help ? (recoveryCopy(lang) as Labels).button : kind === 'spin' ? (wheelCopy(lang) as Labels).spin : copy.button;
  const url = safeUrl(data.url);
  const stop = promotionalFooter(c, lang, data.unsubscribe);
  const reason = purchaseText(copy, 'reason', values);
  const action = (variant: 'solid' | 'white') => (url ? button(url, `${escapeHtml(label)} &nbsp;&#8594;`, c, variant, 'lg') : '');
  const badge = kind === 'won' || kind === 'final' ? purchaseText(wheelCopy(lang) as Labels, 'off', values) : '';
  const amount = paidTotal(data.price);
  const previous = data.price.original ? buyerAmount(data.price.original, data.price.currency) : '';
  const price = `<p style="margin:18px 0 0;font-family:${FONT};line-height:1.4;color:${c.heroText}">
${previous ? `<del style="display:inline-block;margin:0 10px 0 0;color:${c.heroSoftText};font-size:18px;text-decoration:line-through">${escapeHtml(previous)}</del>` : ''}<strong style="display:inline-block;font-size:26px;font-weight:900">${escapeHtml(amount)}</strong></p>`;
  const pill = badge ? `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto;border-collapse:separate"><tr><td bgcolor="${c.pill}" style="padding:8px 16px;border:1px solid ${c.pillLine};border-radius:99px;font-family:${FONT};font-size:14px;line-height:1;font-weight:900;color:${c.heroText}">${escapeHtml(badge)}</td></tr></table>` : '';
  const html = buyerShell(look, {
    lang, subject, preheader: `${amount} · ${intro}`, hero: true,
    note: footerNote(reason) + stop.html,
    rows: `${hero(c, { book: cover({ productName: product.name, title: '', url: '', coverUrl: product.coverUrl }, product.name, c, 150), pill, title, greeting, intro, price, action: action('white') })}
<tr><td class="email-pad" bgcolor="${c.paper}" style="padding:34px 36px;border:1px solid ${c.line};border-top:0;border-radius:0 0 24px 24px;overflow-wrap:anywhere;word-wrap:break-word">
${letter.html}<p style="margin:0;font-family:${FONT};font-size:20px;line-height:1.3;font-weight:850;color:${c.ink}">${escapeHtml(product.name)}</p>
${product.description ? `<p style="margin:10px 0 0;font-family:${FONT};font-size:16px;line-height:1.7;color:${c.ink}">${escapeHtml(product.description).replace(/\r?\n/g, '<br>')}</p>` : ''}
<p style="margin:18px 0 0;font-family:${FONT};font-size:22px;font-weight:900;color:${c.ink}">${escapeHtml(amount)}</p>
${url ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:16px"><tr><td>${action('solid')}</td></tr></table>` : ''}
${letter.after}
</td></tr>`,
  });
  const text = [
    title, '', ...(greeting ? [greeting] : []), intro, previous ? `${previous} → ${amount}` : amount, '', ...letter.text,
    product.name, ...(product.description ? [product.description] : []), '',
    ...(url ? [`${label}: ${url}`, ''] : []), ...letter.ps, reason, ...stop.text,
  ].join('\n');
  return { to: data.to ? [data.to] : [], subject, html, text, headers: stop.headers };
}

// ---------------------------------------------------------------------------------------
// Review alert, for the admins: Stripe charged something the order does not explain, and the
// links were not delivered. A plain card in the default color; amounts show their ISO code.

export function reviewEmail(data: EmailContext): Message {
  const c = palette();
  const charged = data.charged ? formatMoney(data.charged.amount, data.charged.currency) : 'un importe desconocido';
  const expected = formatMoney(data.total, data.currency);
  const buyer = data.buyer?.email || 'sin email';
  const reason = {
    cart: `Stripe cobró ${charged} por una versión del carrito distinta a la registrada. Verificá qué productos se pagaron.`,
    amount: `Stripe cobró ${charged}, pero la orden era de ${expected}.`,
    duplicate: data.fromApp
      ? `Stripe cobró ${charged} por una compra desde la app de un producto que este comprador ya tenía o ya había pagado en otra orden.`
      : `Stripe cobró ${charged} por una oferta post-compra que este comprador ya había pagado en otra orden.`,
    late: `Stripe cobró ${charged} por una orden que ya figuraba vencida o rechazada.`,
  };
  const lines = [
    reason[data.reviewReason] ?? reason.amount,
    `Comprador: ${buyer}. Pago: ${data.paymentIntentId || 'sin identificador'}.`,
    'No se entregaron los links. Revisá el pago en Stripe: reembolsalo o entregá la compra a mano.',
  ];
  const subject = `Revisar cobro en ${data.storeName || 'tu mercado'}`;
  const html = shell({
    lang: 'es', title: subject, preheader: lines[0], background: c.alertCanvas, ink: c.ink, font: 'Arial,Helvetica,sans-serif', padding: '40px 16px', lightOnly: false,
    css: '.email-shell{padding:16px 8px!important}.email-pad{padding:24px 20px!important}.email-title{font-size:28px!important;line-height:1.2!important}',
    content: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${c.paper}" style="width:100%;max-width:600px;border:1px solid ${c.alertLine};border-top:8px solid ${c.accent};border-radius:16px;border-spacing:0;table-layout:fixed">
<tr><td class="email-pad" bgcolor="${c.alertSoft}" style="padding:32px;border-bottom:1px solid ${c.alertLine};border-radius:8px 8px 0 0;overflow-wrap:anywhere;word-wrap:break-word">
<p style="margin:0 0 16px;font-size:12px;line-height:1.6;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:${c.action}">Revisión de pago</p>
<h1 class="email-title" style="margin:0;font-size:32px;line-height:1.2;letter-spacing:-0.6px;color:${c.ink}">${escapeHtml(subject)}</h1>
</td></tr><tr><td class="email-pad" style="padding:32px;overflow-wrap:anywhere;word-wrap:break-word">${lines.map(line => `<p style="font-size:15px;line-height:1.7;margin:0 0 16px">${escapeHtml(line)}</p>`).join('')}</td></tr></table>`,
  });
  return { to: adminEmails(), subject, html, text: lines.join('\n') };
}
