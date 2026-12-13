import { POST_LABEL_FIELDS, LANDING_EXIT_FIELDS, BACK_POPUP_FIELDS, POST_OPTIONAL_FIELDS, BACK_POPUP_OPTIONAL_FIELDS, LANDING_EXIT_OPTIONAL_FIELDS } from '../shared/purchase-copy.js';
import { checkoutOptions, CHECKOUT_BOOST_COLORS, CHECKOUT_BOOST_NUMBERS, CHECKOUT_FIELDS, isBoostColor, CHECKOUT_OPTIONAL_FIELDS } from '../shared/checkout-copy.js';
import { saveQuizDraft, publishQuiz, storeQuiz } from './lib/quiz_records';
import { forOffer, forStore, inStoreLanguage, landingType, offerRows, purchaseContent, resolveAddress, sourceStore, storedPurchase, takeDownSales } from './lib/landing_records';
import { translationOf } from './lib/localize';
import { withPurchase } from '../shared/purchase-content.js';
import { moveContent } from '../shared/locales/index.js';
import { PROMOTION_COPY, ACTIVITY_COPY, ACTIVITY_DEFAULTS, LANDING_LABEL_FIELDS, noticeRegion } from '../shared/landing-copy.js';
import { postPurchaseContent, videoSource } from '../shared/post-purchase.js';
import { v } from 'convex/values';
import { mutation, query } from './lib/functions';
import { resolveSale } from './lib/sale';
import { requireAdmin } from './lib/permissions';
import { buildLandingView, buildPostPurchaseView } from './lib/landing_view';
import { cleanText, cleanUrl, fail } from './lib/validation';
import { landingContent } from './schema';
import { CLASSIC_STORY } from '../shared/classic-design.js';

const TEMPLATES = ['classic'];
const landingKind = v.optional(v.union(v.literal('classic'), v.literal('quiz')));

// `language` is the one the content is written in. A text nobody rewrote is saved as its English
// default, whatever language the editor showed it in: saved content never depends on the language
// it was written under, and every screen shows that text in the store's (shared/locales/index.js).
export function cleanContent(content: typeof landingContent.type, language?: string) {
  return moveContent(cleanParts(content), language, 'en') as ReturnType<typeof cleanParts>;
}

