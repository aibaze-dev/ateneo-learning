import { browsers, deviceTypes, operatingSystems } from '../shared/platform.js';
import { POST_OPTION_FIELDS, POPUP_OPTION_FIELDS } from '../shared/purchase-copy.js';
import { CHECKOUT_VERSION, CHECKOUT_FIXED, CHECKOUT_BOOST_NUMBERS, CHECKOUT_FLAGS } from '../shared/checkout-copy.js';
import { ATTRIBUTION_FIELDS } from '../shared/attribution.js';
import { COLOR_ROLES } from '../shared/purchase-theme.js';
import { CART_STEPS, POST_STEPS, POST_HELP_STEP } from '../shared/email-calendar.js';
import { PAYMENT_LOCALES, STORE_LANGUAGE_CODES } from '../shared/languages.js';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const metaBrowser = v.object({ fbp: v.optional(v.string()), fbc: v.optional(v.string()) });
export const metaContext = v.object({
  userAgent: v.string(), ip: v.optional(v.string()), url: v.string(), browser: metaBrowser,
});

const category = <T extends string>(values: readonly T[]) => v.optional(v.union(...values.map(value => v.literal(value))));
export const platform = {
  deviceType: category(deviceTypes),
  operatingSystem: category(operatingSystems),
  browser: category(browsers),
};

// Where a visit or a sale started: the quiz, the custom landing or the checkout alone.
export const saleOrigin = v.union(v.literal('quiz'), v.literal('custom'), v.literal('direct'));
// What leads to the checkout in a market: its quiz or its custom landing (pasted HTML).
export const landingKind = v.union(v.literal('quiz'), v.literal('custom'));
export const presencePage = v.union(v.literal('landing'), v.literal('checkout'), v.literal('offer'), v.literal('thanks'));
// The pages whose views are counted (pageViews): the entrance of a market and its checkout.
export const viewPage = v.union(v.literal('landing'), v.literal('checkout'));
// A store's switch: 'active' sells once it lacks nothing, 'draft' is off the air (lib/sale.ts isSelling).
export const storeStatus = v.union(v.literal('draft'), v.literal('active'));
// 'app': a web app hosted elsewhere; its only deliverable is the link to it, the same in
// every language, and the app checks access itself through POST /api/orders/paid-exists.
export const productType = v.union(v.literal('e-book'), v.literal('app'));
// A support conversation: waiting for the store, or resolved.
export const requestStatus = v.union(v.literal('open'), v.literal('closed'));

// How one pass of the Meta spend import went (convex/ad_spend.ts).
export const adRun = {
  kind: v.union(v.literal('recent'), v.literal('daily')),
  at: v.number(),
  manual: v.boolean(),
  synced: v.number(),
  accounts: v.number(),
  requests: v.number(),
  usage: v.number(),
  errors: v.array(v.string()),
};

// Campaign parameters of the ad link (UTM and Meta IDs). Always stored through cleanAttribution.
export const attribution = v.object(Object.fromEntries(ATTRIBUTION_FIELDS.map(field => [field, v.optional(v.string())])));

export const deliverable = v.object({ title: v.string(), url: v.string(), kind: v.optional(v.union(v.literal('file'), v.literal('link'))) });

const optionalFlags = (fields: Record<string, unknown>) => v.optional(v.object(Object.fromEntries(Object.keys(fields).map(key => [key, v.optional(v.boolean())]))));
export const storeLanguage = v.union(...STORE_LANGUAGE_CODES.map(code => v.literal(code)));
const perStoreLanguage = <T>(value: T) => Object.fromEntries(STORE_LANGUAGE_CODES.map(code => [code, value])) as Record<(typeof STORE_LANGUAGE_CODES)[number], T>;
// As saved on the product. `source`: the original a text was translated from, kept only for
// the texts the translator wrote. While it matches the product's original the translation is
// current; once the original changes it is pending again. A text without it is the seller's.
// `details` is retired: a product had a short and a long description, and it held the long one
// in each language. A product saved then may still carry it; nothing reads it and saves drop it.
const translatedFields = { name: v.optional(v.string()), description: v.optional(v.string()), details: v.optional(v.string()) };
const savedProductText = v.object({ ...translatedFields, source: v.optional(v.object(translatedFields)) });
export const productTexts = v.object(perStoreLanguage(v.optional(savedProductText)));
// The cover in the languages other than the offer's. One without an entry shows `coverUrl`.
export const productCovers = v.object(perStoreLanguage(v.optional(v.string())));
// What the buyer of an e-book receives, per language: its file in that language.
export const productFiles = v.array(v.object({ language: storeLanguage, deliverables: v.array(deliverable) }));
export const paymentLocale = v.union(...PAYMENT_LOCALES.map(code => v.literal(code)));
// The checkout of an offer, as its seller sets it (shared/checkout-content.js): the options of
// /checkout, /post-purchase and their popups, the color that paints them, the post-purchase offer's own
// content, and the guarantee and the brand they show. The fixed texts of those pages are not
// saved: they follow the language of each market.
export const checkoutContent = v.object({
  version: v.optional(v.literal(CHECKOUT_VERSION)),
  checkout: v.optional(v.object({
    ...Object.fromEntries(Object.keys({ ...CHECKOUT_FLAGS, ...CHECKOUT_FIXED }).map(key => [key, v.optional(v.boolean())])),
    ...Object.fromEntries(Object.keys(CHECKOUT_BOOST_NUMBERS).map(key => [key, v.optional(v.number())])),
    urgencyColor: v.optional(v.string()),
  })),
  postOptions: optionalFlags(POST_OPTION_FIELDS),
  popupOptions: optionalFlags(POPUP_OPTION_FIELDS),
  // One hex per category of color (shared/purchase-theme.js COLOR_ROLES). An empty main color is
  // the default one; any other left out follows the main color.
  purchaseStyle: v.optional(v.object(Object.fromEntries(COLOR_ROLES.map(role => [role, v.optional(v.string())])))),
  postPurchaseBenefits: v.optional(v.object({
    enabled: v.optional(v.boolean()), title: v.string(), subtitle: v.optional(v.string()),
    items: v.array(v.object({ title: v.string(), description: v.string(), icon: v.string() })),
  })),
  postPurchaseVideo: v.optional(v.object({
    enabled: v.boolean(), title: v.string(), url: v.string(),
    format: v.optional(v.union(v.literal('auto'), v.literal('reel'), v.literal('landscape'))),
  })),
  guarantee: v.optional(v.object({ mode: v.optional(v.literal('lifetime')), enabled: v.optional(v.boolean()), text: v.string(), days: v.optional(v.number()) })),
  footer: v.optional(v.object({ brandName: v.string(), termsUrl: v.string(), privacyUrl: v.string(), refundUrl: v.optional(v.string()), statementDescriptor: v.optional(v.string()) })),
});

