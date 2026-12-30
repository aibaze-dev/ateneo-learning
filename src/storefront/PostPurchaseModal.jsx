import { buyerStep, reportBuyerError } from '@/lib/sentry.js';
import { postLabels, recoveryCopy } from '../../shared/purchase-copy.js';
import PostPurchaseWheel from './PostPurchaseWheel.jsx';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { useAction } from 'convex/react';
import { api } from '@/lib/api.js';
import { purchaseTheme } from '../../shared/purchase-theme.js';
import PostPurchaseOfferCard from '@/storefront/PostPurchaseOfferCard.jsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SessionPayment } from './CheckoutPayment.jsx';
import { sessionEnded } from '../../shared/checkout-session.js';
import { detectPlatform } from './device-type.js';
import { useVisitorPrices } from './visitor-prices.js';
import { trackInitiateCheckout, metaArgs } from '@/lib/pixel.js';
import { pixelAmount } from '../../shared/pixels.js';
import { claimExitIntent, leftDocument } from './exit-intent.js';
import { claimReopen, funnelStore, postOfferDeadline, postPurchaseStage } from './post-purchase-funnel.js';

// The modal over the buyer's page: the offer at the full price, once; the wheel, for whoever was
// leaving without spinning the one on the page; and the payment, which always happens here. The
// amounts are charged by the server. The page (PostPurchasePage.jsx) owns `modal`: whether it is
// open, its step and, with `pay`, that the buyer already accepted; and `spinning`, the turn of
// either wheel. `onClosed` comes once it is off the screen. `paid` is the currency the buyer paid
// the purchase in: the offer is written, and charged, in it.
export default function PostPurchaseModal({ quick, offer, pixelIds, flow, sessionId, via, colors, videoPosition, paid, fromEmail = false, canPurchase, modal, onModal, onClosed, spinning, onSpin, onBusyChange }) {
  // The receipt can predate a change of currency. The new offer carries its own.
  const { currency } = offer;
  const { open } = modal;
  const stage = spinning || (modal.stage === 'wheel' && offer.stage === 'offer') ? modal.stage : offer.stage ?? modal.stage;
  const blocked = Boolean(quick?.busy);
  // A network outage must never lock the buyer out of the original delivery.
  // The page owns reconciliation and keeps it running after this dialog closes.
  const confirming = blocked && !quick.pending;
  const labels = postLabels(offer.content);
  const checkout = checkoutConfig({ content: offer.content });
  const start = useAction(api.checkout.startPostPurchase);
  const [funnel, setFunnelState] = useState(() => funnelStore.read(sessionId));
  const [deadline] = useState(() => postOfferDeadline(sessionId));
  const [won, setWon] = useState(false);
  const [payment, setPayment] = useState(null);
  const { money, totalLabel, charge } = useVisitorPrices({ store: { currency } }, { currency: paid ?? currency });
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  // The price moved while the form was open: the buyer gets the current one, and is told why.
  const [repriced, setRepriced] = useState(false);
  const attempts = useRef(new Map());
  const starting = useRef(false);
  // Always the latest values, for the window listeners.
  const live = useRef({});
  live.current = { funnel, open, offer, spinning: spinning || blocked };

  function setFunnel(next) { setFunnelState(next); funnelStore.write(sessionId, next); }
  function show(next, how) {
    if (!next.open) buyerStep('session.closed');
    setPayment(null); setError(''); setRepriced(false); onModal(next, how);
  }
  const dismiss = () => { setWon(false); show({ open: false, stage, pay: false }, { won }); };

  // Coming back to the tab (once) or the mouse leaving the page (twice) reopens the modal on the
  // wheel, while it was not spun.
  useEffect(() => {
    // A page opened in a background tab was not left yet: the first look at it is not a return.
    let hidden = false;
    function reopen(trigger) {
      const { funnel: current, open: isOpen, offer: currentOffer, spinning: turning } = live.current;
      if (isOpen || turning) return;
      const claimed = claimReopen(currentOffer, current, trigger);
      if (!claimed) return;
      setFunnel(claimed);
      show({ open: true, stage: 'wheel', pay: false });
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { hidden = true; return; }
      if (hidden) { hidden = false; reopen('visibility'); }
    };
    const onLeave = event => {
      if (leftDocument(event, window) && !live.current.open && !live.current.spinning && claimExitIntent(`post-offer:${sessionId}`)) reopen('mouse');
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The page's button already is the buyer's «yes»: the modal opens on the payment.
  useEffect(() => { if (open && modal.pay && modal.stage === stage) accept(); }, [modal]); // eslint-disable-line react-hooks/exhaustive-deps

  async function accept() {
    if (blocked || starting.current || !canPurchase) return;
    starting.current = true;
    setBusy(true); setError('');
    const trace = buyerStep('session.start');
    // One attempt per step: retrying the same step reuses its order and Stripe session.
    let attempt = attempts.current.get(stage);
    // A step reopened after its session ran out starts a new order instead of showing it expired.
    if (attempt && sessionEnded(attempt.expiresAt)) attempt = null;
    try {
      if (!attempt) { attempt = { id: crypto.randomUUID(), failed: false }; attempts.current.set(stage, attempt); }
      const result = await start({
        parentSessionId: sessionId, ...metaArgs(offer), attemptId: attempt.id, ...detectPlatform(), via, elements: true,
        ...(stage !== 'offer' ? { downsell: true } : {}), ...(stage === 'final' ? { finalDownsell: true } : {}),
        ...(fromEmail ? { fromEmail: true } : {}), ...(attempt.failed ? { retry: true } : {}),
      });
      attempt.expiresAt = result.expiresAt;
      buyerStep('session.ready', { trace, orderId: result.orderId });
      setPayment({ stage, ...result });
      trackInitiateCheckout(pixelIds, flow, pixelAmount(result.total, result.currency, true));
    } catch (failure) {
      reportBuyerError('postpurchase-session', failure, { trace });
      if (attempt) attempt.failed = true;
      setError(labels.startError);
    }
    finally { starting.current = false; setBusy(false); }
  }

  // An expired session cannot be paid: the same step starts again with a new order.
  function renew() { attempts.current.delete(stage); setPayment(null); accept(); }
  function reprice() { setRepriced(true); renew(); }

  const { price } = postPurchaseStage(offer, stage);
  // A direct return opens on the payment summary, including the first render before accept().
  const openingPayment = modal.pay && modal.stage === stage && canPurchase && !blocked;
  const preparation = openingPayment && (error ? <div className="grid gap-3">
    <ErrorAlert>{error}</ErrorAlert>
    <Button type="button" variant="outline" onClick={accept}>{checkout.retry}</Button>
  </div> : <p role="status" className="post-payment-loading">
    <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />{labels.preparing}
  </p>);
  // The modal cannot be dismissed while Stripe confirms the payment or the wheel turns.
  const guard = event => { if (confirming || paying || busy || spinning) event.preventDefault(); };

  return <Dialog open={open} onOpenChange={next => { if (!next && !confirming && !paying && !busy && !spinning) dismiss(); }}>
    <DialogContent closeLabel={labels.close} className="offer-dialog post-offer-dialog max-w-lg" style={purchaseTheme(colors)} onInteractOutside={guard} onEscapeKeyDown={guard} onCloseAutoFocus={onClosed}>
      {stage === 'wheel' ? <PostPurchaseWheel offer={offer} disabled={blocked} onSpin={onSpin} onBusyChange={onBusyChange} onWon={() => { setWon(true); show({ open: true, stage: 'downsell', pay: false }); }} onDecline={dismiss} Title={DialogTitle} Description={DialogDescription} />
      : <PostPurchaseOfferCard offer={offer} currency={currency} money={money} stage={stage} won={won} deadline={deadline} videoPosition={videoPosition} showVideo={!modal.pay} quick={modal.pay ? null : quick} busy={busy || blocked} error={error} canPurchase={canPurchase}
        onAccept={modal.pay ? accept : quick?.pay ?? accept} onOther={accept} onDecline={dismiss} Title={DialogTitle} Description={DialogDescription}
        payment={payment?.stage === stage ? <>
          {repriced && <p role="status">{recoveryCopy(offer.content?.language).changed}</p>}
          {fromEmail && offer.buyer && <p className="text-sm break-words" data-clarity-mask="true">{[offer.buyer.name, offer.buyer.email].filter(Boolean).join(' · ')}</p>}
          <SessionPayment initialRetry={modal.failed} onStale={reprice} redirectProof={sessionId} metaCapi={offer.metaCapi} pixelIds={pixelIds} flow={flow} copy={checkout} colors={colors} key={payment.clientSecret} clientSecret={payment.clientSecret} orderId={payment.orderId} sessionId={payment.sessionId} expiresAt={payment.expiresAt} onRenew={renew} total={charge(price).total} currency={charge(price).currency} totalLabel={totalLabel(price)} onPayingChange={setPaying} />
        </> : preparation} />}
    </DialogContent>
  </Dialog>;
}
