// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { close, flush } from '@sentry/react';
import { createSender } from '../src/lib/sentry-client.js';
import { presenceSessionId } from '../src/storefront/storage.js';

// Run the SDK's event processing and intercept the final envelope before any network I/O.
const send = vi.hoisted(() => vi.fn(async () => ({ statusCode: 200 })));
vi.mock('@sentry/react', async importOriginal => {
  const sdk = await importOriginal();
  return {
    ...sdk,
    init: options => sdk.init({ ...options, transport: () => ({ send, flush: async () => true }) }),
  };
});

it('sends only the presence ID as Sentry user even with storage blocked', async () => {
  const storage = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  try {
    const market = 'fixture';
    const visit = presenceSessionId(market);
    const capture = createSender('https://abc@ingest.sentry.io/1', () => ({ market }));
    capture({ message: 'fixture', tags: { market }, user: { id: 'other', email: 'private@example.com' } });
    await flush(1000);
    expect(visit).toMatch(/^[a-f0-9-]{36}$/);
    expect(send).toHaveBeenCalledOnce();
    const envelope = send.mock.calls[0][0];
    const event = envelope[1].find(([header]) => header.type === 'event')[1];
    expect(event.user).toEqual({ id: visit });
    expect(JSON.stringify(envelope)).not.toContain('private@example.com');
  } finally {
    storage.mockRestore();
    writes.mockRestore();
    await close(1000);
  }
});

