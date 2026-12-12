import type { MutationCtx, QueryCtx, Id, Doc } from './functions';
import { forOffer, inStoreLanguage, publishPurchase, resolveAddress, sourceStore, storedPurchase } from './landing_records';
import { fail } from './validation';
import { assertQuiz } from '../../shared/quiz.js';

// A crossed-out price typed in the quiz is in the currency of the store it was typed in: saving
// tags the amounts that came without one. The other stores of the offer ignore it and show
// their own reference price (quizReferencePrice).
function quizWithCurrency(quiz: any, currency: string) {
  if (!quiz) return quiz;
  const tag = (value: any) => value.compareAtPrice != null && !value.compareAtCurrency
    ? { ...value, compareAtCurrency: currency.toUpperCase() } : value;
  const page = (value: any) => value.blocks
    ? { ...tag(value), blocks: value.blocks.map((block: any) => block.type === 'offer' ? tag(block) : block) }
    : tag(value);
  return { ...quiz, steps: quiz.steps.map(page), results: quiz.results.map(page) };
}

// The offer's quiz as a store shows it: in the store's language, fixed texts included. Its own
// crossed-out prices only count in the currency they were typed in (quizReferencePrice).
export async function storeQuiz(ctx: QueryCtx, quiz: any, store: Pick<Doc<'stores'>, '_id' | 'offerId' | 'language'>) {
  if (!quiz) return quiz;
  const shown = await inStoreLanguage(ctx, store, quiz, true);
  const { language: _own, ...identity } = shown.identity ?? {};
  return { ...shown, identity };
}

// assertQuiz throws a plain Error; ConvexError keeps its message visible in the panel.
const checkedQuiz=(value:unknown,publishing=false)=>{try{return assertQuiz(value,publishing);}catch(e){fail(e instanceof Error?e.message:'Quiz inválido.');}};
// The quiz belongs to the offer and is written in its language, from a store that sells in it.
export async function saveQuizDraft(ctx:MutationCtx,storeId:Id<'stores'>,address:string|undefined,value:unknown){
 const {store,offer}=await sourceStore(ctx,storeId);
 const checked=checkedQuiz(value);
 // The fixed texts follow each store's language: the quiz names none of its own.
 const {language:_own,...identity}=checked.identity ?? {};
 const quiz=quizWithCurrency({...checked,identity},store.currency);await resolveAddress(ctx,storeId,address);
 const landing=await forOffer(ctx,store,'quiz');
 if(landing){await ctx.db.patch(landing._id,{quizDraft:quiz});return landing._id;}
 return ctx.db.insert('landings',{offerId:offer._id,template:'quiz',draft:await storedPurchase(ctx,store,true),quizDraft:quiz});
}
// Publishing the quiz publishes it for every store of the offer.
export async function publishQuiz(ctx:MutationCtx,storeId:Id<'stores'>){
 const store=await ctx.db.get(storeId);if(!store)fail('Tienda no disponible.');
 const landing=await forOffer(ctx,store,'quiz');if(!landing?.quizDraft)fail('Guardá el quiz antes de publicar.');
 const offer=(await ctx.db.get(store.offerId))!;
 const content=checkedQuiz(landing.quizDraft,true);
 const publicationId=await ctx.db.insert('quizPublications',{offerId:offer._id,landingId:landing._id,content});
 await ctx.db.patch(landing._id,{publicationId,publishedAt:Date.now()});
 // Without a published landing the quiz is what sells: its publication carries the checkout texts too.
 // With one, those texts keep going live when the landing is published.
 if(!offer.purchasePublished || !(await forOffer(ctx,store))?.published)await publishPurchase(ctx,store);
 return publicationId;
}
