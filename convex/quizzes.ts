import { makeFunctionReference } from 'convex/server';
import { hashIp, normalizeIp, requestIp } from './lib/analytics_ip';
import { isValidQuiz, originalQuiz, saveQuizDraft, publishQuiz } from './lib/quiz_records';
import { translateTexts } from './lib/translator';
import { v } from 'convex/values';
import { action, internalMutation, internalQuery, mutation, query, type QueryCtx, type Id } from './lib/functions';
import { requireAdmin } from './lib/permissions';
import { forStore, quizPublications } from './lib/landing_records';
import { publicStore } from './lib/address';
import { purchaseContent } from './lib/purchase';
import { buildSaleView } from './lib/sale_view';
import { isSelling, offerProducts, resolveSale } from './lib/sale';
import { fail } from './lib/validation';
import { createQuizTemplate, initialSession, advanceSession, moveSession } from '../shared/quiz.js';
import { cleanAttribution } from '../shared/attribution.js';
import { storeProductName } from '../shared/product-copy.js';
import { sourceTexts } from '../shared/localize.js';
import { applyTexts } from '../shared/translate.js';
import { attribution as attributionArg } from './schema';

export async function tokenHash(token: string) {
 if(!/^[a-zA-Z0-9-]{64,128}$/.test(token)) fail('Invalid session token.');
 const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
 return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function authorizedSession(ctx: QueryCtx, token: string) {
 const hash=await tokenHash(token);
 const session=await ctx.db.query('quizSessions').withIndex('by_token',q=>q.eq('tokenHash',hash)).unique();
 if(!session) fail('Quiz session not found.');
 const landing=await ctx.db.get(session.landingId),store=await ctx.db.get(session.storeId);
 if(!landing?.publicationId || !(await isSelling(ctx,store))) fail('This quiz is not published.');
 return session;
}
async function response(ctx: QueryCtx, session: any) {
 const publication=await ctx.db.get(session.publicationId as Id<'quizPublications'>);
 // The store's language: the fixed texts of a quiz that names no language of its own follow it.
 const store=await ctx.db.get(session.storeId as Id<'stores'>);
 if(!store)fail('This quiz is not available.');
 const language=store.language;
 return {quiz:publication!.content,...(language?{language}:{}),session:{revision:session.revision,lastCommand:session.lastCommand,currentStep:session.currentStep,history:session.history,answers:session.answers,calculations:session.calculations,...(session.resultId?{resultId:session.resultId}:{}),...(session.completedAt?{completedAt:session.completedAt}:{})}};
}
export const get = query({args:{storeId:v.id('stores')},handler:async(ctx,{storeId})=>{
 await requireAdmin(ctx); const store=await ctx.db.get(storeId); if(!store)return null;
 const landing=await forStore(ctx,storeId,'quiz'); const product=(await offerProducts(ctx,store.offerId)).find(item=>item.role==='main');
 // The preview needs what the store sells: null while it has no main product or no price for it.
 const sale=await resolveSale(ctx,store);
 // A market without a quiz starts from the template, named after its product as this market reads it.
 const draft=landing?.quizDraft ?? createQuizTemplate(product && (storeProductName(product,store.language) ?? product.name));
 // `quiz` is the draft the editor and the preview show. `original`: the language of the offer's
 // original market, when that market has a quiz this one can start from.
 const offer=await ctx.db.get(store.offerId);
 return {landing,quiz:draft,original:offer && await originalQuiz(ctx,store) ? offer.sourceLanguage : null,subdomain:store.subdomain ?? '',view:sale && await buildSaleView(ctx,sale,await purchaseContent(ctx,store,true))};
}});
// The quiz of this store's market, saved as its draft.
export const save = mutation({args:{storeId:v.id('stores'),quiz:v.any()},handler:async(ctx,args)=>{
 await requireAdmin(ctx);return saveQuizDraft(ctx,args.storeId,args.quiz);
}});
// Step images: the browser uploads straight to Convex storage and the quiz keeps the served
// HTTPS URL. Only raster images up to 5 MB; anything else is deleted right away. Rejections
// are returned, not thrown: throwing would roll back the deletion with the transaction.
const IMAGE_TYPES=['image/jpeg','image/png','image/webp','image/gif','image/avif'];
export const imageUploadUrl = mutation({args:{},handler:async ctx=>{await requireAdmin(ctx);return ctx.storage.generateUploadUrl();}});
export const imageUrl = mutation({args:{storageId:v.id('_storage')},handler:async(ctx,{storageId})=>{
 await requireAdmin(ctx);const file=await ctx.db.system.get(storageId);
 if(!file)fail('No se encontró la imagen subida.');
 if(!IMAGE_TYPES.includes(file.contentType??'')||file.size>5*1024*1024){await ctx.storage.delete(storageId);return {error:'Subí una imagen JPG, PNG, WebP, GIF o AVIF de hasta 5 MB.'};}
 const url=await ctx.storage.getUrl(storageId);if(!url)fail('No se pudo obtener la imagen.');return {url};
}});
export const publish = mutation({args:{storeId:v.id('stores')},handler:async(ctx,{storeId})=>{
 await requireAdmin(ctx);return publishQuiz(ctx,storeId);
}});
// A market opened after the original one starts with the original's quiz in its own language.
// `quiz`: what the original market shows (its live quiz, or its draft while it has none live).
// `exists` and `live`: whether this market already has a quiz of its own, and shows it.
export const copySource = internalQuery({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const store = await ctx.db.get(storeId);
    const original = store && await originalQuiz(ctx, store);
    if (!store || !original) return null;
    const live = original.publicationId ? await ctx.db.get(original.publicationId) : null;
    const own = await forStore(ctx, storeId, 'quiz');
    return { target: store.language, quiz: live?.content ?? original.quizDraft, published: Boolean(live), exists: Boolean(own?.quizDraft), live: Boolean(own?.publicationId) };
  },
});
// The translated copy becomes this market's draft and, when asked, goes live. A quiz the market
// got while the copy was being translated is only replaced when `replace` says so. A copy that
// is not ready to publish stays a draft for the seller to finish.
export const saveCopy = internalMutation({
  args: { storeId: v.id('stores'), quiz: v.any(), publish: v.boolean(), replace: v.boolean() },
  handler: async (ctx, { storeId, quiz, publish, replace }) => {
    await requireAdmin(ctx);
    if (!replace && (await forStore(ctx, storeId, 'quiz'))?.quizDraft) return { created: false, published: false };
    await saveQuizDraft(ctx, storeId, quiz);
    if (!publish) return { created: true, published: false };
    try { await publishQuiz(ctx, storeId); return { created: true, published: true }; } catch { return { created: true, published: false }; }
  },
});
// Gives a market its own quiz: the original market's, translated. From then on it is this
// market's and is edited here; later changes to the original do not reach it. Nothing is created
// while the original market has no quiz, or when this one already has its own, unless `replace`
// says so (that quiz is lost).
// It goes live at once when the original is live and every text came back translated: a new
// market sells as soon as it is opened. A copy that replaces a quiz goes live only if that quiz
// was: it never puts on the air what the seller had taken off or not published yet.
// `kept`: texts left as written, because the translation dropped them, changed their markers or
// no longer fits where it goes (a badge that got too long).
export const createFromOriginal = action({
  args: { storeId: v.id('stores'), replace: v.optional(v.boolean()) },
  handler: async (ctx, { storeId, replace = false }): Promise<{ created: boolean; published: boolean; kept: number }> => {
    await requireAdmin(ctx);
    const source: { target: Parameters<typeof translateTexts>[1]; quiz: unknown; published: boolean; exists: boolean; live: boolean } | null = await ctx.runQuery(makeFunctionReference<'query'>('quizzes:copySource'), { storeId });
    if (!source || (source.exists && !replace)) return { created: false, published: false, kept: 0 };
    const found = sourceTexts(source.quiz);
    const translated = found.length ? await translateTexts(found.map((item: { text: string }) => item.text), source.target, new Set()) : [];
    let { document, kept } = applyTexts(source.quiz, found, translated);
    // A translation can break a limit of the quiz its original respected: only then each text is
    // checked on its own, and the ones that do not fit stay as written.
    if (!isValidQuiz(document)) ({ document, kept } = applyTexts(source.quiz, found, translated, isValidQuiz));
    const publish = source.published && kept === 0 && (!source.exists || source.live);
    const saved: { created: boolean; published: boolean } = await ctx.runMutation(makeFunctionReference<'mutation'>('quizzes:saveCopy'), { storeId, quiz: document, publish, replace });
    return { ...saved, kept: saved.created ? kept : 0 };
  },
});
export const publicConfig = query({args:{subdomain:v.string()},handler:async(ctx,{subdomain})=>{
 const store=await publicStore(ctx,subdomain);if(!store || !(await isSelling(ctx,store)))return null;
 const landing=await forStore(ctx,store._id,'quiz');if(!landing?.publicationId)return null;
 return (await ctx.db.get(landing.publicationId))!.content;
}});
export const start = mutation({args:{subdomain:v.string(),token:v.string(),attribution:v.optional(attributionArg)},handler:async(ctx,{subdomain,token,attribution})=>{
 const hash=await tokenHash(token);const store=await publicStore(ctx,subdomain);
 if(!store || !(await isSelling(ctx,store)))fail('This quiz is not available.');
 const landing=await forStore(ctx,store._id,'quiz');if(!landing?.publicationId)fail('This quiz is not published.');
 const existing=await ctx.db.query('quizSessions').withIndex('by_token',q=>q.eq('tokenHash',hash)).unique();
 if(existing){if(existing.storeId!==store._id)fail('This session belongs to another store.');
  // Published again since this visitor started: they continue on the current version.
  if(existing.publicationId!==landing.publicationId){const current=(await ctx.db.get(landing.publicationId))!;
   await ctx.db.patch(existing._id,{publicationId:current._id,...moveSession(current.content,existing),updatedAt:Date.now()});
   return response(ctx,await ctx.db.get(existing._id));}
  return response(ctx,existing);}
 const secret=process.env.ANALYTICS_IP_SECRET||process.env.BETTER_AUTH_SECRET;
 const ip=secret?normalizeIp(await requestIp(ctx)):null;
 const ipHash=secret?await hashIp(ip,`quiz:${store._id}`,secret):undefined;
 const recent=await ctx.db.query('quizSessions').withIndex('by_store_ip',q=>q.eq('storeId',store._id).eq('ipHash',ipHash).gte('_creationTime',Date.now()-60000)).take(120);
 if(recent.length>=120)fail('Too many attempts. Please wait a minute and try again.');
 const publication=(await ctx.db.get(landing.publicationId))!;
 // The campaign of the ad link that opened the quiz; a recovered session keeps its own.
 const campaign=cleanAttribution(attribution);
 const id=await ctx.db.insert('quizSessions',{storeId:store._id,landingId:landing._id,publicationId:publication._id,ipHash,...(ip?{ip}:{}),...(campaign?{attribution:campaign}:{}),tokenHash:hash,resultViewedAt:null,...initialSession(publication.content),updatedAt:Date.now()});
 return response(ctx,await ctx.db.get(id));
}});
export const recover = query({args:{token:v.string()},handler:async(ctx,{token})=>response(ctx,await authorizedSession(ctx,token))});
export const saveAnswer = mutation({args:{token:v.string(),revision:v.number(),commandId:v.string(),direction:v.union(v.literal('next'),v.literal('back')),value:v.any()},handler:async(ctx,args)=>{
 if(!/^[a-zA-Z0-9-]{16,64}$/.test(args.commandId))fail('Invalid request.');
 const session=await authorizedSession(ctx,args.token);if(session.lastCommand===args.commandId)return response(ctx,session);
 const publication=(await ctx.db.get(session.publicationId))!;
 const state=advanceSession(publication.content,session,args);
 const step=publication.content.steps.find((s:any)=>s.id===session.currentStep);
 const contactStep=args.direction==='next' && step?.type==='contact';
 const consent=contactStep?{accepted:Boolean(state.contact?.consent),at:Date.now(),text:step.consentText??'',publicationId:publication._id}:session.consent;
 await ctx.db.patch(session._id,{...state,resultId:state.resultId,completedAt:state.completedAt,consent:Object.keys(state.contact??{}).length?consent:undefined,
  stepEvents:args.direction==='next'&&!(session.stepEvents??[]).some(e=>e.stepId===step.id)?[...(session.stepEvents??[]),{stepId:step.id,at:Date.now()}]:session.stepEvents,
  firstCompletedAt:session.firstCompletedAt??state.completedAt, contactCapturedAt:session.contactCapturedAt??((state.contact?.name||state.contact?.email)?Date.now():undefined),updatedAt:Date.now()});
 return response(ctx,await ctx.db.get(session._id));
}});
export const sessions = query({args:{storeId:v.id('stores'),cursor:v.union(v.string(),v.null())},handler:async(ctx,{storeId,cursor})=>{
 await requireAdmin(ctx);const page=await ctx.db.query('quizSessions').withIndex('by_store',q=>q.eq('storeId',storeId)).order('desc').paginate({cursor,numItems:40});
 return {...page,page:page.page.map(({tokenHash,ipHash,ip,...row})=>row)};
}});
export const detail = query({args:{sessionId:v.id('quizSessions')},handler:async(ctx,{sessionId})=>{
 await requireAdmin(ctx);const session=await ctx.db.get(sessionId);if(!session)return null;
 const {tokenHash,ipHash,ip,...row}=session;
 const orders=await ctx.db.query('orders').withIndex('by_quiz',q=>q.eq('quizSessionId',sessionId)).collect();
 return {...row,quiz:(await ctx.db.get(session.publicationId))!.content,orders};
}});
export const remove = mutation({args:{sessionId:v.id('quizSessions')},handler:async(ctx,{sessionId})=>{
 await requireAdmin(ctx);const session=await ctx.db.get(sessionId);if(!session)return;
 for(const order of await ctx.db.query('orders').withIndex('by_quiz',q=>q.eq('quizSessionId',sessionId)).collect())await ctx.db.patch(order._id,{quizSessionId:undefined});
 await ctx.db.delete(sessionId);
}});
// Name and email the visitor typed in this store's quiz, to prefill its checkout. Only the
// holder of the session token sees them; anything else returns null instead of failing.
export const checkoutContact = query({args:{subdomain:v.string(),token:v.string()},handler:async(ctx,{subdomain,token})=>{
 const store=await publicStore(ctx,subdomain);if(!store || !(await isSelling(ctx,store)))return null;
 const hash=await tokenHash(token);
 const session=await ctx.db.query('quizSessions').withIndex('by_token',q=>q.eq('tokenHash',hash)).unique();
 if(!session || session.storeId!==store._id)return null;
 const name=typeof session.contact?.name==='string'?session.contact.name.trim().slice(0,100):'';
 const email=typeof session.contact?.email==='string'?session.contact.email.trim().slice(0,254):'';
 return name||email?{name,email}:null;
}});
export const resultArrival = mutation({args:{token:v.string()},handler:async(ctx,{token})=>{
 const session=await authorizedSession(ctx,token);
 if(session.currentStep !== null || !session.resultId)fail('Please finish the quiz first.');
 if(session.resultViewedAt == null)await ctx.db.patch(session._id,{resultViewedAt:Date.now()});
}});
export const checkoutArrival = mutation({args:{token:v.string()},handler:async(ctx,{token})=>{
 const session=await authorizedSession(ctx,token);if(!session.completedAt)fail('Please finish the quiz first.');
 if(!session.checkoutAt)await ctx.db.patch(session._id,{checkoutAt:Date.now()});
}});
type Screen = { id: string; title: string };
type FunnelRow = { person: string; contact: string | null; final: boolean; measured: boolean; checkout: boolean; steps: string[] };

