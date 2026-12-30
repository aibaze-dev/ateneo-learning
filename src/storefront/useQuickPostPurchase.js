import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAction, useMutation } from 'convex/react';
import { api } from '@/lib/api.js';
import { metaArgs, trackInitiateCheckout } from '@/lib/pixel.js';
import { pixelAmount } from '../../shared/pixels.js';
import { checkoutConfig, checkoutText } from '../../shared/checkout-copy.js';
import { paymentDeclined, SESSION_MARGIN_MS } from '../../shared/checkout-session.js';
import { postPurchaseStage } from '../../shared/post-purchase.js';
import { postLabels } from '../../shared/purchase-copy.js';
import { matchesCheckout } from './confirm-checkout.js';
import { detectPlatform } from './device-type.js';
import { cardVisitFor, forgetCardVisit } from './card-visit.js';
import { savedPaymentMethod, stripeFor } from './CheckoutPayment.jsx';

// Race each request, never the whole pay function. A late result must not advance
// to the next step. Once confirmation can be in flight, only poll its session.
const TIMED_OUT = Symbol('timeout');
const REQUEST_TIMEOUT_MS = 15_000;
async function waitForResponse(request, ms = REQUEST_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(TIMED_OUT), ms); });
  try { return await Promise.race([request, timeout]); }
  finally { clearTimeout(timer); }
}

export function useQuickPostPurchase({ sessionId, offer, stage, prices, enabled, via, pixelIds, flow, onForm, onPaid }) {
  const preview = useAction(api.quickCheckout.preview);
  const authorize = useAction(api.quickCheckout.authorize);
  const outcome = useAction(api.quickCheckout.outcome);
  const start = useAction(api.checkout.startPostPurchase);
  const record = useMutation(api.checkout.recordPaymentActivity);
  const copy = checkoutConfig({ content: offer.content });
  const [card, setCard] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const submitting = useRef(false);
  const visit = enabled && stage !== 'final' && cardVisitFor(sessionId);
  const { price } = postPurchaseStage(offer, stage);
  const { total, currency } = prices.charge(price);
  const productId = offer.productId;
  const identity = JSON.stringify([sessionId, visit, productId, stage, currency, total]);
  const active = useRef(null);
  useLayoutEffect(() => {
    active.current = identity;
    return () => { active.current = null; };
  }, [identity]);

  // Read-only: the wheel, a remount or a background tab never opens a Stripe session.
  useEffect(() => {
    if (!visit || !productId) return;
    let ignore = false, timer;
    preview({ parentSessionId: sessionId, visit }).then(result => {
      if (ignore || !result || result.expiresAt <= Date.now()) return;
      const q = result.quote;
      if (q.stage !== stage || q.productId !== productId || q.currency !== currency || q.total !== total) return;
      setCard({ ...result, identity });
      timer = setTimeout(() => { if (!submitting.current) { forgetCardVisit(); setCard(null); } }, result.expiresAt - Date.now());
    }).catch(() => {});
    return () => { ignore = true; clearTimeout(timer); };
  }, [preview, identity, visit, sessionId, productId, stage, currency, total]);

  // After a lost response, poll the original session. Never call confirm again here.
  useEffect(() => {
    if (!pending) return;
    let ignore = false, timer;
    const release = () => { submitting.current = false; setBusy(false); setPending(null); };
    async function reconcile() {
      // Past the session's own deadline no answer can change. Stop asking and free the page
      // without opening another payment: the ordinary button rechecks this session on the server.
      const left = pending.until - Date.now();
      if (left <= 0) { forgetCardVisit(); return release(); }
      const result = await waitForResponse(outcome(pending.request), Math.min(REQUEST_TIMEOUT_MS, left)).catch(() => 'pending');
      if (ignore) return;
      if (result === 'paid') { forgetCardVisit(); onPaid(pending.request.childSessionId); }
      else if (result === 'retry') { release(); onForm(true); }
      else timer = setTimeout(reconcile, Math.min(4000, pending.until - Date.now()));
    }
    reconcile();
    return () => { ignore = true; clearTimeout(timer); };
  }, [pending, outcome, onPaid, onForm]);

  async function pay() {
    if (submitting.current || !visit || active.current !== card.identity) return;
    if (Date.now() >= card.expiresAt || cardVisitFor(sessionId) !== visit) return onForm();
    submitting.current = true;
    setBusy(true);
    const proof = { parentSessionId: sessionId, visit };
    const displayed = card.quote;
    const current = () => active.current === identity && cardVisitFor(sessionId) === visit;
    let checking;
    try {
      const child = await waitForResponse(start({
        parentSessionId: sessionId, quick: { visit, displayed }, via, elements: true,
        attemptId: crypto.randomUUID(), downsell: stage === 'downsell', ...detectPlatform(), ...metaArgs(offer),
      }));
      if (!current() || child.total !== total || child.currency !== currency) return;
      trackInitiateCheckout(pixelIds, flow, pixelAmount(total, currency, true));
      const stripe = await waitForResponse(stripeFor(copy.paymentLocale, child.orderId));
      const sdk = stripe.initCheckoutElementsSdk({
        clientSecret: child.clientSecret, adaptivePricing: { allowed: false }, elementsOptions: { savedPaymentMethod },
      });
      const loaded = await waitForResponse(sdk.loadActions());
      if (loaded.type !== 'success' || !current() || !matchesCheckout(loaded.actions.getSession(), displayed)) return;
      const request = { ...proof, childSessionId: child.sessionId };
      const waiting = { request, until: child.expiresAt + SESSION_MARGIN_MS };
      // The server may have recorded the start even if its response was lost.
      checking = waiting;
      const paymentMethod = await waitForResponse(authorize({ ...request, displayed }));
      checking = null;
      if (!paymentMethod || !current() || !matchesCheckout(loaded.actions.getSession(), displayed)) return;
      const id = crypto.randomUUID();
      const observe = kind => {
        try { record({ sessionId: child.sessionId, id, kind }).catch(() => {}); }
        catch { /* Payment activity is optional. */ }
      };
      observe('confirm');
      checking = waiting;
      const result = await waitForResponse(loaded.actions.confirm({ paymentMethod, redirect: 'if_required' }));
      if (result.type === 'success') {
        forgetCardVisit();
        onPaid(child.sessionId);
        return;
      }
      observe(paymentDeclined(result.error) ? 'decline_reported' : 'unconfirmed');
      setPending(waiting);
    } catch (error) {
      if (checking) setPending(checking);
      else if (error === TIMED_OUT && current()) {
        // Don't immediately start another checkout on an unresponsive connection.
        forgetCardVisit();
        setCard(null);
      }
    } finally {
      if (!checking) {
        submitting.current = false;
        setBusy(false);
        if (current()) onForm();
      }
    }
  }

  const available = card && card.identity === identity && card.expiresAt > Date.now();
  if (!busy && !available) return null;
  const amount = checkoutText(copy, 'pay', { importe: prices.totalLabel(price) });
  return {
    busy, pending: Boolean(pending), pay, other: copy.otherPayment,
    label: pending ? postLabels(offer.content).pendingTitle : busy ? copy.processing
      : amount + ' · ' + card.brand.toUpperCase() + ' •••• ' + card.last4,
  };
}