function cleanParts(content: typeof landingContent.type) {
  const section = (value: { enabled?: boolean; subtitle?: string } | undefined) => ({
    enabled: value?.enabled ?? true,
    subtitle: cleanText(value?.subtitle ?? '', 'Subtítulo de sección', 400),
  });
  // Optional label, button and note of a section; an empty button falls back to the main one.
  const copy = (value: { eyebrow?: string; ctaText?: string; note?: string } | undefined, eyebrow = '') => ({
    eyebrow: cleanText(value?.eyebrow ?? eyebrow, 'Antetítulo de sección', 120),
    ctaText: cleanText(value?.ctaText ?? '', 'Texto del botón', 60),
    note: cleanText(value?.note ?? '', 'Nota de sección', 240),
  });
  const features = (items: Array<string | { title: string; description: string; icon: string }>, label: string, max = 12) => {
    if (items.length > max) fail(`${label}: usá hasta ${max} elementos.`);
    return items.map(item => {
      if (typeof item === 'string') return cleanText(item, label, 240);
      return {
        title: cleanText(item.title, `Título de ${label}`, 240, true),
        description: cleanText(item.description, `Descripción de ${label}`, 600),
        icon: cleanText(item.icon, 'Ícono', 32),
      };
    }).filter(Boolean);
  };
  if (content.faq.items.length > 20 || (content.socialProof?.items.length ?? 0) > 12) fail('Usá hasta 20 preguntas y 12 testimonios.');
  const accent = content.style.accentColor.trim();
  if (accent && !/^#[0-9a-fA-F]{6}$/.test(accent)) fail('Color de acento: usá un color hexadecimal, por ejemplo #f59e0b.');
  // Floating figures next to the hero photo; rows the form left empty are dropped.
  const heroChips = (content.hero.chips ?? []).filter(chip => chip.value.trim() || chip.label.trim());
  if (heroChips.length > 3) fail('Encabezado: usá hasta 3 datos flotantes.');
  // Optional colors of their own; empty means the piece follows the main color.
  const ownColor = (value: string | undefined, label: string) => {
    const color = (value ?? '').trim();
    if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) fail(`${label}: usá un color hexadecimal, por ejemplo #1d4ed8.`);
    return color;
  };
  const barColor = ownColor(content.promotion?.barColor, 'Color de la barra de oferta');
  const ctaColor = ownColor(content.hero.ctaColor, 'Color del botón del hero');
  const buttonColor = ownColor(content.style.buttonColor, 'Color de los botones');
  const checkoutColor = ownColor(content.purchaseStyle?.accentColor, 'Color del checkout');
  const days = content.guarantee.days;
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 365)) fail('Garantía: ingresá entre 1 y 365 días.');
  const endsAt = content.promotion?.endsAt;
  if (content.promotion?.enabled && content.promotion.timerMode === 'date' && endsAt === undefined) fail('Promoción: completá la fecha de vencimiento.');
  if (endsAt !== undefined && (!Number.isSafeInteger(endsAt) || endsAt < 0 || endsAt > 8_640_000_000_000_000)) fail('Promoción: ingresá una fecha válida.');
  const number = (value: number | undefined, label: string, max: number, integer = true) => {
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max || (integer && !Number.isInteger(value)))) fail(`${label}: ingresá un número entre 0 y ${max}.`);
    return value;
  };
  const rating = number(content.socialProof?.rating, 'Calificación', 5, false);
  const customers = number(content.socialProof?.customers, 'Clientes', 100000000);
  const satisfaction = number(content.socialProof?.satisfaction, 'Satisfacción', 100);
  const remainingSpots = number(content.promotion?.remainingSpots, 'Cupos', 1000000);
  const post = postPurchaseContent(content);
  // Validate legacy imports too. The buyer-facing copy is resolved independently.
  post.postPurchase = { ...post.postPurchase, ...content.postPurchase };
  const videoUrl = cleanUrl(post.postPurchaseVideo.url, 'Video post-compra');
  if (videoUrl && !videoSource(videoUrl)) fail('Video post-compra: subí un archivo MP4, WebM u OGV.');
  if (post.postPurchaseVideo.enabled && !videoUrl) fail('Video post-compra: subí un archivo para activar el VSL.');
  const storyHeading = (key: Exclude<keyof typeof CLASSIC_STORY, 'riskFree'>) => {
    const value = { ...CLASSIC_STORY[key], ...content[key] };
    return { ...section(value), eyebrow: cleanText(value.eyebrow, 'Antetítulo', 120), title: cleanText(value.title, 'Título de sección', 120) };
  };
  const storyImage = (key: 'transformation' | 'about' | 'showcase' | 'benefits') => ({
    imageUrl: cleanUrl(content[key]?.imageUrl ?? '', 'Imagen de sección'),
    imageAlt: cleanText(content[key]?.imageAlt ?? '', 'Descripción de imagen', 240),
  });
  if ((content.comparison?.items.length ?? 0) > 3) fail('Comparación: usá hasta 3 opciones.');
  if ((content.comparison?.items.filter(item => item.highlighted).length ?? 0) > 1) fail('Comparación: destacá una sola opción.');
  const chips = content.bonuses.chips ?? [];
  if (chips.length > 4) fail('Bonos: usá hasta 4 etiquetas.');
  // The kit and the showcase take the same optional video; the photo becomes its poster.
  const sectionVideo = (url: string | undefined, label: string) => {
    const clean = cleanUrl(url ?? '', label);
    if (clean && !videoSource(clean)) fail(`${label}: subí un archivo MP4, WebM u OGV.`);
    return clean;
  };
  const kitVideo = sectionVideo(content.benefits.videoUrl, 'Video del kit');
  const showcaseVideo = sectionVideo(content.showcase?.videoUrl, 'Video de qué viene adentro');
  const combo = { ...CLASSIC_STORY.combo, ...content.combo };
  // Opt-in blocks: each keeps exactly the fields its form edits.
  const action = (value: { ctaText?: string; note?: string }) => ({ ctaText: cleanText(value.ctaText ?? '', 'Texto del botón', 60), note: cleanText(value.note ?? '', 'Nota de sección', 240) });
  const highlights = { ...CLASSIC_STORY.highlights, ...content.highlights };
  const offerTimer = { ...CLASSIC_STORY.offerTimer, ...content.offerTimer };
  const bonusCards = { ...CLASSIC_STORY.bonusCards, ...content.bonusCards };
  const valueStack = { ...CLASSIC_STORY.valueStack, ...content.valueStack };
  const riskFree = { ...CLASSIC_STORY.riskFree, ...content.riskFree };
  if (highlights.items.length > 6) fail('Tarjetas destacadas: usá hasta 6 tarjetas.');
  if (valueStack.items.length > 6) fail('Resumen de valor: usá hasta 6 líneas adicionales.');
  // Errors name the screen: the landing and checkout exit popups share their field labels.
  const cleanLabels = (key: 'postLabels' | 'landingExit' | 'backPopup', fields: Record<string, { label: string }>, screen: string, optional: string[]) => Object.fromEntries(Object.entries(fields).filter(([name]) => content[key]?.[name] !== undefined).map(([name, field]) => [name, cleanText(content[key][name], `${screen} · ${field.label}`, 1200, !optional.includes(name))]));
  return {
    postLabels: cleanLabels('postLabels', POST_LABEL_FIELDS, 'Post-compra', POST_OPTIONAL_FIELDS), postOptions: content.postOptions ?? {},
    purchaseStyle: { accentColor: checkoutColor },
    landingExit: cleanLabels('landingExit', LANDING_EXIT_FIELDS, 'Salida de la landing', LANDING_EXIT_OPTIONAL_FIELDS), backPopup: cleanLabels('backPopup', BACK_POPUP_FIELDS, 'Volver atrás', BACK_POPUP_OPTIONAL_FIELDS), popupOptions: content.popupOptions ?? {},
    checkout: { ...content.checkout, ...Object.fromEntries(Object.entries(CHECKOUT_BOOST_NUMBERS).filter(([key]) => content.checkout?.[key] !== undefined).map(([key, field]) => {
      const value = number(content.checkout[key], `Checkout · ${field.label}`, field.max);
      if (value !== undefined && value < field.min) fail(`Checkout · ${field.label}: ingresá un número entre ${field.min} y ${field.max}.`);
      return [key, value];
    })), ...Object.fromEntries(Object.entries(CHECKOUT_BOOST_COLORS).filter(([key]) => content.checkout?.[key] !== undefined).map(([key, field]) => {
      const value = String(content.checkout[key]).trim();
      if (!isBoostColor(value)) fail(`Checkout · ${field.label}: elegí un color válido (#RRGGBB).`);
      return [key, value.toLowerCase()];
    })), ...Object.fromEntries(Object.entries(CHECKOUT_FIELDS).filter(([key]) => content.checkout?.[key] !== undefined).map(([key, field]) => [key, cleanText(content.checkout[key], `${field.group === 'exit' ? 'Salida del checkout' : 'Checkout'} · ${field.label}`, 600, !CHECKOUT_OPTIONAL_FIELDS.includes(key))])) },
    labels: Object.fromEntries(Object.entries(LANDING_LABEL_FIELDS).map(([key, field]) => [key, cleanText(content.labels?.[key] ?? field.value, field.label, 240)])),
    introduction: { ...storyHeading('introduction'), text: cleanText(content.introduction?.text ?? '', 'Introducción', 2400), badge: cleanText(content.introduction?.badge ?? '', 'Frase destacada', 120) },
    transformation: { ...storyHeading('transformation'), ...storyImage('transformation') },
    about: { ...storyHeading('about'), ...storyImage('about'), text: cleanText(content.about?.text ?? '', 'Quiénes somos', 2400), signature: cleanText(content.about?.signature ?? '', 'Firma del equipo', 120) },
    showcase: { ...storyHeading('showcase'), ...storyImage('showcase'), videoUrl: showcaseVideo },
    comparison: { ...storyHeading('comparison'), badge: cleanText(content.comparison?.badge ?? '', 'Etiqueta de la opción destacada', 60), ctaText: cleanText(content.comparison?.ctaText ?? '', 'Texto del botón', 60), items: (content.comparison?.items ?? []).map(item => ({ title: cleanText(item.title, 'Opción de comparación', 120, true), description: cleanText(item.description, 'Detalle de comparación', 600, true), highlighted: item.highlighted })) },
    highlights: { ...storyHeading('highlights'), items: (highlights.items as Array<{ title: string; description: string; icon: string; fact?: string }>).map(item => ({ title: cleanText(item.title, 'Título de la tarjeta', 120, true), description: cleanText(item.description, 'Texto de la tarjeta', 600), icon: cleanText(item.icon, 'Ícono', 32), fact: cleanText(item.fact ?? '', 'Dato de la tarjeta', 160) })) },
    offerTimer: { ...storyHeading('offerTimer'), ...action(offerTimer), badge: cleanText(offerTimer.badge, 'Etiqueta de la oferta', 60), priceNote: cleanText(offerTimer.priceNote, 'Línea bajo el precio', 120), text: cleanText(offerTimer.text, 'Aviso de la oferta', 400) },
    bonusCards: { ...storyHeading('bonusCards'), ...action(bonusCards) },
    valueStack: { ...storyHeading('valueStack'), ...action(valueStack), items: (valueStack.items as Array<{ title: string; description: string }>).map(item => ({ title: cleanText(item.title, 'Línea del resumen', 120, true), description: cleanText(item.description, 'Detalle de la línea', 240) })) },
    riskFree: { enabled: riskFree.enabled, title: cleanText(riskFree.title, 'Título del sello', 120), text: cleanText(riskFree.text, 'Texto del sello', 1200), imageUrl: cleanUrl(riskFree.imageUrl, 'Sello de garantía'), imageAlt: cleanText(riskFree.imageAlt, 'Descripción del sello', 240) },
    combo: { ...storyHeading('combo'), ...copy(combo, combo.eyebrow), upsellText: cleanText(combo.upsellText, 'Texto de extras', 120), allText: cleanText(combo.allText, 'Botón para sumar todo', 60) },
    postPurchase: {
      eyebrow: cleanText(post.postPurchase.eyebrow, 'Antetítulo post-compra', 120),
      title: cleanText(post.postPurchase.title, 'Título post-compra', 160),
      subtitle: cleanText(post.postPurchase.subtitle, 'Subtítulo post-compra', 400),
      description: cleanText(post.postPurchase.description, 'Descripción post-compra', 1200),
      ctaText: cleanText(post.postPurchase.ctaText, 'Botón post-compra', 60),
      declineText: cleanText(post.postPurchase.declineText, 'Botón para continuar', 60),
      downsellTitle: cleanText(post.postPurchase.downsellTitle, 'Título del downsell post-compra', 160),
      downsellText: cleanText(post.postPurchase.downsellText, 'Texto del downsell post-compra', 1200),
      downsellCtaText: cleanText(post.postPurchase.downsellCtaText, 'Botón del downsell post-compra', 60),
      finalTitle: cleanText(post.postPurchase.finalTitle, 'Título de la última oportunidad', 160),
      finalText: cleanText(post.postPurchase.finalText, 'Texto de la última oportunidad', 1200),
      finalCtaText: cleanText(post.postPurchase.finalCtaText, 'Botón de la última oportunidad', 60),
    },
    postPurchaseBenefits: {
      ...section(content.postPurchaseBenefits),
      title: cleanText(post.postPurchaseBenefits.title, 'Título de beneficios post-compra', 120),
      items: features(post.postPurchaseBenefits.items, 'Beneficios post-compra', 6) as Array<{ title: string; description: string; icon: string }>,
    },
    postPurchaseVideo: {
      enabled: post.postPurchaseVideo.enabled, title: cleanText(post.postPurchaseVideo.title, 'Título del video', 120), url: videoUrl,
      ...(content.postPurchaseVideo?.format && { format: content.postPurchaseVideo.format }),
    },
    hero: {
      eyebrow: cleanText(content.hero.eyebrow ?? '', 'Antetítulo principal', 120),
      ctaColor,
      chips: heroChips.map(chip => ({ value: cleanText(chip.value, 'Dato flotante', 20, true), label: cleanText(chip.label, 'Etiqueta del dato flotante', 40) })),
      secondaryImageUrl: cleanUrl(content.hero.secondaryImageUrl ?? '', 'Segunda imagen principal'),
      note: cleanText(content.hero.note ?? '', 'Nota de presentación', 240),
      noteTitle: cleanText(content.hero.noteTitle ?? '', 'Título de la nota', 120),
      headerCtaText: cleanText(content.hero.headerCtaText ?? '', 'Botón del encabezado', 60),
      ratingText: cleanText(content.hero.ratingText ?? '', 'Texto de calificación', 120),
      trustText: cleanText(content.hero.trustText ?? '', 'Línea de confianza', 160),
      footnote: cleanText(content.hero.footnote ?? '', 'Aclaración de formato', 160),
      title: cleanText(content.hero.title, 'Título', 160),
      ...(content.hero.titleAccent !== undefined ? { titleAccent: cleanText(content.hero.titleAccent, 'Título principal accent', 160) } : {}),
      subtitle: cleanText(content.hero.subtitle, 'Subtítulo', 400),
      imageUrl: cleanUrl(content.hero.imageUrl, 'Imagen principal'),
      ctaText: cleanText(content.hero.ctaText, 'Texto del botón', 60),
    },
    benefits: { ...section(content.benefits), ...copy(content.benefits, 'Your complete kit'), ...storyImage('benefits'), videoUrl: kitVideo, title: cleanText(content.benefits.title, 'Título de beneficios', 120), items: features(content.benefits.items, 'Beneficios') },
    painPoints: { closingText: cleanText(content.painPoints?.closingText ?? '', 'Cierre de problemas', 240), ...section(content.painPoints), ...copy(content.painPoints, 'Who this is for'), title: cleanText(content.painPoints?.title ?? '', 'Título de problemas', 120), items: features(content.painPoints?.items ?? [], 'Problemas') },
    socialProof: {
      ...section(content.socialProof), ...copy(content.socialProof),
      eyebrow: cleanText(content.socialProof?.eyebrow ?? 'Reader testimonials', 'Antetítulo de testimonios', 120),
      ...(rating !== undefined ? { rating } : {}), ...(customers !== undefined ? { customers } : {}), ...(satisfaction !== undefined ? { satisfaction } : {}),
      title: cleanText(content.socialProof?.title ?? '', 'Título de testimonios', 120),
      items: (content.socialProof?.items ?? []).map(item => {
        const name = cleanText(item.name, 'Nombre del testimonio', 120, true);
        const quote = cleanText(item.quote, 'Testimonio', 1200);
        const imageUrl = cleanUrl(item.imageUrl ?? '', 'Captura del testimonio');
        const photoUrl = cleanUrl(item.photoUrl ?? '', 'Foto del testimonio');
        if (item.format === 'chat' && !quote) fail('Agregá el mensaje del lector en cada conversación.');
        if (!quote && !imageUrl) fail('Agregá el texto o una captura de cada testimonio.');
        return {
          name, quote, ...(imageUrl ? { imageUrl } : {}), ...(photoUrl ? { photoUrl } : {}), ...(item.verified ? { verified: true } : {}), format: item.format ?? 'quote',
          ...(item.isExample ? { isExample: true } : {}),
          openingMessage: cleanText(item.openingMessage ?? '', 'Mensaje inicial', 1200),
          closingMessage: cleanText(item.closingMessage ?? '', 'Mensaje de cierre', 1200),
        };
      }),
    },
    bonuses: { ...section(content.bonuses), ...copy(content.bonuses, 'Free bonus'), title: cleanText(content.bonuses.title, 'Título de bonos', 120), chips: chips.map(chip => cleanText(chip, 'Etiqueta de bonos', 40)).filter(Boolean) },
    faq: {
      ...section(content.faq), title: cleanText(content.faq.title, 'Título de preguntas', 120),
      items: content.faq.items.map(item => ({
        question: cleanText(item.question, 'Pregunta', 240, true),
        answer: cleanText(item.answer, 'Respuesta', 1200, true),
      })),
    },
    guarantee: { ...section(content.guarantee), ...copy(content.guarantee), title: cleanText(content.guarantee.title, 'Título de garantía', 120), text: cleanText(content.guarantee.text, 'Garantía', 1200), ...(days !== undefined ? { days } : {}) },
    style: { accentColor: accent, buttonColor },
    promotion: {
      title: cleanText(content.promotion?.title ?? '', 'Título de la barra superior', 160),
      timerLabel: cleanText(content.promotion?.timerLabel ?? PROMOTION_COPY.timerLabel, 'Texto del contador', 120),
      spotsText: cleanText(content.promotion?.spotsText ?? PROMOTION_COPY.spotsText, 'Texto de cupos', 240),
      enabled: content.promotion?.enabled ?? true,
      barColor,
      timerMode: content.promotion?.timerMode ?? 'session',
      ...(remainingSpots !== undefined ? { remainingSpots } : {}),
      message: cleanText(content.promotion?.message ?? 'Limited-time offer', 'Mensaje de promoción', 120),
      ...(endsAt !== undefined ? { endsAt } : {}),
    },
    steps: {
      ...section(content.steps), ...copy(content.steps, 'The method, step by step'), title: cleanText(content.steps?.title ?? 'How to put it into practice', 'Título de pasos', 120),
      items: features(content.steps?.items ?? [], 'Pasos', 7) as Array<{ title: string; description: string; icon: string }>,
    },
    summary: { ...section(content.summary), ...copy(content.summary), title: cleanText(content.summary?.title ?? 'What your order includes', 'Título del resumen', 120) },
    closing: {
      enabled: content.closing?.enabled ?? true,
      title: cleanText(content.closing?.title ?? '', 'Título de cierre', 160),
      ctaText: cleanText(content.closing?.ctaText ?? '', 'Botón de cierre', 60),
      stickyEnabled: content.closing?.stickyEnabled ?? true,
      text: cleanText(content.closing?.text ?? '', 'Texto de cierre', 600),
      note: cleanText(content.closing?.note ?? '', 'Nota de cierre', 240),
    },
    footer: {
      brandName: cleanText(content.footer?.brandName ?? '', 'Marca', 120),
      termsUrl: cleanUrl(content.footer?.termsUrl ?? '', 'Términos y condiciones'),
      privacyUrl: cleanUrl(content.footer?.privacyUrl ?? '', 'Política de privacidad'),
    },
    activity: {
      viewersText: cleanText(content.activity?.viewersText ?? ACTIVITY_COPY.viewersText, 'Texto de espectadores', 240),
      salesText: cleanText(content.activity?.salesText ?? ACTIVITY_COPY.salesText, 'Texto de ventas', 240),
      purchaseText: cleanText(content.activity?.purchaseText ?? ACTIVITY_COPY.purchaseText, 'Texto de aviso de compra', 240),
      purchaseLocationText: cleanText(content.activity?.purchaseLocationText ?? ACTIVITY_COPY.purchaseLocationText, 'Texto de ubicación del aviso', 240),
      viewers: content.activity?.viewers ?? ACTIVITY_DEFAULTS.viewers,
      notifications: content.activity?.notifications ?? ACTIVITY_DEFAULTS.notifications,
      salesCount: content.activity?.salesCount ?? ACTIVITY_DEFAULTS.salesCount,
      noticeRegion: noticeRegion(content.activity?.noticeRegion),
    },
  };
}

