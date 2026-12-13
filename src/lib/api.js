import { makeFunctionReference as ref } from 'convex/server';

// Function references by name, so the build does not depend on generated bindings.
export const api = {
  fx: { rates: ref('fx:rates') },
  media: { uploadUrl: ref('media:uploadUrl'), finalize: ref('media:finalize'), videoLibrary: ref('media:videoLibrary'), logoLibrary: ref('media:logoLibrary') },
  quizzes: Object.fromEntries(['get','save','publish','publicConfig','start','recover','saveAnswer','sessions','detail','remove','funnel','resultArrival','checkoutArrival','checkoutContact','imageUploadUrl','imageUrl'].map(name=>[name,ref(`quizzes:${name}`)])),
  quizWizard: {generate:ref('quiz_wizard:generate')},
  customLandings: { get: ref('custom_landings:get'), save: ref('custom_landings:save'), setColor: ref('custom_landings:setColor'), publish: ref('custom_landings:publish') },
  translations: { status: ref('translations:status'), list: ref('translations:list'), saveText: ref('translations:saveText'), setMedia: ref('translations:setMedia'), translatePending: ref('translations:translatePending') },
  quizImages: {generate:ref('quiz_images:generate')},
  analytics: { globalReport: ref('analytics:globalReport'), rollingActivity: ref('analytics:rollingActivity'), liveSessions: ref('analytics:liveSessions'), recordView: ref('analytics:recordView'), report: ref('analytics:report') },
  auth: { getCurrentUser: ref('auth:getCurrentUser') },
  access: { check: ref('access:check') },
  offers: { list: ref('offers:list'), get: ref('offers:get'), open: ref('offers:open'), checklist: ref('offers:checklist'), update: ref('offers:update'), remove: ref('offers:remove') },
  products: { list: ref('products:list'), create: ref('products:create'), update: ref('products:update'), setTexts: ref('products:setTexts'), reorder: ref('products:reorder'), remove: ref('products:remove') },
  stores: { list: ref('stores:list'), get: ref('stores:get'), sale: ref('stores:sale'), create: ref('stores:create'), setStatus: ref('stores:setStatus'), setPrices: ref('stores:setPrices'), remove: ref('stores:remove'), setSubdomain: ref('stores:setSubdomain'), setDirectCheckout: ref('stores:setDirectCheckout'), publishCheckoutTexts: ref('stores:publishCheckoutTexts') },
  landings: {checkoutPreview:ref('landings:checkoutPreview'),list:ref('landings:list'),unpublish:ref('landings:unpublish'), getForStore: ref('landings:getForStore'), preview: ref('landings:preview'), saveDraft: ref('landings:saveDraft'), savePurchaseDraft: ref('landings:savePurchaseDraft'), publish: ref('landings:publish') },
  landingWizard: { generate: ref('landing_wizard:generate'), importPrompt: ref('landing_wizard:importPrompt'), importJson: ref('landing_wizard:importJson') },
  adTotals: { list: ref('ad_totals:list'), save: ref('ad_totals:save') },
  orders: { list: ref('orders:list'), recentSales: ref('orders:recentSales') },
  recovery: { automation: ref('recovery:automation'), errorsByStore: ref('recovery:errorsByStore') },
  storefront: {getLanguage: ref('storefront:getLanguage'), previewDelivery: ref('storefront:previewDelivery'), getCheckout:ref('storefront:getCheckout'), getHome: ref('storefront:getHome'), getLanding: ref('storefront:getLanding'), getCustom: ref('storefront:getCustom'), getDelivery: ref('storefront:getDelivery'), returningPurchase: ref('storefront:returningPurchase'), heartbeat: ref('storefront:heartbeat') },
  checkout: { start: ref('checkout:start'), startPostPurchase: ref('checkout:startPostPurchase'), sessionStatus: ref('checkout:sessionStatus'), saveBuyerDraft: ref('checkout:saveBuyerDraft') },
  contactRequests: { page: ref('contact_requests:page'), create: ref('contact_requests:create'), list: ref('contact_requests:list'), counts: ref('contact_requests:counts'), openByStore: ref('contact_requests:openByStore'), setStatus: ref('contact_requests:setStatus'), canReply: ref('contact_requests:canReply'), reply: ref('contact_requests:reply'), thread: ref('contact_requests:thread'), send: ref('contact_requests:send'), retryEmail: ref('contact_requests:retryEmail') },
};