// The screens shown are those of the latest publication, counted over every session of
// every version: republishing keeps the ids of the screens, so the history carries over.
export const funnelPublication = internalQuery({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    // This market's quiz: the one live, or its last publication once it is unpublished.
    const landing = await forStore(ctx, storeId, 'quiz');
    const version = landing && (landing.publicationId ? await ctx.db.get(landing.publicationId) : await quizPublications(ctx, landing._id).first());
    if (!version) return null;
    const screens: Screen[] = version.content.steps
      .filter((step: { enabled?: boolean }) => step.enabled !== false)
      .map(({ id, title }: Screen) => ({ id, title }));
    return { id: version._id, screens };
  },
});

// What each session adds to the funnel. `person` is the same identity the analytics use
// (the store-scoped IP hash); a session without one counts as a person of its own.
export const funnelPage = internalQuery({
  args: { storeId: v.id('stores'), cursor: v.union(v.string(), v.null()), before: v.number() },
  handler: async (ctx, { storeId, cursor, before }) => {
    await requireAdmin(ctx);
    const page = await ctx.db.query('quizSessions')
      .withIndex('by_store', q => q.eq('storeId', storeId).lte('_creationTime', before))
      .paginate({ cursor, numItems: 20 });
    const rows: FunnelRow[] = page.page.map(session => {
      const person = session.ipHash ?? session._id;
      const email = typeof session.contact?.email === 'string' ? session.contact.email.trim().toLowerCase() : '';
      const captured = session.contactCapturedAt || session.contact?.email || session.contact?.name;
      const measured = session.resultViewedAt != null || session.checkoutAt != null;
      // Older sessions did not distinguish finishing the quiz from rendering the result.
      const estimated = session.resultViewedAt === undefined && Boolean(session.firstCompletedAt || session.completedAt);
      return {
        person,
        // The same email in two sessions is one contact, whatever the connection.
        contact: captured ? email || `${person}:${session.contact?.name ?? ''}` : null,
        final: measured || estimated, measured, checkout: session.checkoutAt != null,
        steps: [...new Set([...session.history, ...(session.stepEvents ?? []).map(event => event.stepId)])],
      };
    });
    return { rows, cursor: page.continueCursor, done: page.isDone };
  },
});

