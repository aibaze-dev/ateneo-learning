// What the recovery email can say about one person, as plain text for Claude (lib/recovery_ai.ts).
// Quiz: the person's own answers, read against the publication they saw. Custom landing or
// checkout alone: only the product. Never the buyer's email.
import { contextFor, displayRef, QUESTION_TYPES } from '../../shared/quiz.js';

export type QuizAnswer = { question: string; answer: string };
export type RecoveryProfile =
  | { kind: 'quiz'; result: string; answers: QuizAnswer[] }
  | { kind: 'product' };

const MAX_ANSWERS = 30;
const MAX_TEXT = 300;

// Quiz texts may carry inline HTML; Claude only needs the words.
// Line breaks and block ends become spaces; inline tags (<b>, <span>) just disappear.
export const plain = (value: unknown, max = MAX_TEXT) => String(value ?? '').replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// Answers in the order the person gave them. `content` is the quizPublications row the session
// points to, so later edits of the quiz do not change what the person was asked.
export function quizProfile(content: any, session: { history?: string[]; answers?: Record<string, unknown>; resultId?: string }): RecoveryProfile | null {
  if (!content || !Array.isArray(content.steps)) return null;
  const answers = session.answers ?? {};
  const context = contextFor({ ...content, calculations: Array.isArray(content.calculations) ? content.calculations : [] }, answers);
  const seen = new Set<string>();
  const list: QuizAnswer[] = [];
  for (const id of session.history ?? []) {
    if (seen.has(id) || list.length >= MAX_ANSWERS) continue;
    seen.add(id);
    const step = content.steps.find((s: any) => s?.id === id);
    // Contact steps hold the name and email: the name goes apart and the email never goes.
    if (!step || !QUESTION_TYPES.includes(step.type)) continue;
    const value = answers[id];
    if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) continue;
    const shown = displayRef(`answer:${id}`, context);
    const suffix = step.type === 'number' && typeof step.suffix === 'string' ? ` ${plain(step.suffix, 20)}` : '';
    const question = plain(step.title);
    // A free-text answer may hold contact details; they never go to Claude.
    const answer = plain(`${shown}${suffix}`).replace(/\S+@\S+/g, '').replace(/\+?\d[\d\s().-]{7,}\d/g, '').replace(/\s+/g, ' ').trim();
    if (question && answer) list.push({ question, answer });
  }
  const result = Array.isArray(content.results) ? content.results.find((r: any) => r?.id === session.resultId) : null;
  return { kind: 'quiz', result: plain(result?.title), answers: list };
}
