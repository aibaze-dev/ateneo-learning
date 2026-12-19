import { emailSteps } from './email-calendar.js';
import { BASE_CURRENCY } from './currencies.js';

// Stripe reports cumulative refunds. Reverse the equivalent booked at checkout
// once, even if the refund arrived in pieces. Never apply today's exchange rate.
export function recoveredAmounts(order, payment) {
  const { amount, currency } = payment;
  const refunded = payment.status === 'refunded' ? amount : Math.min(amount, Math.max(0, payment.refundedAmount ?? 0));
  const base = currency === BASE_CURRENCY ? amount : order.base?.currency === BASE_CURRENCY ? order.base.amount : null;
  const usd = base === null || amount <= 0 ? null : base - Math.round(base * refunded / amount);
  return { amount, currency, refunded, usd };
}

function emailPerformance() {
  const recipients = new Set(), clicks = new Set(), sent = new Set(), buyers = new Set();
  const revenue = { attributed: 0, assisted: 0 };
  const payments = [];
  const omissions = { combined: 0, not_triggered: 0 };
  const states = { scheduled: 0, sending: 0, sent: 0, bought: 0, omitted: 0, error: 0 };
  return {
    state(id, reason) {
      states[id]++;
      if (id === 'omitted') {
        if (reason === 'not_triggered') omissions.not_triggered++;
        if (reason === 'combined' || reason === 'combining') omissions.combined++;
      }
    },
    send({ key, emailId }) { recipients.add(key); sent.add(emailId); },
    click({ key }) { clicks.add(key); },
    payment(item) {
      payments.push(item);
      if (item.amount > item.refunded) buyers.add(item.key);
      revenue[item.kind] += item.usd ?? 0;
    },
    finish() {
      // Payment dates govern money. Only a payment credited to a send in this
      // very cohort can enter its conversion rate, even on a repeat sequence.
      const converted = new Set(payments.filter(p => p.amount > p.refunded && sent.has(p.emailId) && recipients.has(p.key)).map(p => p.key)).size;
      return {
        sent: sent.size, recipients: recipients.size, clicks: clicks.size, buyers: buyers.size, converted,
        conversion: recipients.size ? converted / recipients.size : null,
        ...revenue, states, omissions, payments, missingUsd: payments.filter(p => p.usd === null).length,
      };
    },
  };
}

// One instance per market, flow, date range and fixed cutoff. Pages can arrive
// in any order. Only compact facts are collected. Sequence contents are fetched
// on demand for the selected person.
export function recoveryReport(flow) {
  const total = emailPerformance(), steps = emailSteps(flow).map(step => ({ ...step, stats: emailPerformance() }));
  const byStep = new Map(steps.map(item => [item.step, item.stats]));
  const people = new Map(), transactions = new Set();
  const funnel = Object.fromEntries(['started','contact','abandoned','eligible','viewed','spun','paymentStarted','paid','direct'].map(k => [k, new Set()]));
  let anonymous = 0, test = 0, review = 0;
  function person(row) {
    const { key, orderId, at } = row;
    if (!people.has(key)) people.set(key, { key, at, orders: new Set(), pending: [], payments: [], clicks: [], sent: 0, error: false });
    const record = people.get(key);
    record.at = Math.max(at, record.at);
    if (orderId) record.orders.add(orderId);
    if (row.name) record.name = row.name;
    if (row.error) record.error = true;
    return record;
  }
  function add(item) {
    const { type, key } = item;
    if (type === 'checkout') {
      if (!key) { anonymous++; return; }
      funnel.started.add(key);
      funnel.contact.add(key);
      if (item.abandoned) funnel.abandoned.add(key);
      return;
    }
    if (type === 'payment') {
      if (transactions.has(item.id)) return;
      transactions.add(item.id);
      if (item.test) { test++; return; }
      if (item.review) { review++; return; }
      if (!key) return;
      if (item.amount > item.refunded) {
        funnel.paid.add(key);
        if (!item.kind) funnel.direct.add(key);
      }
      if (!item.kind) return;
    }
    if (!key) return;
    if (type === 'sequence') {
      funnel.eligible.add(key);
      if (item.viewed) funnel.viewed.add(key);
      if (item.spun) funnel.spun.add(key);
      if (item.paymentStarted) funnel.paymentStarted.add(key);
      const record = person(item);
      for (const { step, state, dueAt, reason } of item.states ?? []) {
        if (state === 'scheduled' || state === 'sending') record.pending.push({ step, state, dueAt });
        if (state === 'error') record.error = true;
        total.state(state, reason);
        byStep.get(step)?.state(state, reason);
      }
      return;
    }
    const step = byStep.get(item.step);
    if (!step) return;
    const record = person(item);
    if (type === 'status') return;
    if (type === 'send') record.sent++;
    if (type === 'click') record.clicks.push(item);
    if (type === 'payment') record.payments.push(item);
    total[type](item);
    step[type](item);
  }
  return {
    addPage(rows) { for (const row of rows) add(row); },
    finish() {
      const rows = [...people.values()].sort((a, b) => b.at - a.at).map(row => ({ ...row, orders: [...row.orders].reverse(), pending: row.pending.sort((a, b) => a.dueAt - b.dueAt) }));
      return {
        total: total.finish(), steps: steps.map(({ stats, ...step }) => ({ ...step, ...stats.finish() })), rows,
        funnel: { ...Object.fromEntries(Object.entries(funnel).map(([key, set]) => [key, set.size])), anonymous, test, review },
      };
    },
  };
}
