// Minimal Claude client for JSON generation. The Anthropic SDK only needs fetch, available in the Convex runtime.
import Anthropic from '@anthropic-ai/sdk';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
// Translations get the most careful model: the text goes to buyers as written.
// ANTHROPIC_TRANSLATION_MODEL overrides it; ANTHROPIC_MODEL only affects the writing assistants.
export const TRANSLATION_MODEL = 'claude-opus-5-5';
// Commercial generation and dispatch can share one action. Reserve time for
// Resend and for rechecking eligibility and recording the result.
export const COMMERCIAL_AI_TIMEOUT_MS = 5 * 60_000;
type Effort = 'low' | 'medium' | 'high';

// Asks for a JSON document that follows `schema` (structured outputs).
// Returns null on any failure; the caller decides what to tell the person.
export async function generateJson(apiKey: string, input: {
  model: string; system: string; user: string; schema: Record<string, unknown>; effort?: Effort; timeoutMs?: number;
  onFailure?: (reason: 'request' | 'timeout' | 'refusal' | 'incomplete' | 'invalidResponse', status?: number) => void;
}): Promise<unknown> {
  // Built per call so the runtime's current fetch is used (tests stub it).
  // Keys that aren't scoped to a workspace must name one on every request (anthropic-workspace-id).
  const workspace = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  const client = new Anthropic({ apiKey, ...(workspace ? { defaultHeaders: { 'anthropic-workspace-id': workspace } } : {}) });
  const controller = input.timeoutMs ? new AbortController() : undefined;
  const timer = controller && setTimeout(() => controller.abort(), input.timeoutMs);
  let message;
  try {
    // Streamed: long quizzes can exceed what a single non-streaming request allows.
    message = await client.beta.messages.stream({
      model: input.model,
      max_tokens: 64000,
      system: input.system,
      messages: [{ role: 'user', content: input.user }],
      output_config: { effort: input.effort ?? 'medium', format: { type: 'json_schema', schema: input.schema } },
      // If the model declines on a safety classifier, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    }, controller ? { signal: controller.signal, maxRetries: 0 } : undefined).finalMessage();
  } catch (error) {
    // The landing analyzer records its own sanitized diagnostic with the publication id.
    if (input.onFailure) {
      input.onFailure(controller?.signal.aborted ? 'timeout' : 'request', error instanceof Anthropic.APIError ? error.status : undefined);
      return null;
    }
    // The API's message says why (e.g. a key without a workspace); it never contains the key.
    if (error instanceof Anthropic.APIError) console.error('Claude request failed', error.status, error.error?.error?.message ?? error.message);
    else console.error('Claude request failed', error instanceof Error ? error.name : 'unknown');
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  const text = message.content.find(block => block.type === 'text');
  if (message.stop_reason !== 'end_turn' || !text || text.type !== 'text') {
    if (input.onFailure) input.onFailure(message.stop_reason === 'refusal' ? 'refusal' : 'incomplete');
    else console.error('Claude completion failed', message.stop_reason, message.stop_details?.category ?? '');
    return null;
  }
  try {
    return JSON.parse(text.text);
  } catch {
    if (input.onFailure) input.onFailure('invalidResponse');
    else console.error('Claude returned invalid JSON');
    return null;
  }
}
