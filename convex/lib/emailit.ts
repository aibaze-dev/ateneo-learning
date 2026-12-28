import type { Infer } from 'convex/values';
import type { verificationResult } from '../schema';
import { emailKey } from './buyer_email';

export type VerificationResult = Infer<typeof verificationResult>;
export const VERIFICATION_TIMEOUT_MS = 50_000;
export const emailitEnabled = () => Boolean(process.env.EMAILIT_API_KEY?.trim());
const negativeOrUnknown = (value: unknown) => value === false || value === null;

// "invalid" also covers syntax and missing MX, neither confirms a mailbox rejection.
// A null SMTP check means the server gave no clear answer to that particular question.
export function mailboxResult(body: unknown, key: string): VerificationResult {
  const reply = body as { email?: unknown; status?: string; mode?: string; result?: string; checks?: Record<string, unknown> };
  const checks = reply?.checks;
  if (reply?.status !== 'completed' || reply.mode !== 'full' || typeof reply.email !== 'string' ||
      emailKey(reply.email) !== key || !checks) return 'unavailable';
  if (checks.valid_syntax !== true || checks.has_mx_records !== true || checks.smtp_connect !== true ||
      checks.disposable !== false || !negativeOrUnknown(checks.catch_all) || !negativeOrUnknown(checks.inbox_full)) return 'uncertain';
  if (reply.result === 'disabled' && checks.disabled === true && negativeOrUnknown(checks.deliverable)) return 'emailit_disabled';
  if (!negativeOrUnknown(checks.disabled)) return 'uncertain';
  if (reply.result === 'invalid' && checks.deliverable === false) return 'emailit_invalid';
  if ((reply.result === 'safe' || reply.result === 'role') && checks.deliverable === true) return 'confirmed';
  return 'uncertain';
}

// Emailit charges before running the check. Never retry a lost acknowledgement.
export async function verifyMailbox(email: string): Promise<VerificationResult> {
  const apiKey = process.env.EMAILIT_API_KEY?.trim();
  if (!apiKey) return 'unavailable';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VERIFICATION_TIMEOUT_MS);
  try {
    const response = await fetch('https://api.emailit.com/v2/email-verifications', {
      method: 'POST', signal: controller.signal,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, mode: 'full' }),
    });
    if (response.status === 402) return 'no_credit';
    if (response.status !== 200) return 'unavailable';
    const body = await response.json();
    return controller.signal.aborted ? 'unavailable' : mailboxResult(body, emailKey(email));
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }
}
