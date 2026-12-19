import { describe, it, expect, vi, afterEach } from 'vitest';
import { recoveryReport, recoveredAmounts } from '../shared/recovery-report.js';
import { emailSchedule } from '../shared/email-calendar.js';
import { api } from './api';
import { backend, signedIn, openStore } from './helpers';

const key = 'ana@example.com';
const send = { key, type: 'send', step: 1, emailId: 'a', orderId: 'o', at: 1 };
const payment = { ...send, type: 'payment', id: 'one', kind: 'attributed', usd: 2000, at: 20, amount: 40000, refunded: 0 };

describe('email performance', () => {
  it('uses original cents and cumulative refunds, rounding the reversed amount only once', () => {
    const mx = { currency: 'MXN', amount: 40000 };
    const order = { base: { currency: 'USD', amount: 2001 } };
    expect(recoveredAmounts(order, { ...mx, refundedAmount: 20000 }).usd).toBe(1000);
    expect(recoveredAmounts(order, { ...mx, status: 'refunded' }).usd).toBe(0);
    expect(recoveredAmounts({}, mx).usd).toBeNull();
    expect(recoveredAmounts({}, { currency: 'USD', amount: 1500 }).usd).toBe(1500);
  });

  it('keeps the latest named order independently of market response order and later anonymous clicks', () => {
    const first = { ...send, type: 'sequence', name: 'Ana', at: 1 };
    const second = { ...first, orderId: 'later', name: 'Ana López', at: 2 };
    const click = { ...send, type: 'click', at: 3 };
    for (const rows of [[first, click, second], [second, first, click], [first, second, click]]) {
      const report = recoveryReport('cart');
      for (const row of rows) report.addPage([row]);
      expect(report.finish().rows[0]).toMatchObject({ name: 'Ana López', at: 3 });
    }
  });

  it('keeps a fully refunded charge visible, excluding it from conversion and net revenue', () => {
    const report = recoveryReport('cart');
    report.addPage([send, { ...payment, usd: 0, refunded: payment.amount }]);
    const { total, funnel } = report.finish();
    expect(total).toMatchObject({ buyers: 0, converted: 0, conversion: 0, attributed: 0 });
    expect(total.payments).toHaveLength(1);
    expect(funnel.paid).toBe(0);
  });

  it('deduplicates across pages, protects the recipient cohort and never folds assisted into attributed', () => {
    const report = recoveryReport('cart');
    report.addPage([payment, { ...payment, id: 'two', kind: 'assisted', step: 2, emailId: 'prev', usd: 1500 }]);
    report.addPage([send, { ...send, step: 2, emailId: 'new' }, payment, { ...send, type: 'click' }, { ...send, type: 'click', at: 9 }]);
    const { total, rows, steps } = report.finish();
    expect(total).toMatchObject({ recipients: 1, sent: 2, buyers: 1, clicks: 1, attributed: 2000, assisted: 1500, conversion: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0].clicks).toHaveLength(2);
    expect(steps.find(s => s.step === 2)).toMatchObject({ conversion: 0, assisted: 1500 });
    expect(steps.find(s => s.step === 5).conversion).toBeNull();
  });
});