// What a store charges for one product of its offer, in the base currency (minor unit, cents
// for USD). `price` is what is charged (main product, extras, post-purchase); bonuses have none.
// `reference` is the regular price shown struck through, or the value of a free bonus.
export const storePrice = v.object({ productId: v.id('products'), price: v.optional(v.number()), reference: v.optional(v.number()) });

// The post-purchase product is the offer's product with that role; each store prices it.
export const offerPostPurchase = v.object({
  enabled: v.boolean(),
  // Discount offered when the buyer declines this offer. Absent or 0: no downsell.
  downsellPercent: v.optional(v.number()),
});

// The main product with its bonuses and without extras, at a discount, offered when the
// visitor tries to go back. The texts of its popup and its page are fixed: every market reads
// them in its language (shared/locales, `backPopup`).
export const offerDownsell = v.object({
  enabled: v.boolean(),
  percent: v.number(),
  // Optional VSL on the offer page. Empty or absent: no video.
  videoUrl: v.optional(v.string()),
});
// Retired: an offer saved its popup texts with the discount until every market started reading
// them from its language. Nothing reads them and saving the downsell drops them. The table still
// accepts the offers saved with them, and offers.update a panel that still sends them.
export const savedDownsell = v.object({
  ...offerDownsell.fields,
  ...Object.fromEntries(['modalTitle', 'modalSubtitle', 'acceptText', 'declineText', 'pageTitle', 'pageSubtitle'].map(key => [key, v.optional(v.string())])),
});


// failed: a delayed payment method (ACH, SEPA…) was declined after checkout.
// needs_review: Stripe charged an amount or currency that differs from the order.
export const paymentStatus = v.union(
  v.literal('pending'), v.literal('paid'), v.literal('expired'), v.literal('refunded'),
  v.literal('failed'), v.literal('needs_review'), v.literal('lost'),
);

// Browser observations are never proof of a charge or a rejection.
export const paymentObservation = v.union(
  v.literal('email'), v.literal('name'), v.literal('contact'), v.literal('incomplete'), v.literal('payment_data'),
  v.literal('confirm'), v.literal('decline_reported'), v.literal('unconfirmed'), v.literal('interrupted'),
  v.literal('wallet_unfinished'),
);
export const stripeFailure = v.union(v.literal('card_declined'), v.literal('declined'), v.literal('failed'));

export const emailFlow = v.union(v.literal('cart'), v.literal('post'));
export const resendState = v.union(v.literal('resend_bounce'), v.literal('resend_complaint'), v.literal('resend_suppressed'), v.literal('removed'));
export const emailId = v.union(v.id('recoveryEmails'), v.id('postPurchaseEmails'));
export const emailDestination = v.union(v.literal('checkout'), v.literal('offer'), v.literal('post'));
export const recoveryStep = v.union(...CART_STEPS.map(({ step }) => v.literal(step)));
export const postPurchaseStep = v.union(...[...POST_STEPS, POST_HELP_STEP].map(({ step }) => v.literal(step)));
const emailStep = v.union(recoveryStep, postPurchaseStep);
export const emailCredit = v.object({
  kind: v.union(v.literal('attributed'), v.literal('assisted')),
  flow: emailFlow, emailId, step: emailStep,
  // The click (attributed) or accepted send (assisted) that explains the payment.
  at: v.number(),
});
// Safe to show in the panel. Never persist provider messages or request data.
export const briefFailure = v.union(
  v.literal('missingKey'), v.literal('authentication'), v.literal('noText'), v.literal('request'),
  v.literal('timeout'), v.literal('refusal'), v.literal('incomplete'), v.literal('invalidResponse'),
  v.literal('wrongLanguage'), v.literal('noQuotes'), v.literal('rejectedQuotes'), v.literal('unexpected'),
  v.literal('unusable'), // Legacy failures without a specific validation reason.
);
export const briefRejections = v.object({
  tooLong: v.number(), notLiteral: v.number(), unsafe: v.number(), numbers: v.number(),
});
export const landingSummary = v.object({
  audience: v.string(), goal: v.string(), problems: v.array(v.string()), benefits: v.array(v.string()),
  differentiators: v.array(v.string()), objections: v.array(v.string()), tone: v.string(),
});
export const recoveryCopy = v.object({ subject: v.string(), title: v.string(), intro: v.string(), focusTitle: v.string(), focus: v.array(v.string()), ps: v.string() });
export const copiesByStep = v.record(v.string(), v.union(recoveryCopy, v.null()));

