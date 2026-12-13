import type { MutationCtx, QueryCtx, Id, Doc } from './functions';
import { marketRow } from './landing_records';
import { fail } from './validation';
import { assertQuiz } from '../../shared/quiz.js';

// Each market has its own quiz, written in its language and edited from it. A market opened
// later starts with a translated copy of the original market's (quizzes.ts createFromOriginal);
// from then on the two are independent.

// assertQuiz throws a plain Error; ConvexError keeps its message visible in the panel.
const checkedQuiz=(value:unknown,publishing=false)=>{try{return assertQuiz(value,publishing);}catch(e){fail(e instanceof Error?e.message:'Quiz inválido.');}};
// Whether a quiz can be saved as a draft as it is.
export const isValidQuiz=(value:unknown)=>{try{assertQuiz(value);return true;}catch{return false;}};

// The quiz row of the offer's original market, for a store of another market: what its own quiz
// can be copied from. null in the original market itself, or while that market has no quiz.
export async function originalQuiz(ctx: QueryCtx, store: Pick<Doc<'stores'>, 'offerId' | 'language'>) {
  const offer = await ctx.db.get(store.offerId);
  if (!offer || offer.sourceLanguage === store.language) return null;
  const row = await marketRow(ctx, { offerId: store.offerId, language: offer.sourceLanguage }, 'quiz');
  return row?.quizDraft ? row : null;
}

export async function saveQuizDraft(ctx:MutationCtx,storeId:Id<'stores'>,value:unknown){
 const store=await ctx.db.get(storeId);if(!store)fail('El mercado ya no existe.');
 const checked=checkedQuiz(value);
 // A quiz names no language of its own: its fixed texts (default buttons, contact fields,
 // errors) follow the language of its store.
 const {language:_own,...identity}=checked.identity ?? {};
 const quiz={...checked,identity};
 const landing=await marketRow(ctx,store,'quiz');
 if(landing){await ctx.db.patch(landing._id,{quizDraft:quiz});return landing._id;}
 return ctx.db.insert('landings',{offerId:store.offerId,language:store.language,kind:'quiz',quizDraft:quiz});
}
// Publishing shows the draft at this market's address; the other markets keep theirs.
export async function publishQuiz(ctx:MutationCtx,storeId:Id<'stores'>){
 const store=await ctx.db.get(storeId);if(!store)fail('Mercado no disponible.');
 const landing=await marketRow(ctx,store,'quiz');if(!landing?.quizDraft)fail('Guardá el quiz antes de publicar.');
 const content=checkedQuiz(landing.quizDraft,true);
 const publicationId=await ctx.db.insert('quizPublications',{offerId:store.offerId,landingId:landing._id,content});
 await ctx.db.patch(landing._id,{publicationId,publishedAt:Date.now()});
 return publicationId;
}