export const getForStore = query({
  args: { storeId: v.id('stores'), type: v.optional(v.union(v.literal('classic'), v.literal('quiz'), v.literal('custom'))) },
  handler: async (ctx, { storeId, type = 'classic' }) => {
    await requireAdmin(ctx);
    return await forStore(ctx, storeId, type);
  },
});

// Draft preview for the panel, in the language of the store that opens it; the public site only
// ever reads what is published.
export const preview = query({
  args: { storeId: v.id('stores'), type: landingKind },
  handler: async (ctx, { storeId, type = 'classic' }) => {
    await requireAdmin(ctx);
    const found = await ctx.db.get(storeId);
    const store = found && await resolveSale(ctx, found);
    const landing = await forStore(ctx, storeId, type);
    if (!store || !landing) return null;
    if (type === 'quiz') return { quiz: await storeQuiz(ctx, landing.quizDraft, store), view: await buildLandingView(ctx, store, landing, await purchaseContent(ctx, store, true)) };
    // Checkout, popups and post-purchase are the ones saved from Checkout.
    const offer = await ctx.db.get(store.offerId);
    const draft = await inStoreLanguage(ctx, store, withPurchase(landing.draft, offer?.purchaseDraft));
    const view = await buildLandingView(ctx, store, landing, draft);
    return view && { ...view, postPurchaseOffer: await buildPostPurchaseView(ctx, store, draft) };
  },
});