// Every figure is a number of people, not of sessions: someone who opens the quiz again in
// another browser starts a new session but is still the same person.
export const funnel = action({
  args: { storeId: v.id('stores') },
  handler: async (ctx, { storeId }) => {
    await requireAdmin(ctx);
    const asOf = Date.now();
    const publication: { id: Id<'quizPublications'>; screens: Screen[] } | null = await ctx.runQuery(
      makeFunctionReference<'query'>('quizzes:funnelPublication'), { storeId });
    const people = new Map<string, { final: boolean; measured: boolean; checkout: boolean; steps: Set<string> }>();
    const contacts = new Set<string>();
    let sessions = 0;
    let cursor: string | null = null;
    for (;;) {
      const page: { rows: FunnelRow[]; cursor: string; done: boolean } = await ctx.runQuery(
        makeFunctionReference<'query'>('quizzes:funnelPage'), { storeId, cursor, before: asOf });
      for (const row of page.rows) {
        sessions++;
        if (row.contact) contacts.add(row.contact);
        let person = people.get(row.person);
        if (!person) people.set(row.person, person = { final: false, measured: false, checkout: false, steps: new Set() });
        person.final ||= row.final;
        person.measured ||= row.measured;
        person.checkout ||= row.checkout;
        for (const id of row.steps) person.steps.add(id);
      }
      if (page.done) break;
      cursor = page.cursor;
    }
    const totals = { started: people.size, contacts: contacts.size, finalPage: 0, estimatedFinal: 0, checkout: 0, sessions };
    const counts = new Map<string, number>();
    for (const person of people.values()) {
      if (person.final) totals.finalPage++;
      if (person.final && !person.measured) totals.estimatedFinal++;
      if (person.checkout) totals.checkout++;
      for (const id of person.steps) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const screens = (publication?.screens ?? []).map(screen => ({ ...screen, count: counts.get(screen.id) ?? 0 }));
    return { ...totals, screens, asOf };
  },
});
