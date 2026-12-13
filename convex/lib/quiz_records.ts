import type { MutationCtx, QueryCtx, Id, Doc } from './functions';
import { forOffer } from './landing_records';
import { fail } from './validation';
import { assertQuiz } from '../../shared/quiz.js';

// Each market has its own quiz, written in its language and edited from it. A market opened
// later starts with a translated copy of the original market's (quizzes.ts createFromOriginal);
// from then on the two are independent.

// The quiz as its visitors receive it. Its fixed texts (default buttons, contact fields, errors)
// follow the store's language: a quiz names none of its own.
export function publicQuiz(quiz: any) {
  if (!quiz) return quiz;
  const { language: _own, ...identity } = quiz.identity ?? {};
  return { ...quiz, identity };
}

// assertQuiz throws a plain Error; ConvexError keeps its message visible in the panel.
const checkedQuiz=(value:unknown,publishing=false)=>{try{return assertQuiz(value,publishing);}catch(e){fail(e instanceof Error?e.message:'Quiz inválido.');}};

// The quiz row of a store's market, and the one of the offer's original market (null in that
// market itself, or while it has no quiz).
export async function originalQuiz(ctx: QueryCtx, store: Pick<Doc<'stores'>, 'offerId' | 'language'>) {
  const offer = await ctx.db.get(store.offerId);
  if (!offer || offer.sourceLanguage === store.language) return null;
  const row = await forOffer(ctx, { offerId: store.offerId, language: offer.sourceLanguage }, 'quiz');
  return row?.quizDraft ? row : null;
}

export async function saveQuizDraft(ctx:MutationCtx,storeId:Id<'stores'>,value:unknown){
 const store=await ctx.db.get(storeId);if(!store)fail('La tienda ya no existe.');
 const quiz=publicQuiz(checkedQuiz(value));
 const landing=await forOffer(ctx,store,'quiz');
 if(landing){await ctx.db.patch(landing._id,{quizDraft:quiz});return landing._id;}
 return ctx.db.insert('landings',{offerId:store.offerId,language:store.language,kind:'quiz',quizDraft:quiz});
}
// Publishing shows the draft at this market's address; the other markets keep theirs.
export async function publishQuiz(ctx:MutationCtx,storeId:Id<'stores'>){
 const store=await ctx.db.get(storeId);if(!store)fail('Tienda no disponible.');
 const landing=await forOffer(ctx,store,'quiz');if(!landing?.quizDraft)fail('Guardá el quiz antes de publicar.');
 const content=checkedQuiz(landing.quizDraft,true);
 const publicationId=await ctx.db.insert('quizPublications',{offerId:store.offerId,landingId:landing._id,content});
 await ctx.db.patch(landing._id,{publicationId,publishedAt:Date.now()});
 return publicationId;
}