// The landing belongs to the offer and is written in its language: it is saved from a store
// that sells in it, and every store of the offer shows it, translated where needed.
export const saveDraft = mutation({
  // withPurchase: the draft also carries the checkout's texts (generated or imported with it).
  args: { storeId: v.id('stores'), subdomain: v.optional(v.string()), type: landingKind, template: v.optional(v.string()), draft: v.optional(landingContent), quiz: v.optional(v.any()), withPurchase: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    if (args.type === 'quiz') return saveQuizDraft(ctx, args.storeId, args.subdomain, args.quiz);
    if (!args.draft) fail('Falta el contenido clásico.');
    const template = args.template ?? 'classic';
    const { store, offer } = await sourceStore(ctx, args.storeId);
    if (!TEMPLATES.includes(template)) fail('Plantilla: elegí una plantilla disponible.');
    await resolveAddress(ctx, args.storeId, args.subdomain);
    const language = offer.sourceLanguage;
    // Imported or generated landing content must never replace checkout settings or products.
    const existing = await forOffer(ctx, store);
    const draft = cleanContent(args.draft, language);
    delete draft.checkout.paymentLocale;
    if (existing) {
      await ctx.db.patch(existing._id, { template, draft });
      return existing._id;
    }
    return await ctx.db.insert('landings', { offerId: offer._id, template, draft });
  },
});