afterEach(() => vi.unstubAllEnvs());
it('paginates more than 300 sequences and credits a prior-month email without leaking its token or counting tests', async () => {
  const t = backend();
  vi.stubEnv('ADMIN_EMAILS', 'admin@example.com');
  const admin = await signedIn(t, 'admin@example.com');
  const { storeId, offerId, ids } = await openStore(admin, { name: 'Report', language: 'es', main: { key: 'main', name: 'Libro', price: 2000 } });
  const from = Date.UTC(2020,11,1), through = from + 10_000;
  const scope = { storeId, flow: 'cart' };
  const args = { ...scope, from, through, series: 'sequence', cursor: null };
  await expect(t.query(api.recovery_report.page, args)).rejects.toThrow();
  const first = await t.run(async ctx => {
    const order = {
      storeId, offerId, currency: 'USD', total: 2000, items: [{ name: 'Libro', role: 'main', price: 2000, productId: ids.main }],
      recoveryStartedAt: from, recoverySchedule: emailSchedule('cart', from), status: 'expired',
    };
    for (let i = 0; i < 303; i++) {
      const email = 'buyer' + i + '@example.com';
      await ctx.db.insert('orders', { ...order, attemptId: String(i), buyerEmailKey: email, buyer: { name: 'Ada', email } });
    }
    const orderId = await ctx.db.insert('orders', { ...order, attemptId: 'before', buyerEmailKey: key, recoveryStartedAt: from - 100, buyer: { name: 'Ana', email: key } });
    const emailId = await ctx.db.insert('recoveryEmails', {
      orderId, storeId, emailKey: key, to: key, sequence: { orderId, step: 1 }, sentAt: from - 10,
      returnToken: 'opaque-secret', delivery: { status: 'sent', attempts: 1, updatedAt: from - 10 },
    });
    const paidId = await ctx.db.insert('orders', { ...order, attemptId: 'paid', status: 'paid', buyerEmailKey: key, recoveryStartedAt: undefined, buyer: { name: 'Ana', email: key } });
    const tx = { orderId: paidId, storeId, status: 'paid', amount: 2000, currency: 'USD', deliveries: [], paidAt: from, livemode: true,
      emailCredit: { kind: 'assisted', at: from - 10, emailId, step: 1, flow: 'cart' } };
    await ctx.db.insert('transactions', tx);
    await ctx.db.insert('transactions', { ...tx, livemode: false });
    await ctx.db.insert('transactions', { ...tx, status: 'needs_review' });
    return orderId;
  });
  const report = recoveryReport('cart');
  for (const series of ['checkout','sequence','email','click','payment']) {
    let cursor = null;
    do {
      const result = await admin.query(api.recovery_report.page, { ...args, series, cursor });
      report.addPage(result.page);
      cursor = result.isDone ? null : result.continueCursor;
    } while (cursor);
  }
  const data = report.finish();
  expect(data.funnel).toMatchObject({ eligible: 303, test: 1, review: 1 });
  expect(data.rows).toHaveLength(304);
  expect(data.steps[0].states.error).toBe(303);
  expect(data.total).toMatchObject({ sent: 0, conversion: null, assisted: 2000, attributed: 0 });
  await expect(t.query(api.recovery_report.detail, { ...scope, orderId: first })).rejects.toThrow();
  const detail = await admin.query(api.recovery_report.detail, { ...scope, orderId: first });
  expect(detail.emails[0]).toMatchObject({ status: 'sent', step: 1 });
  expect(JSON.stringify([data,detail])).not.toContain('opaque-secret');
});

it('ties post sales to their parent and shows a combined email only once, including its help and clicks', async () => {
  const t = backend();
  vi.stubEnv('ADMIN_EMAILS', 'sales@example.com');
  const admin = await signedIn(t, 'sales@example.com');
  const { storeId, offerId, ids } = await openStore(admin, { name: 'Post', language: 'es', main: { key: 'main', name: 'Guía', price: 2000 } });
  const now = Date.now(), scope = { storeId, flow: 'post' };
  const orderId = await t.run(async ctx => {
    const order = {
      storeId, offerId, currency: 'USD', total: 2000, items: [{ name: 'Guía', role: 'main', price: 2000, productId: ids.main }],
      status: 'paid', buyerEmailKey: key, buyer: { email: key, name: 'Ana' },
    };
    const orderId = await ctx.db.insert('orders', { ...order, attemptId: 'mother', postEmailsStartedAt: now,
      postViewedAt: now, postSpunAt: now, postPaymentStartedAt: now, postSchedule: emailSchedule('post', now) });
    const child = await ctx.db.insert('orders', { ...order, attemptId: 'extra', parentOrderId: orderId });
    const emailId = await ctx.db.insert('postPurchaseEmails', { orderId, storeId, emailKey: key, to: key, step: 2,
      includesHelp: true, sentAt: now, returnToken: 'private', delivery: { status: 'sent', attempts: 1, updatedAt: now } });
    for (const navigationId of ['first','second']) {
      await ctx.db.insert('emailClicks', { storeId, flow: 'post', emailId, emailKey: key, parentOrderId: orderId,
        clickedAt: now, navigationId, destination: 'post', step: 2 });
    }
    await ctx.db.insert('transactions', { orderId: child, storeId, status: 'paid', amount: 2000, currency: 'USD', deliveries: [],
      paidAt: now, livemode: true, emailCredit: { kind: 'attributed', at: now, emailId, step: 2, flow: 'post' } });
    return orderId;
  });
  const report = recoveryReport('post');
  for (const series of ['sequence','email','click','payment']) {
    const result = await admin.query(api.recovery_report.page, { ...scope, from: now - 1, through: now, series, cursor: null });
    report.addPage(result.page);
  }
  const data = report.finish();
  expect(data.total).toMatchObject({ sent: 1, recipients: 1, clicks: 1, attributed: 2000, conversion: 1 });
  expect(data.funnel).toMatchObject({ viewed: 1, spun: 1, paymentStarted: 1, eligible: 1, paid: 1, direct: 0 });
  expect(data.rows[0].orders.map(order => order.orderId)).toEqual([orderId]);
  const detail = await admin.query(api.recovery_report.detail, { ...scope, orderId });
  expect(detail.emails.find(row => row.step === 2)).toMatchObject({ includesHelp: true, status: 'sent' });
  expect(detail.emails.find(row => row.step === 5)).toMatchObject({ error: 'combined', status: 'skipped' });
  expect(await admin.query(api.recovery_report.detail, { storeId, flow: 'cart', orderId })).toBeNull();
});
