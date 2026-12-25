import { makeFunctionReference as ref } from 'convex/server';

// Function references by name, so the build does not depend on generated bindings.
export const api = {
  fx: { rates: ref('fx:rates') },
  media: { uploadUrl: ref('media:uploadUrl'), finalize: ref('media:finalize'), videoLibrary: ref('media:videoLibrary'), logoLibrary: ref('media:logoLibrary') },
  quizzes: Object.fromEntries(['get','save','publish','createFromOriginal','publicConfig','start','recover','saveAnswer','sessions','detail','remove','funnel','resultArrival','checkoutArrival','checkoutContact'].map(name=>[name,ref(`quizzes:${name}`)])),
  quizWizard: {generate:ref('quiz_wizard:generate')},
  customLandings: {
    get: ref('custom_landings:get'), save: ref('custom_landings:save'), publish: ref('custom_landings:publish'),
    retryBrief: ref('custom_landings:retryBrief'), briefNotices: ref('custom_landings:briefNotices'), readBriefNotice: ref('custom_landings:readBriefNotice'),
  },
  translations: { status: ref('translations:status'), list: ref('translations:list'), saveText: ref('translations:saveText'), setMedia: ref('translations:setMedia'), translatePending: ref('translations:translatePending') },
  quizImages: {generate:ref('quiz_images:generate')},
  analytics: { offerBalance: ref('analytics:offerBalance'), offerDetail: ref('analytics:offerDetail'), rollingActivity: ref('analytics:rollingActivity'), liveSessions: ref('analytics:liveSessions'), recordView: ref('analytics:recordView'), report: ref('analytics:report') },
  auth: { getCurrentUser: ref('auth:getCurrentUser') },
  access: { check: ref('access:check') },
  offers: { list: ref('offers:list'), get: ref('offers:get'), open: ref('offers:open'), checklist: ref('offers:checklist'), update: ref('offers:update'), remove: ref('offers:remove') },
  products: { list: ref('products:list'), create: ref('products:create'), update: ref('products:update'), setTexts: ref('products:setTexts'), reorder: ref('products:reorder'), remove: ref('products:remove') },
  stores: { list: ref('stores:list'), get: ref('stores:get'), sale: ref('stores:sale'), create: ref('stores:create'), setStatus: ref('stores:setStatus'), setPrices: ref('stores:setPrices'), remove: ref('stores:remove'), setSubdomain: ref('stores:setSubdomain'), setDirectCheckout: ref('stores:setDirectCheckout') },
  landings: { list: ref('landings:list'), getForStore: ref('landings:getForStore'), unpublish: ref('landings:unpublish') },
  offerCheckout: { get: ref('offer_checkout:get'), saveDraft: ref('offer_checkout:saveDraft'), publish: ref('offer_checkout:publish'), preview: ref('offer_checkout:preview'), previewEmail: ref('offer_checkout:previewEmail') },
  adTotals: { list: ref('ad_totals:list'), save: ref('ad_totals:save'), saveOfferSpend: ref('ad_totals:saveOfferSpend') },
  disputes: { notices: ref('disputes:notices'), read: ref('disputes:read'), resume: ref('disputes:resume') },
  orders: { list: ref('orders:list'), recentSales: ref('orders:recentSales') },
  recovery: { page: ref('recovery_report:page'), detail: ref('recovery_report:detail'), errorsByStore: ref('recovery:errorsByStore') },
  storefront: {getLanguage: ref('storefront:getLanguage'), previewDelivery: ref('storefront:previewDelivery'), getCheckout:ref('storefront:getCheckout'), getHome: ref('storefront:getHome'), getDelivery: ref('storefront:getDelivery'), heartbeat: ref('storefront:heartbeat') },
  checkout: { start: ref('checkout:start'), resumeRedirect: ref('checkout:resumeRedirect'), updateExtras: ref('checkout:updateExtras'), startPostPurchase: ref('checkout:startPostPurchase'), sessionStatus: ref('checkout:sessionStatus'), saveBuyerDraft: ref('checkout:saveBuyerDraft'), setDeliveryEmail: ref('checkout:setDeliveryEmail'), recordPaymentActivity: ref('checkout:recordPaymentActivity') },
  meta: { updateBrowser: ref('meta:updateBrowser') },
  postPurchase: { viewed: ref('post_purchase:viewed'), finishPurchaseEvent: ref('post_purchase:finishPurchaseEvent'), spin: ref('post_purchase:spin'), claimPurchaseEvent: ref('post_purchase:claimPurchaseEvent') },
  emailReturns: { resolve: ref('email_returns:resolve'), click: ref('email_returns:click') },
  postPurchaseEmails: { unsubscribePage: ref('post_purchase_emails:unsubscribePage'), unsubscribe: ref('post_purchase_emails:unsubscribe') },
  contactRequests: { page: ref('contact_requests:page'), create: ref('contact_requests:create'), list: ref('contact_requests:list'), deliveries: ref('contact_requests:deliveries'), counts: ref('contact_requests:counts'), openByStore: ref('contact_requests:openByStore'), setStatus: ref('contact_requests:setStatus'), canReply: ref('contact_requests:canReply'), reply: ref('contact_requests:reply'), thread: ref('contact_requests:thread'), send: ref('contact_requests:send'), retryEmail: ref('contact_requests:retryEmail') },
};