// The checkout's own editor: checkout, /oferta, /gracias, their popups, the post-purchase offer
// and the checkout's color. Nothing of the landing is read from `content`. Guarantee, brand and
// legal links are saved from here only while no landing is published; with one, they are its.
export const savePurchaseDraft = mutation({
  args: { offerId: v.optional(v.id('offers')), storeId: v.optional(v.id('stores')), content: landingContent },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const original = args.storeId && await sourceStore(ctx, args.storeId);
    const offer = args.offerId ? await ctx.db.get(args.offerId) : original?.offer;
    if (!offer || (original && offer._id !== original.offer._id)) fail('Oferta no disponible.');
    const owner = { offerId: offer._id, language: offer.sourceLanguage };
    const classic = await forOffer(ctx, owner);
    const base = await storedPurchase(ctx, owner, true);
    const shared = !classic?.published;
    const language = offer.sourceLanguage;
    // Cleaned over what is already saved: a landing section that needs fixing does not stop this save.
    const settings = {
      ...args.content, checkout: checkoutOptions(args.content.checkout),
      postLabels: base.postLabels, backPopup: base.backPopup, postPurchase: base.postPurchase,
      promotion: base.promotion,
    };
    const cleaned = cleanContent(withPurchase(base, settings, { shared }), language);
    // Keep historical values for compatibility, without accepting new overrides.
    const purchaseDraft = withPurchase(classic?.published ?? base, { ...cleaned, postPurchase: base.postPurchase,
      checkout: { ...base.checkout, ...cleaned.checkout } }, { shared });
    await ctx.db.patch(offer._id, { purchaseDraft });
    return args.storeId ?? offer._id;
  },
});

