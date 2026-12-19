// What the recovery email can say about one person, as plain text for Claude (lib/recovery_ai.ts).
// Quiz: the person's own answers, read against the publication they saw. Custom landing or
// checkout alone: the published brief if available, otherwise the product. Never the buyer's email.
import { ATTRIBUTION_MAX_LENGTH } from '../../shared/attribution.js';
import { NAME_MAX, PRODUCT_NAME_MAX } from '../../shared/limits.js';
import { storeProductDescription } from '../../shared/product-copy.js';
import type { Doc, QueryCtx } from './functions';
import { commercialText } from './commercial_text';
import { emailKey } from './buyer_email';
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
    const question = commercialText(step.title, MAX_TEXT);
    // A free-text answer may hold contact details; they never go to Claude.
    const answer = commercialText(`${shown}${suffix}`, MAX_TEXT);
    if (question && answer) list.push({ question, answer });
  }
  const result = Array.isArray(content.results) ? content.results.find((r: any) => r?.id === session.resultId) : null;
  return { kind: 'quiz', result: commercialText(result?.title, MAX_TEXT), answers: list };
}

export type RecoveryInput = {
  language: string;
  name: string;
  status: 'expired' | 'failed' | 'paid';
  attempts: number;
  product: { name: string; description: string };
  extras: string[];
  profile: RecoveryProfile;
  landing?: Doc<'landingBriefs'>['summary'];
  currency?: string;
  country?: string;
  ad?: string;
  campaign?: string;
  post?: { name: string; description: string; benefits?: string[] };
  behavior?: { viewed: boolean; spun: boolean; startedPayment: boolean };
};

function attributionLabel(value?: string, id?: string) {
  if (!value || value === id) return '';
  const label = commercialText(value, ATTRIBUTION_MAX_LENGTH);
  return label !== id && /\p{L}{3}/u.test(label) && !/^(?:(?:ad|campaign)[-_ ]?)?[\d._-]+$/i.test(label) ? label : '';
}

// Format, audience and test labels alone say nothing about the product's appeal.
const AD_LABELS = new Set([
  'ads', 'adset', 'anuncio', 'anuncios', 'campaign', 'campana', 'meta', 'facebook', 'instagram',
  'video', 'reel', 'reels', 'story', 'stories', 'img', 'imagen', 'image', 'imagem', 'carrusel', 'carousel', 'ugc',
  'creativo', 'criativo', 'creative', 'copy', 'copia', 'hook', 'test', 'prueba', 'teste', 'version', 'variante',
  'ganador', 'ganadora', 'winner', 'nuevo', 'nueva', 'new', 'final', 'sin', 'nombre', 'name', 'del', 'para',
  'mujer', 'mujeres', 'hombre', 'hombres', 'women', 'men', 'mulheres', 'homens', 'anos', 'years',
]);

export function descriptiveAdName(value?: string, id?: string) {
  const label = attributionLabel(value, id);
  const words = label.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.some(word => /^\p{L}{3,}$/u.test(word) && !AD_LABELS.has(word)) ? label : undefined;
}

// Read the exact versions on the initial order. Never guess the version from today's home.
export async function recoveryInput(ctx: QueryCtx, order: Doc<'orders'>, options: {
  language: string; attempts?: number; post?: RecoveryInput['post'];
}): Promise<RecoveryInput> {
  const { language, post } = options;
  const main = order.items.find(item => item.role === 'main');
  const product = main && await ctx.db.get(main.productId);
  const input: RecoveryInput = {
    language, status: post ? 'paid' : order.status === 'failed' ? 'failed' : 'expired',
    attempts: options.attempts ?? 1,
    name: commercialText(order.buyer?.name, NAME_MAX),
    product: {
      name: commercialText(main?.name, PRODUCT_NAME_MAX),
      description: commercialText(storeProductDescription(product, language), 600),
    },
    extras: order.items.filter(item => item.role !== 'main').map(item => commercialText(item.name, PRODUCT_NAME_MAX)),
    profile: { kind: 'product' },
    currency: order.currency,
  };
  if (order.country) input.country = order.country;
  const ad = descriptiveAdName(order.attribution?.content, order.attribution?.adId);
  const campaign = attributionLabel(order.attribution?.campaign, order.attribution?.campaignId);
  if (ad) input.ad = ad;
  if (campaign) input.campaign = campaign;
  if (order.origin === 'custom' && order.landingBriefId) {
    const brief = await ctx.db.get(order.landingBriefId);
    if (brief?.storeId === order.storeId && brief.language === language && brief.status === 'ready' && brief.summary) input.landing = brief.summary;
  }
  if (order.origin === 'quiz' && order.quizSessionId) {
    const session = await ctx.db.get(order.quizSessionId);
    const publication = session?.storeId === order.storeId && await ctx.db.get(session.publicationId);
    const contact = typeof session?.contact?.email === 'string' ? emailKey(session.contact.email) : '';
    if (session && publication && publication.offerId === order.offerId && (!contact || contact === order.buyerEmailKey)) {
      input.profile = quizProfile(publication.content, session) ?? input.profile;
    }
  }
  if (post) {
    input.post = { name: commercialText(post.name, PRODUCT_NAME_MAX), description: commercialText(post.description, 600),
      benefits: post.benefits?.slice(0, 8).map(text => commercialText(text, 160)).filter(Boolean) ?? [] };
    input.behavior = { viewed: !!order.postViewedAt, spun: !!order.postSpunAt, startedPayment: !!order.postPaymentStartedAt };
  }
  return input;
}