it('filters credentials from the entire SDK envelope while preserving payment and React diagnostics', async () => {
  vi.resetModules();
  send.mockClear();
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
  window.history.replaceState({}, '', '/l/fixture/checkout');
  try {
    const { startBuyerMonitoring, buyerStep, reportBuyerError } = await import('../src/lib/sentry.js');
    startBuyerMonitoring();
    const orderId = 'j'.repeat(32);
    const trace = buyerStep('payment.submit', { orderId, livemode: true, labelDom: 'wrapped' });
    buyerStep('payment.confirm', { trace });
    reportBuyerError('stripe-confirm', {
      name: 'cs_test_private_secret_example',
      type: 'api_error', code: 'processing_error',
      message: 'Confirmation failed (Authorization: Basic ZGVtbzpkZW1v) req_demo42',
      cause: new Error('Upstream rejected Bearer private.token'),
      data: { code: 'backend_timeout' },
      request_log_url: 'https://dashboard.stripe.com/test/logs/req_demo42?token=private',
      stack: 'at confirm (' + location.origin + '/assets/checkout.js?token=private:10:7)\n' +
        'at sk_live_private (https://example.org/sdk.js:4:2)',
    }, { trace, step: 'confirm', livemode: true });
    reportBuyerError('render', new DOMException('insertBefore failed', 'NotFoundError'), {
      componentStack: 'at sk_test_private\nat PaymentForm (' + location.origin + '/assets/checkout.js#return=private:12:8)',
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const envelopes = send.mock.calls.map(([envelope]) => envelope);
    expect(JSON.stringify(envelopes)).not.toMatch(/private|ZGVtbzpkZW1v|cs_test_|sk_live_|sk_test_/i);
    const [stripe, render] = envelopes.map(envelope => envelope[1].find(([header]) => header.type === 'event')[1]);
    for (const event of [stripe, render]) {
      expect(event.user.id).toBe(presenceSessionId('fixture'));
      expect(event.tags).toMatchObject({ market: 'fixture', order_id: orderId, payment_attempt: trace.payment.id,
        stripe_mode: 'live', payment_step: 'confirm', pay_label_dom: 'wrapped' });
      expect(event.breadcrumbs.map(item => item.message)).toContain('payment.confirm');
    }
    expect(stripe.tags).toMatchObject({ stripe_request_id: 'req_demo42', stripe_code: 'processing_error', stripe_type: 'api_error' });
    expect(stripe.extra).toMatchObject({ backend_code: 'backend_timeout', cause: 'Upstream rejected [filtered]' });
    expect(stripe.exception.values[0]).toMatchObject({
      type: 'Error', value: 'Confirmation failed (Authorization: [filtered]) req_demo42',
      stacktrace: { frames: [{ lineno: 4, colno: 2 }, { function: 'confirm', lineno: 10, colno: 7 }] },
    });
    expect(render.tags).toMatchObject({ component: 'PaymentForm', dom_operation: 'insertBefore' });
    expect(render.extra.componentStack).toContain('/assets/checkout.js:12:8)');
    expect(render.fingerprint).toContain('PaymentForm');
  } finally {
    vi.unstubAllEnvs();
    await close(1000);
    vi.resetModules();
  }
});

it('keeps a checkout render failure and a Stripe exception linked in the actual SDK envelopes', async () => {
  send.mockClear();
  vi.stubEnv('VITE_SENTRY_DSN', 'https://abc@ingest.sentry.io/1');
  window.history.replaceState({}, '', '/l/fixture/checkout?session_id=cs_live_private');
  document.documentElement.classList.add('translated-ltr');
  try {
    const { startBuyerMonitoring, buyerStep, reportBuyerError } = await import('../src/lib/sentry.js');
    startBuyerMonitoring();
    const orderId = 'j'.repeat(32);
    buyerStep('session.ready', { orderId });
    const trace = buyerStep('payment.submit', { orderId, livemode: true, labelDom: 'wrapped' });
    const paymentAttempt = trace.payment.id;
    buyerStep('payment.confirm');
    const message = "Failed to execute 'insertBefore' on 'Node': The node is not a child of this node.";
    const error = new DOMException(message, 'NotFoundError');
    error.stack = 'NotFoundError: ' + message + '\n at insertOrAppendPlacementNode (' + location.origin + '/assets/app.js:18:51)';
    reportBuyerError('render', error, { componentStack: '\n    at LoaderCircle\n    at PaymentForm (' + location.origin + '/assets/checkout.js:7:1)' });
    reportBuyerError('stripe-confirm', new TypeError('Failed to fetch'), { trace, orderId, step: 'confirm', livemode: true });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const events = send.mock.calls.map(([envelope]) => envelope[1].find(([header]) => header.type === 'event')[1]);
    const [render, stripe] = events;
    expect(render.exception.values[0]).toMatchObject({
      type: 'NotFoundError', value: message, stacktrace: { frames: [{ function: 'insertOrAppendPlacementNode', lineno: 18 }] },
    });
    expect(render.tags).toMatchObject({ cause: 'render', priority: 'blocking', component: 'LoaderCircle', translation_marker: 'true', dom_operation: 'insertBefore', pay_label_dom: 'wrapped' });
    expect(render.fingerprint).toContain('insertBefore');
    expect(stripe.tags).not.toHaveProperty('dom_operation');
    expect(render.extra.componentStack).toContain('PaymentForm');
    expect(render.breadcrumbs.at(-1).message).toBe('error.render');
    expect(stripe.breadcrumbs.at(-1).message).toBe('error.stripe-confirm');
    expect(stripe.user.id).toBe(render.user.id);
    for (const event of events) {
      expect(event.tags).toMatchObject({ stripe_mode: 'live', order_id: orderId, payment_attempt: paymentAttempt, payment_step: 'confirm' });
      expect(event.fingerprint).not.toContain(paymentAttempt);
    }
    expect(JSON.stringify(events)).not.toContain('cs_live_private');
    window.history.replaceState({}, '', '/l/fixture/oferta');
    reportBuyerError('render', new Error('Failed to open offer'));
    await flush(1000);
    const offer = send.mock.calls[2][0][1].find(([header]) => header.type === 'event')[1];
    expect(offer.tags.stage).toBe('oferta');
    expect(offer.tags).not.toHaveProperty('payment_attempt');
    expect(offer.tags).not.toHaveProperty('order_id');
    expect(offer.tags).not.toHaveProperty('pay_label_dom');
    // A late result arrives while another market has a payment in progress.
    window.history.replaceState({}, '', '/l/second/oferta');
    document.documentElement.classList.remove('translated-ltr');
    const second = buyerStep('payment.submit', { orderId: 'k'.repeat(32), livemode: false, labelDom: 'plain' });
    buyerStep('payment.update_name', { trace: second });
    reportBuyerError('stripe-confirm', new Error('Delayed reply'), { trace, orderId, step: 'confirm', livemode: true });
    buyerStep('payment.thrown', { trace });
    reportBuyerError('render', new Error('Second render'));
    await flush(1000);
    const [late, next] = send.mock.calls.slice(3).map(([envelope]) => envelope[1].find(([header]) => header.type === 'event')[1]);
    expect(late.tags).toMatchObject({ market: 'fixture', stage: 'checkout', order_id: orderId, translation_marker: 'true',
      payment_attempt: paymentAttempt, payment_step: 'confirm', pay_label_dom: 'wrapped', stripe_mode: 'live' });
    expect(late.user.id).toBe(render.user.id);
    expect(late.breadcrumbs.map(item => item.message)).not.toContain('page.oferta');
    expect(next.user.id).not.toBe(render.user.id);
    expect(next.tags).toMatchObject({ market: 'second', stage: 'oferta', order_id: 'k'.repeat(32), translation_marker: 'false',
      payment_attempt: second.payment.id, payment_step: 'update_name', pay_label_dom: 'plain', stripe_mode: 'test' });
    expect(next.breadcrumbs.map(item => item.message)).toEqual(['page.oferta', 'payment.submit', 'payment.update_name', 'error.render']);
  } finally {
    document.documentElement.classList.remove('translated-ltr');
    vi.unstubAllEnvs();
    await close(1000);
  }
});