// Publishing the landing publishes it for every store of the offer.
export const publish = mutation({
  args: { storeId: v.id('stores'), type: landingKind },
  handler: async (ctx, { storeId, type = 'classic' }) => {
    await requireAdmin(ctx);
    if (type === 'quiz') return publishQuiz(ctx, storeId);
    const landing = await forStore(ctx, storeId, type);
    if (!landing) fail('Guardá el borrador antes de publicar.');
    if (!landing.draft.hero.title) fail('Para publicar, completá el título principal.');
    const offer = (await ctx.db.get(landing.offerId))!;
    // The public landing supplies its brand and guarantee. Never promote checkout drafts.
    const current = await storedPurchase(ctx, { offerId: offer._id, language: offer.sourceLanguage });
    await ctx.db.patch(offer._id, { purchasePublished: withPurchase(landing.draft, current) });
    await ctx.db.patch(landing._id, { published: landing.draft, publishedAt: Date.now() });
    return landing._id;
  },
});

// The landings a store shows: its offer's classic and quiz, and the custom one of its language.
// Only the preview depends on a market. The editable document stays in the offer language.
export const checkoutPreview = query({
  args: { offerId: v.id('offers'), storeId: v.id('stores') },
  handler: async (ctx, { offerId, storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    const offer = await ctx.db.get(offerId);
    if (!offer || store?.offerId !== offerId) fail('El mercado no pertenece a esta oferta.');
    const rows = await offerRows(ctx, offerId);
    const translation = await translationOf(ctx, offer, store.language);
    const own = rows.find(row => row.template === 'custom' && row.language === store.language);
    const original = rows.find(row => row.template === 'custom' && row.language === offer.sourceLanguage);
    const classic = await forOffer(ctx, store);
    const quiz = await forOffer(ctx, store, 'quiz');
    const liveQuiz = quiz?.publicationId && await ctx.db.get(quiz.publicationId);
    return {
      sale: await resolveSale(ctx, store),
      landings: [
        ...(classic ? [{ template: 'classic', published: classic.published }] : []),
        ...(quiz ? [{ template: 'quiz', quizDraft: liveQuiz?.content ?? quiz.quizDraft }] : []),
        ...[own, original].filter(Boolean).map(row => ({ template: 'custom',
          customPublicationId: row?.customPublicationId, customPublicationColor: row?.customPublicationColor })),
      ],
      texts: [...(translation?.texts ?? [])], media: [...(translation?.media ?? [])],
    };
  },
});

export const list = query({
  args: { storeId: v.id('stores') }, handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    if (!store) return [];
    return (await offerRows(ctx, store.offerId)).filter(row => landingType(row) !== 'custom' || row.language === store.language);
  }
});
export const unpublish = mutation({
  args: { storeId: v.id('stores'), type: v.union(v.literal('classic'), v.literal('quiz'), v.literal('custom')) }, handler: async (ctx, { storeId, type }) => {
    await requireAdmin(ctx); const row = await forStore(ctx, storeId, type);
    if (!row) return;
    // The drafts stay; a custom landing's live HTML goes with it, unless it is also the draft.
    if (type === 'custom') return await takeDownSales(ctx, row);
    await ctx.db.patch(row._id, { published: undefined, publicationId: undefined, publishedAt: undefined });
  }
});