export const emailStatus = v.union(v.literal('pending'), v.literal('sent'), v.literal('failed'), v.literal('skipped'));
const mailboxVerdict = v.union(v.literal('confirmed'), v.literal('emailit_invalid'), v.literal('emailit_disabled'));
export const verificationResult = v.union(mailboxVerdict, v.literal('uncertain'), v.literal('unavailable'), v.literal('no_credit'));
// How the sending of one email stands, on the row it belongs to (lib/email_delivery.ts).
// `error`: why it failed or was left out.
export const emailDelivery = v.object({ status: emailStatus, attempts: v.number(), updatedAt: v.number(), error: v.optional(v.string()) });

// Both existing email tables keep their own delivery record. A send is accepted once
// Resend acknowledges it. The return token is private and separate from the reporting ID.
const commercialEmail = {
  delivery: emailDelivery,
  dueAt: v.optional(v.number()),
  sentAt: v.optional(v.number()),
  messageId: v.optional(v.string()),
  destination: v.optional(emailDestination),
  returnToken: v.optional(v.string()),
  expiresAt: v.optional(v.number()),
  // The selected copy survives retries. A null entry in a batch uses the localized template.
  copy: v.optional(v.union(v.literal('fixed'), recoveryCopy)),
  copiesByStep: v.optional(copiesByStep),
  promoCopiesByStep: v.optional(copiesByStep),
  contentKey: v.optional(v.string()),
};

export const itemRole = v.union(
  v.literal('main'), v.literal('bonus'), v.literal('upsell'), v.literal('post_purchase'),
);

