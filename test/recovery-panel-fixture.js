import { emailSteps } from '../shared/email-calendar.js';

export function recoveryFixture(flow, now = Date.now()) {
  const post = flow === 'post';
  const steps = emailSteps(flow);
  const start = now - 3 * 86_400_000;
  const person = { key: 'ana@example.com', name: 'Ana López', orderId: 'order', at: start };
  const sends = steps.filter(step => !step.conditional && step.delayMs < now - start).map(({ step, delayMs }) => ({
    ...person, type: 'send', step, emailId: 'email' + step, at: start + delayMs,
  }));
  const source = sends.at(-1);
  const click = { ...source, type: 'click', destination: post ? 'post' : 'checkout', at: now - 200 };
  const payment = {
    ...source, type: 'payment', id: 'payment', purchaseId: 'purchase', kind: post ? 'assisted' : 'attributed',
    sentAt: source.at, creditAt: post ? source.at : click.at, at: now - 100,
    amount: 40000, currency: 'MXN', refunded: 10000, usd: post ? 750 : 1500,
  };
  const emails = steps.map(({ step, label, delayMs, conditional }) => {
    const sent = sends.find(send => send.step === step);
    return {
      step, label, dueAt: conditional ? null : start + delayMs, updatedAt: sent?.at, sentAt: sent?.at,
      emailId: sent?.emailId, status: sent ? 'sent' : conditional ? 'skipped' : null,
      error: conditional ? 'combined' : '', personalized: step !== 1, includesHelp: post && step === source.step,
    };
  });
  return {
    checkout: [{ ...person, type: 'checkout', abandoned: true }],
    sequence: [{ ...person, type: 'sequence', viewed: post, spun: post, paymentStarted: post,
      states: emails.map(({ step, status }) => ({ step, state: status === 'sent' ? 'sent' : status ? 'omitted' : 'bought' })) }],
    email: sends, click: post ? [] : [click], payment: [payment],
    detail: {
      ...person, startedAt: start, status: post ? 'paid' : 'expired', bought: true, emails, total: 2000, currency: 'USD',
      items: [{ name: 'Mi guía', role: 'main', price: 1500 }, { name: 'Agenda', role: 'upsell', price: 500 }],
      postOffer: { stage: 'final', name: 'Curso de práctica', currency: 'USD', price: 1000 },
      postAttemptStatus: 'paid', postViewedAt: start, postSpunAt: start, postPaymentStartedAt: start, postFinalAt: source.at,
    },
  };
}
