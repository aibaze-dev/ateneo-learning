import { describe, expect, it, vi } from 'vitest';
import { internal } from './api';
import { campaign, campaignEnv } from './campaign-fixture';
import { rows } from './helpers';
import { ATTRIBUTION_WINDOW_MS, POST_EMAIL_GAP_MS, POST_HELP_STEP, emailStep, emailSteps, emailSchedule, plannedEmails, legacyCartStep } from '../shared/email-calendar.js';
import { RECOVERY_PAUSE_MS } from '../shared/recovery.js';

campaignEnv();
const hour = 3_600_000;
const start = Date.UTC(2026, 10, 30, 10);
const due = (step, hours) => ({ step, dueAt: start + hours * hour });

describe('commercial email calendars', () => {
  it('uses stable step IDs, absolute deadlines and separate windows', () => {
    expect(emailSchedule('cart', start)).toEqual([due(1, 2 / 3), due(4, 6), due(2, 24), due(5, 72), due(3, 168)]);
    expect(emailSteps('cart').filter(step => step.promotion).map(step => step.step)).toEqual([5, 3]);
    expect(RECOVERY_PAUSE_MS).toBe(336 * hour);
    expect(ATTRIBUTION_WINDOW_MS).toBe(168 * hour);
    expect(POST_EMAIL_GAP_MS).toBe(hour);
    expect(emailSchedule('post', start)).toEqual([due(3, 12), due(1, 24), due(2, 48), due(4, 120)]);
    expect(emailStep('post', 5)).toBe(POST_HELP_STEP);
    expect(POST_HELP_STEP).toMatchObject({ conditional: true, delayMs: 40 * 60_000 });
    expect(emailSteps('post').filter(step => step.unlockFinal).map(step => step.step)).toEqual([2]);
  });

  it('reads only the old two or three steps and never fills in a partial calendar', () => {
    const order = { recoveryStartedAt: start, postEmailsStartedAt: start };
    expect(plannedEmails('cart', order)).toEqual([due(1, 2 / 3), due(2, 24)]);
    expect(plannedEmails('cart', { ...order, recoverySteps: 3 })).toEqual([due(1, 2 / 3), due(2, 24), due(3, 168)]);
    expect(plannedEmails('post', order)).toEqual([due(1, 24), due(2, 48)]);
    expect(plannedEmails('cart', { ...order, recoverySchedule: [due(4, 6)] })).toEqual([due(4, 6)]);
    expect(plannedEmails('post', { ...order, postSchedule: [] })).toEqual([]);
    expect(plannedEmails('cart', {})).toEqual([]);
    expect(plannedEmails('post', {})).toEqual([]);
    expect(plannedEmails('cart', { ...order, recoverySteps: 0 })).toEqual([]);
    expect(plannedEmails('cart', { ...order, recoverySteps: 5 })).toEqual([]);
    expect(legacyCartStep({ ...order, recoverySteps: 1 }, start + 24 * hour)).toBeNull();
    expect(legacyCartStep(order, start + hour)).toBe(1);
    expect(legacyCartStep(order, start + 24 * hour)).toBe(2);
    expect(legacyCartStep({ ...order, recoverySchedule: [] }, start + hour)).toBeNull();
    expect(legacyCartStep({}, start)).toBeNull();
  });

  it('accepts old jobs once, with no extra sends and the original 48-hour unlock', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const { t, storeId, offerId } = await campaign();
    const now = Date.now();
    const insert = (email, fields) => t.run(ctx => ctx.db.insert('orders', {
      storeId, offerId, attemptId: crypto.randomUUID(), currency: 'usd', total: 2700, items: [],
      buyer: { name: 'Ana', email }, buyerEmailKey: email, ...fields,
    }));
    const cart = await insert('cart@example.com', { status: 'expired', recoveryStartedAt: now - hour });
    const parent = await insert('post@example.com', { status: 'paid', postEmailsStartedAt: now - 48 * hour });
    const three = await insert('old@example.com', { status: 'expired', recoveryStartedAt: now - 168 * hour, recoverySteps: 3 });
    for (let i = 0; i < 2; i++) {
      await t.mutation(internal.recovery.sendAutomatic, { orderId: three, step: 3 });
      await t.mutation(internal.recovery.sendAutomatic, { orderId: cart });
      await t.mutation(internal.post_purchase_emails.sendStep, { orderId: parent, step: 2 });
    }
    expect((await rows(t, 'recoveryEmails')).map(row => row.sequence.step)).toEqual([3, 1]);
    expect((await rows(t, 'postPurchaseEmails')).map(row => row.step)).toEqual([2]);
    expect((await t.run(ctx => ctx.db.get(parent))).postFinalAt).toBeGreaterThanOrEqual(now);
  });
});