const orderItems = v.array(v.object({ productId: v.id('products'), name: v.string(), role: itemRole, price: v.number() }));
const orderDeliveries = v.array(v.object({ productName: v.string(), title: v.string(), url: v.string() }));
const orderBase = v.optional(v.object({ amount: v.number(), currency: v.string(), rate: v.number() }));
export default defineSchema({
  // The day's exchange rates from the base currency to every other (Frankfurter, middle rates),
  // in one row a daily cron replaces: a visitor elsewhere is shown and charged the store's prices
  // at them, in their own currency. `chargeable` are the currencies Stripe says this account can
  // charge in; without that list nobody is charged in another currency.
  fxRates: defineTable({ base: v.string(), date: v.string(), rates: v.record(v.string(), v.number()), fetchedAt: v.number(), chargeable: v.optional(v.array(v.string())) }),
  // Minimal view history. _creationTime is the server timestamp; no UA.
  // `attribution` is the campaign of the ad link, when the visit came from one.
  // `ip` is the visitor's address as Convex saw it, kept to look up city/region later.
  // `ipHash` stays the store-scoped identity used for unique counts and rate limits.
  pageViews: defineTable({
    ...platform,
    storeId: v.id('stores'),
    page: viewPage,
    origin: v.optional(saleOrigin),
    day: v.string(),
    ipHash: v.optional(v.string()),
    ip: v.optional(v.string()),
    eventId: v.string(),
    attribution: v.optional(attribution),
  }).index('by_store', ['storeId']).index('by_store_day', ['storeId', 'day'])
    .index('by_store_event', ['storeId', 'eventId'])
    .index('by_store_ip', ['storeId', 'ipHash']),

  // What is sold once, in every market: the products with their roles, the discounts and the
  // pixels. Each store of the offer sells it in one language.
  offers: defineTable({
    name: v.string(),
    // The language the checkout, the downsell and the product texts are written in: the one of
    // the offer's original market.
    sourceLanguage: storeLanguage,
    postPurchase: offerPostPurchase,
    downsell: v.optional(savedDownsell),
    tracking: v.object({ metaPixelIds: v.array(v.string()) }),
    // The folder of this offer in the seller's own project, where the agent that imports its
    // products reads them from (shared/product-import.js). Only the prompt uses it.
    importFolder: v.optional(v.string()),
    // The checkout of the offer: what is being edited and what buyers see, in the offer's language.
    purchaseDraft: v.optional(checkoutContent),
    purchasePublished: v.optional(checkoutContent),
  }),

  // A product belongs to one offer and has one role in it.
  products: defineTable({
    offerId: v.id('offers'),
    type: productType,
    role: itemRole,
    // Order inside its role (bonuses and extras).
    position: v.number(),
    // Name and description in the offer's language; `texts` holds them in the other languages.
    name: v.string(),
    description: v.string(),
    texts: v.optional(productTexts),
    // Kept only while a replacement translation is incomplete.
    previousTexts: v.optional(v.record(v.string(), v.object({ name: v.string(), description: v.string(), coverUrl: v.string() }))),
    // A new bonus is added to an already live bundle only once its translation is ready.
    pendingBonusStores: v.optional(v.array(v.id('stores'))),
    // Retired with `details`: nothing reads it and saving the product drops it.
    shortDescription: v.optional(v.string()),
    featured: v.optional(v.boolean()),
    // The cover in the offer's language; `covers` holds the ones of the other languages.
    coverUrl: v.string(),
    covers: v.optional(productCovers),
    // E-book: what the buyer receives, one list per language the offer sells in.
    files: v.optional(productFiles),
    appUrl: v.optional(v.string()),
  }).index('by_offer', ['offerId']),

  // Meta Ads totals since the store started, typed by an admin from Ads Manager. One row for the
  // whole store (campaign '') and one per campaign, keyed like groupSources(rows, 'campaign').
  // Only "Todo el historial" uses them, and only for a market without campaigns imported from
  // Meta (adCampaigns): the imported spend replaces them. Spend is in the minor unit of its currency.
  adTotals: defineTable({
    storeId: v.id('stores'),
    campaign: v.string(),
    spend: v.optional(v.object({ amount: v.number(), currency: v.string() })),
    impressions: v.optional(v.number()),
    clicks: v.optional(v.number()),
    updatedAt: v.number(),
  }).index('by_store_campaign', ['storeId', 'campaign']),

  // Ad spend imported from Meta (convex/ad_spend.ts), in cents of the base currency. An ad
  // account of another currency is not Ateneo's and is never imported.
  // A business portfolio Meta turned down, or whose quota was running out, in its last runs:
  // how many in a row and until when the scheduled sync leaves it alone. No row otherwise.
  adPortfolios: defineTable({
    label: v.string(),
    failures: v.number(),
    retryAt: v.number(),
  }).index('by_label', ['label']),
  // How the last pass of each kind went: the one of every half hour, or asked for by hand
  // (`recent`), and the daily one over the days Meta may still correct (`daily`). One row per
  // kind, replaced by the next pass: it is the current state, not a history.
  adRuns: defineTable(adRun).index('by_kind', ['kind']),
  // One row per ad account each configured token sees. `visible`: the token still sees it.
  // `closedAt`: given up by hand after it stopped being visible; from then on it counts as
  // covered with no spend. `backfill`: the earliest account day imported so far, while the
  // first import is still walking back to `firstDay`; absent once it got there.
  adAccounts: defineTable({
    accountId: v.string(),
    portfolio: v.string(),
    name: v.string(),
    currency: v.string(),
    timeZone: v.string(),
    visible: v.boolean(),
    closedAt: v.optional(v.number()),
    syncedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    errorAt: v.optional(v.number()),
    firstDay: v.optional(v.string()),
    backfill: v.optional(v.string()),
    backfillAt: v.optional(v.number()),
  }).index('by_account', ['accountId']),
  // One row per Meta campaign, with its totals since it started. `cleanName` is its name as an
  // ad link would carry it (cleanAttribution): in the reports of its market, the visits that
  // only carry that name are its own (shared/attribution.js). `storeId` is the market the
  // seller chose for it; without one its spend counts for no market. `excluded`: the seller
  // said it does not apply, so it counts nowhere, not even for Ateneo as a whole.
  // `unidentified`: what an ad account spent in campaigns Meta did not list.
  adCampaigns: defineTable({
    accountId: v.string(),
    campaignId: v.string(),
    name: v.string(),
    cleanName: v.string(),
    unidentified: v.optional(v.boolean()),
    storeId: v.optional(v.id('stores')),
    excluded: v.optional(v.boolean()),
    spend: v.number(),
    impressions: v.number(),
    clicks: v.number(),
  }).index('by_campaign', ['campaignId']).index('by_store', ['storeId']),
  // A campaign's spend in one clock hour of its ad account, or in one whole account day
  // (`span: 'day'`) before the 13 months Meta keeps hours for. `start` is the instant it
  // begins; `day` is the account's date, the unit an import replaces.
  adSpend: defineTable({
    accountId: v.string(),
    campaignId: v.string(),
    start: v.number(),
    span: v.union(v.literal('hour'), v.literal('day')),
    day: v.string(),
    spend: v.number(),
    impressions: v.number(),
    clicks: v.number(),
  }).index('by_campaign_start', ['campaignId', 'start']).index('by_account_day', ['accountId', 'day']),
  // The same spend added up by campaign and business day, written with its hours.
  adSpendDays: defineTable({
    campaignId: v.string(),
    day: v.string(),
    spend: v.number(),
    impressions: v.number(),
    clicks: v.number(),
  }).index('by_campaign_day', ['campaignId', 'day']),

  // A store sells one offer in one market: a language, at its own address and prices. An offer
  // has one store per language, and the language does not change afterwards. Its prices are in
  // the base currency (shared/currencies.js BASE_CURRENCY); a buyer elsewhere is shown and
  // charged them in their own, converted by us at the day's rate (shared/local-prices.js).
  stores: defineTable({
    offerId: v.id('offers'),
    language: storeLanguage,
    status: storeStatus,
    prices: v.array(storePrice),
    subdomain: v.optional(v.string()),
    // Keeps /checkout open while neither the landing nor the quiz is published.
    directCheckout: v.optional(v.boolean()),
    // The seller said this market runs no ad campaign: its ad spend is zero in every balance
    // instead of pending (ad_spend.ts setNoCampaigns). Giving it a campaign removes it.
    noCampaigns: v.optional(v.boolean()),
    productTranslationJob: v.optional(v.id('_scheduled_functions')),
  }).index('by_subdomain', ['subdomain']).index('by_offer', ['offerId']),

  // Each time a store changed what it charges for a product (stores.setPrices), to read later
  // against its sales. Nothing in the app reads it. `_creationTime` is when it changed; the
  // amounts are the store's, in the base currency. An absent price: the product was not sold in
  // that store before, or is not after. The struck-through reference is not a price and is not kept.
  priceChanges: defineTable({
    storeId: v.id('stores'),
    productId: v.id('products'),
    oldPrice: v.optional(v.number()),
    newPrice: v.optional(v.number()),
  }).index('by_store', ['storeId']),

  // What leads to the checkout of an offer in one of its markets (`language`): that market's quiz
  // and its custom landing (pasted HTML). One row of each kind per language.
  landings: defineTable({
    offerId: v.id('offers'),
    language: storeLanguage,
    kind: landingKind,
    publishedAt: v.optional(v.number()),
    quizDraft: v.optional(v.any()),
    publicationId: v.optional(v.id('quizPublications')),
    // Custom landing: the pasted HTML lives in customLandingHtml, so reading an offer's rows
    // never loads it. One document serves both while the draft is what is live.
    customDraftId: v.optional(v.id('customLandingHtml')),
    customPublicationId: v.optional(v.id('customLandingHtml')),
    landingBriefId: v.optional(v.id('landingBriefs')),
    // Only explicit publications and retries opt in. Existing rows stay silent.
    briefNoticeAt: v.optional(v.number()),
  }).index('by_offer', ['offerId']).index('by_brief_notice', ['briefNoticeAt']),

  // One immutable publication reference per market. The original HTML can disappear
  // on republish. Keep only the extracted text while analysis is pending.
  landingBriefs: defineTable({
    storeId: v.id('stores'),
    publicationId: v.id('customLandingHtml'),
    language: storeLanguage,
    fingerprint: v.string(),
    status: v.union(v.literal('pending'), v.literal('ready'), v.literal('failed')),
    failure: v.optional(briefFailure),
    diagnostic: v.optional(v.object({
      at: v.number(), characters: v.number(), truncated: v.optional(v.boolean()),
      httpStatus: v.optional(v.number()), rejected: v.optional(briefRejections),
    })),
    text: v.optional(v.string()),
    summary: v.optional(landingSummary),
  }).index('by_store_publication', ['storeId', 'publicationId'])
    .index('by_store_fingerprint', ['storeId', 'language', 'fingerprint']),

  // What an offer says in a language other than its own. Each entry replaces one text (or one
  // image, video or link) of the original, found by `key`, the hash of that original. A text
  // without an entry is shown as written and counts as pending. `manual`: the seller wrote it.
  translations: defineTable({
    offerId: v.id('offers'),
    language: storeLanguage,
    texts: v.array(v.object({ key: v.string(), text: v.string(), manual: v.optional(v.boolean()) })),
    media: v.array(v.object({ key: v.string(), url: v.string() })),
  }).index('by_offer_language', ['offerId', 'language']),

  // Items are a copy of what was sold; never rebuild a purchase from the current store.
  orders: defineTable({
    ...platform,
    storeLanguage: v.optional(storeLanguage),
    storeId: v.id('stores'),
    // The store's offer: an app sold in several markets finds its buyer in any of them.
    offerId: v.id('offers'),
    parentOrderId: v.optional(v.id('orders')),
    // Bought later from the offer's app (app_checkout.ts), on its own: a child of the first
    // purchase that is not an attempt at its post-purchase offer. Its `attemptId` is the pass
    // that opens its payment page.
    fromApp: v.optional(v.boolean()),
    attemptId: v.string(),
    quickCheckout: v.optional(v.boolean()),
    origin: v.optional(saleOrigin),
    quizSessionId: v.optional(v.id('quizSessions')),
    landingBriefId: v.optional(v.id('landingBriefs')),
    checkoutStartedAt: v.optional(v.number()),
    // Which attempt and email brought the visitor back. The ad stays in attribution.
    restoredFromOrderId: v.optional(v.id('orders')),
    returnEmailId: v.optional(emailId),
    // Campaign that brought the buyer, copied when the order is created. A post-purchase
    // order repeats its parent's.
    attribution: v.optional(attribution),
    // Sold at the store's downsell discount; the items hold the price actually charged.
    downsell: v.optional(v.boolean()),
    // The final discount offered after the downsell. Also has `downsell`.
    finalDownsell: v.optional(v.boolean()),
    // Legacy navigation hint only. Payment attribution is stored on the transaction.
    fromEmail: v.optional(v.boolean()),
    buyer: v.optional(v.object({ email: v.string(), name: v.string() })),
    // Normalized `buyer.email` (see lib/buyer_email.ts), always written together with `buyer`.
    buyerEmailKey: v.optional(v.string()),
    // Address of the browser that opened the checkout, kept to look up city/region later.
    // A post-purchase order repeats its parent's.
    ip: v.optional(v.string()),
    // Country the buyer was in (ISO 3166-1 alpha-2), as their browser found it out to choose the
    // currency (src/storefront/visitor-country.js). Absent when nobody could tell, and on orders
    // from before it was kept. A post-purchase order repeats its parent's.
    country: v.optional(v.string()),
    // When this failed checkout started the person's automatic recovery emails (recovery.ts).
    recoveryStartedAt: v.optional(v.number()),
    // Only enrolled when this sequence starts. Its decision outlives the address cache.
    recoveryVerification: v.optional(v.object({
      emailKey: v.string(),
      state: v.union(v.literal('ready'), v.literal('waiting'), verificationResult),
    })),
    // Binds payment help to the original contact while the session is editable.
    recoveryDecline: v.optional(v.object({ emailKey: v.string(), intentId: v.optional(v.string()) })),
    // Legacy count for carts without an explicit schedule. Absent meant two.
    recoverySteps: v.optional(v.number()),
    recoverySchedule: v.optional(v.array(v.object({ step: recoveryStep, dueAt: v.number() }))),
    // Progress and unlocked prices of the additional offer, kept on the paid parent.
    postViewedAt: v.optional(v.number()),
    postPaymentStartedAt: v.optional(v.number()),
    postSpunAt: v.optional(v.number()),
    postFinalAt: v.optional(v.number()),
    postEmailsStartedAt: v.optional(v.number()),
    postSchedule: v.optional(v.array(v.object({ step: postPurchaseStep, dueAt: v.number() }))),
    status: paymentStatus,
    // The currency the buyer is charged in: the store's or, for a buyer elsewhere, their own
    // (shared/local-prices.js). `total` and the prices of `items` are in it.
    currency: v.string(),
    // For an order in the buyer's currency: what it comes to in the store's, and the rate of the
    // day it was priced at. Rates are not kept, so only this tells it later.
    base: orderBase,
    total: v.number(),
    items: orderItems,
  }).index('by_attempt', ['attemptId']).index('by_parent', ['parentOrderId']).index('by_store', ['storeId']).index('by_quiz', ['quizSessionId'])
    .index('by_store_status_email', ['storeId', 'status', 'buyerEmailKey']).index('by_store_recovery', ['storeId', 'recoveryStartedAt'])
    .index('by_store_checkout', ['storeId', 'checkoutStartedAt'])
    .index('by_store_post', ['storeId', 'postEmailsStartedAt'])
    .index('by_offer_status_email', ['offerId', 'status', 'buyerEmailKey']),

  // Shown in the panel as "Cobros y entregas". Deliveries are only exposed once paid.
  transactions: defineTable({
    orderId: v.id('orders'),
    storeId: v.optional(v.id('stores')),
    livemode: v.optional(v.boolean()),
    emailCredit: v.optional(emailCredit),
    // Cumulative amount in the original currency, in the same units as amount.
    refundedAmount: v.optional(v.number()),
    disputeLoss: v.optional(v.number()),
    accessGrantedAt: v.optional(v.number()),
    status: paymentStatus,
    amount: v.number(),
    currency: v.string(),
    paymentAttempts: v.optional(v.array(v.object({ id: v.string(), at: v.number(), kind: paymentObservation }))),
    stripeFailures: v.optional(v.array(v.object({ at: v.number(), kind: stripeFailure }))),
    stripeCheckoutSessionId: v.optional(v.string()),
    // When Stripe closes that session (ms). Missing on sessions created before it was set (24 h).
    stripeSessionExpiresAt: v.optional(v.number()),
    stripePaymentIntentId: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    // Signed Stripe event time that opens the one-click post-purchase window. paidAt remains the processing time.
    stripePaidEventAt: v.optional(v.number()),
    cardVisit: v.optional(v.string()),
    // Held only by the browser that opened this attempt, including a lost first response.
    cardRetryKey: v.optional(v.string()),
    cardConsent: v.optional(v.object({ granted: v.boolean(), version: v.string(), at: v.number() })),
    quickConfirmAt: v.optional(v.number()),
    // Recipients at checkout. A later edit can remove a destination but never add one.
    checkoutPixels: v.optional(v.array(v.string())),
    checkoutCapiPixels: v.optional(v.array(v.string())),
    // Browser dispatch is reserved briefly, then confirmed separately for each pixel.
    pixelReservation: v.optional(v.object({ id: v.string(), until: v.number(), ids: v.array(v.string()) })),
    pixelSentTo: v.optional(v.array(v.string())),
    pixelClaimedAt: v.optional(v.number()),
    // Present only on checkouts with an explicitly configured server connection.
    metaContext: v.optional(metaContext),
    metaSentTo: v.optional(v.array(v.string())),
    // What Stripe actually charged when it did not match the order (status needs_review).
    charged: v.optional(v.object({ amount: v.number(), currency: v.string() })),
    // Why the charge is held: wrong cart or amount, a second purchase of the same post-purchase
    // offer, or a payment reported for an order that had already expired or failed.
    reviewReason: v.optional(v.union(v.literal('cart'), v.literal('amount'), v.literal('duplicate'), v.literal('late'))),
    // Bumped when a retry needs a new Stripe idempotency key (Stripe caches failures too).
    sessionAttempt: v.optional(v.number()),
    paymentLocale: v.optional(paymentLocale),
    // The address chosen immediately before confirmation, separate from an abandoned draft.
    deliveryEmail: v.optional(v.string()),
    // Delivery email to the buyer, or the review alert to the admins, sent through Resend.
    email: v.optional(emailDelivery),
    // The delivery email sent again by hand from the panel (redelivery.ts). Separate from
    // `email`, which belongs to the payment flow. `round` gives each one its own idempotency key.
    redelivery: v.optional(v.object({ ...emailDelivery.fields, round: v.number() })),
    deliveries: orderDeliveries,
    // A confirmed revision identifies the products even when different extras cost the same.
    cartRevision: v.optional(v.string()),
    pendingCart: v.optional(v.object({
      revision: v.string(), until: v.number(), total: v.number(), base: orderBase,
      items: orderItems, deliveries: orderDeliveries,
    })),
  }).index('by_order', ['orderId'])
    .index('by_store_paid', ['storeId', 'paidAt'])
    .index('by_email_credit', ['emailCredit.emailId'])
    .index('by_status_paid_at', ['status', 'paidAt'])
    .index('by_session', ['stripeCheckoutSessionId'])
    .index('by_payment_intent', ['stripePaymentIntentId']),

  // One row per storefront session. Rows from older clients represent checkout visits.
  checkoutPresence: defineTable({ storeId: v.id('stores'), sessionId: v.string(), seenAt: v.number(), page: v.optional(presencePage) })
    .index('by_store_session', ['storeId', 'sessionId'])
    .index('by_store_seen', ['storeId', 'seenAt'])
    .index('by_seen', ['seenAt']),

  // Files uploaded from the panel or by the product import, by the address products save.
  // Storage deletes by id only: this is how a file a product stops using is found again
  // (lib/stored_files.ts). A file uploaded before this table existed has no row and stays.
  storedFiles: defineTable({ url: v.string(), storageId: v.id('_storage') }).index('by_url', ['url']),

  customLandingHtml: defineTable({ offerId: v.id('offers'), landingId: v.id('landings'), html: v.string() }).index('by_offer', ['offerId']),
  quizPublications: defineTable({ offerId: v.id('offers'), landingId: v.id('landings'), content: v.any() }).index('by_offer', ['offerId']).index('by_landing', ['landingId']),
  quizSessions: defineTable({
    storeId: v.id('stores'), landingId: v.id('landings'), publicationId: v.id('quizPublications'),
    ipHash:v.optional(v.string()), ip:v.optional(v.string()), attribution: v.optional(attribution), tokenHash: v.string(), revision: v.number(), lastCommand: v.string(), currentStep: v.union(v.string(), v.null()),
    stepEvents: v.optional(v.array(v.object({stepId:v.string(),at:v.number()}))), firstCompletedAt:v.optional(v.number()), contactCapturedAt:v.optional(v.number()),
    history: v.array(v.string()), answers: v.any(), calculations: v.any(), resultId: v.optional(v.string()),
    resultViewedAt: v.optional(v.union(v.number(), v.null())),
    contact: v.optional(v.any()), consent: v.optional(v.any()), completedAt: v.optional(v.number()), checkoutAt: v.optional(v.number()), updatedAt: v.number(),
  }).index('by_token', ['tokenHash']).index('by_store', ['storeId']).index('by_store_ip',['storeId','ipHash']),
  // Public support form (/soporte, linked from the purchase email). The email is what the
  // buyer typed, not verified: it is a way to find their order and reply, never a login.
  contactRequests: defineTable({
    acknowledgement: v.optional(emailDelivery),
    storeId: v.id('stores'),
    email: v.string(),
    message: v.string(),
    status: requestStatus,
    closedAt: v.optional(v.number()),
    // A paid order of this store bought with the same email, when there is one.
    orderId: v.optional(v.id('orders')),
    ipHash: v.optional(v.string()),
  }).index('by_store', ['storeId'])
    .index('by_store_status', ['storeId', 'status'])
    .index('by_store_email', ['storeId', 'email'])
    .index('by_store_ip', ['storeId', 'ipHash']),
  // The support chat after its first message (contactRequests.message): answers an admin writes
  // in the panel, also emailed to the buyer, and the buyer's own follow-ups from /soporte.
  contactReplies: defineTable({
    requestId: v.id('contactRequests'),
    storeId: v.id('stores'),
    message: v.string(),
    // Absent on the store's answers (every row written before the chat existed is one).
    from: v.optional(v.literal('buyer')),
    // The admin who answered, shown in the inbox. Never sent to the buyer. Absent on buyer rows.
    authorEmail: v.optional(v.string()),
    // The request is marked as resolved once this email is accepted by the provider.
    closeOnSent: v.optional(v.boolean()),
    // Delivery of a store answer by email. Absent on buyer rows. `round` counts the admin's
    // manual retries, so each one gets its own idempotency key on Resend.
    email: v.optional(v.object({ ...emailDelivery.fields, round: v.optional(v.number()) })),
  }).index('by_request', ['requestId']),
  // Recovery emails sent automatically to someone who typed their email in the
  // checkout and did not buy. `emailKey` is lib/buyer_email.ts's; `orderId` is the failed
  // order the email described. `round` gives each manual resend its own idempotency key.
  recoveryEmails: defineTable({
    storeId: v.id('stores'),
    emailKey: v.string(),
    to: v.string(),
    orderId: v.id('orders'),
    // Admin who sent it by hand, when the panel allowed it; absent on automatic emails.
    authorEmail: v.optional(v.string()),
    // The order that started the sequence can differ from the latest failed order above.
    sequence: v.optional(v.object({ orderId: v.id('orders'), step: recoveryStep })),
    continuationJob: v.optional(v.id('_scheduled_functions')),
    ...commercialEmail,
    advertisedPercent: v.optional(v.number()),
    // Legacy, positional copies. New batches are keyed by step above.
    copies: v.optional(v.array(v.union(recoveryCopy, v.null()))),
  }).index('by_store_email', ['storeId', 'emailKey']).index('by_store_delivery', ['storeId', 'delivery.status'])
    .index('by_sequence', ['sequence.orderId', 'sequence.step'])
    .index('by_token', ['returnToken'])
    .index('by_store_updated', ['storeId', 'delivery.updatedAt'])
    .index('by_skip_reason', ['storeId', 'delivery.status', 'delivery.error', 'delivery.updatedAt'])
    .index('by_store_email_sent', ['storeId', 'emailKey', 'sentAt']),
  // The emails to a buyer who did not take the post-purchase offer (post_purchase_emails.ts).
  // Also saved when one was left out, with the reason in `delivery`. Its id is the key of the
  // unsubscribe link.
  postPurchaseEmails: defineTable({
    storeId: v.id('stores'),
    // The first purchase.
    orderId: v.id('orders'),
    step: postPurchaseStep,
    to: v.string(),
    emailKey: v.optional(v.string()),
    // The abandoned child when helping with payment, including a combined send.
    attemptOrderId: v.optional(v.id('orders')),
    includesHelp: v.optional(v.boolean()),
    ...commercialEmail,
  }).index('by_order', ['orderId', 'step'])
    .index('by_order_sent', ['orderId', 'sentAt'])
    .index('by_store_delivery', ['storeId', 'delivery.status'])
    .index('by_token', ['returnToken'])
    .index('by_store_updated', ['storeId', 'delivery.updatedAt'])
    .index('by_skip_reason', ['storeId', 'delivery.status', 'delivery.error', 'delivery.updatedAt']),
  emailClicks: defineTable({
    flow: emailFlow, storeId: v.id('stores'), emailId, emailKey: v.string(), step: emailStep,
    parentOrderId: v.optional(v.id('orders')),
    clickedAt: v.number(), navigationId: v.string(), destination: emailDestination,
  }).index('by_email_navigation', ['emailId', 'navigationId'])
    .index('by_store_clicked', ['storeId', 'flow', 'clickedAt'])
    .index('by_recipient_clicked', ['storeId', 'flow', 'emailKey', 'parentOrderId', 'clickedAt']),
  // Who asked for no more promotional emails (`emailKey` is lib/buyer_email.ts's). It covers every
  // store: they all write from the same address. The purchase and support emails still go out.
  emailOptOuts: defineTable({ emailKey: v.string() }).index('by_email', ['emailKey']),
  // The document ID identifies one attempt. Only conclusive results survive completion.
  emailVerifications: defineTable({
    emailKey: v.string(), expiresAt: v.number(),
    waiting: v.array(v.id('recoveryEmails')), verdict: v.optional(mailboxVerdict),
  }).index('by_email', ['emailKey']),
  // A 402 applies to the whole verification workspace until the next UTC cycle.
  emailVerificationQuota: defineTable({ resumeAt: v.number() }),
  // One row per normalized address. A skipped send confirms a block but
  // doesn't date its cause. Keep removals so late events cannot undo them.
  resendSuppressions: defineTable({
    emailKey: v.string(),
    state: resendState,
    changedAt: v.number(), // Latest evidence from Resend, including skipped sends.
    reasonAt: v.optional(v.number()), // Latest bounce, complaint or removal.
  }).index('by_email', ['emailKey']),
  // One case per Stripe object. A bank inquiry can become a formal dispute.
  riskCases: defineTable({
    objectId: v.string(), live: v.boolean(), radar: v.boolean(), eventId: v.string(),
    acceptedByAteneoAt: v.optional(v.number()),
    chargeId: v.optional(v.string()), orderId: v.optional(v.id('orders')),
    amount: v.optional(v.number()), currency: v.optional(v.string()), dueAt: v.optional(v.number()),
    status: v.string(), outcome: v.string(), updatedAt: v.number(), unread: v.boolean(), manual: v.boolean(),
  }).index('by_object', ['live','objectId']).index('by_order', ['orderId'])
    .index('by_manual', ['manual','updatedAt']).index('by_unread', ['unread','updatedAt']),
  preventiveRefunds: defineTable({
    live: v.boolean(), chargeId: v.string(), caseId: v.id('riskCases'),
    amount: v.number(), prior: v.number(), refundId: v.optional(v.string()),
    state: v.union(v.literal('reserved'), v.literal('pending'), v.literal('succeeded'), v.literal('failed')),
    countedAt: v.number(),
  }).index('by_charge', ['live','chargeId']).index('by_state', ['live','state','countedAt']),
  refundControls: defineTable({
    live: v.boolean(), paused: v.boolean(), pausedAt: v.optional(v.number()),
    resumedAt: v.optional(v.number()), resumedBy: v.optional(v.string()),
  }).index('by_mode', ['live']),
  webhookEvents: defineTable({
    stripeEventId: v.string(),
    type: v.string(),
    // deferred: a refund that arrived before its payment; it is applied when the payment does.
    status: v.union(v.literal('processed'), v.literal('ignored'), v.literal('rejected'), v.literal('deferred')),
    paymentIntentId: v.optional(v.string()),
    refundedAmount: v.optional(v.number()),
  }).index('by_event', ['stripeEventId']).index('by_payment_intent', ['paymentIntentId']),
});
