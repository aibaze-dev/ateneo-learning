import { postLabels } from '../../shared/purchase-copy.js';
import PostPurchaseWheel from './PostPurchaseWheel.jsx';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { useEffect, useRef, useState } from 'react';
import { useAction } from 'convex/react';
import { api } from '@/lib/api.js';
import { purchaseTheme } from '../../shared/purchase-theme.js';
import PostPurchaseOfferCard from '@/storefront/PostPurchaseOfferCard.jsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SessionPayment } from './CheckoutPayment.jsx';
import { sessionEnded } from '../../shared/checkout-session.js';
import { detectDeviceType } from './device-type.js';
import { useVisitorPrices } from './visitor-prices.js';
import { claimExitIntent, leftDocument } from './exit-intent.js';
import { afterDecline, claimReopen, funnelStore, postOfferDeadline, postPurchaseStage } from './post-purchase-funnel.js';

// The modal over the buyer's page: the offer at the full price, the wheel after a «No», and the
// payment, which always happens here; the amounts are charged by the server. The page
// (PostPurchasePage.jsx) owns `modal`: whether it is open, its step and, with `pay`, that the
// buyer already accepted. `paid` is the currency the buyer paid the purchase in: the offer is
// written, and charged, in it.
export default function PostPurchaseModal({ offer, sessionId, via, accentColor, paid, fromEmail = false, canPurchase, modal, onModal, onSpin, onWon }) {
  // The receipt can predate a change of currency. The new offer carries its own.
  const { currency } = offer;
  const { open, stage } = modal;
  const labels = postLabels(offer.content);
  const start = useAction(api.checkout.startPostPurchase);
  const [funnel, setFunnelState] = useState(() => funnelStore.read(sessionId));
  const [deadline] = useState(() => postOfferDeadline(sessionId));
  const [won, setWon] = useState(false);
  const [payment, setPayment] = useState(null);
  const { money, totalLabel, charge } = useVisitorPrices({ store: { currency } }, { currency: paid ?? currency });
  const [busy, setBusy] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  const attempts = useRef(new Map());
  // Always the latest values, for the window listeners.
  const live = useRef({});
  live.current = { funnel, open, offer };

  function setFunnel(next) { setFunnelState(next); funnelStore.write(sessionId, next); }
  function show(next) { setPayment(null); setError(''); onModal(next); }
  const dismiss = () => { setWon(false); show({ open: false, stage, pay: false }); };
  function decline() {
    const next = afterDecline(offer, stage);
    if (next) show({ open: true, stage: next, pay: false });
    else dismiss();
  }

  // Coming back to the tab (once) or the mouse leaving the page (twice) reopens the modal on the
  // wheel, while it was not spun.
  useEffect(() => {
    let hidden = document.visibilityState === 'hidden';
    function reopen(trigger) {
      const { funnel: current, open: isOpen, offer: currentOffer } = live.current;
      if (isOpen) return;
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
      if (leftDocument(event, window) && !live.current.open && claimExitIntent(`post-offer:${sessionId}`)) reopen('mouse');
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The page's button already is the buyer's «yes»: the modal opens on the payment.
  useEffect(() => { if (open && modal.pay) accept(); }, [modal]); // eslint-disable-line react-hooks/exhaustive-deps

  async function accept() {
    if (busy || !canPurchase) return;
    setBusy(true); setError('');
    // One attempt per step: retrying the same step reuses its order and Stripe session.
    let attempt = attempts.current.get(stage);
    // A step reopened after its session ran out starts a new order instead of showing it expired.
    if (attempt && sessionEnded(attempt.expiresAt)) attempt = null;
    if (!attempt) { attempt = { id: crypto.randomUUID(), failed: false }; attempts.current.set(stage, attempt); }
    try {
      const result = await start({
        parentSessionId: sessionId, attemptId: attempt.id, deviceType: detectDeviceType(), via, elements: true,
        ...(stage !== 'offer' ? { downsell: true } : {}), ...(stage === 'final' ? { finalDownsell: true } : {}),
        ...(fromEmail ? { fromEmail: true } : {}), ...(attempt.failed ? { retry: true } : {}),
      });
      attempt.expiresAt = result.expiresAt;
      setPayment({ stage, ...result });
    } catch (failure) { attempt.failed = true; setError(labels.startError); }
    finally { setBusy(false); }
  }

  // An expired session cannot be paid: the same step starts again with a new order.
  function renew() { attempts.current.delete(stage); setPayment(null); accept(); }

  const { price } = postPurchaseStage(offer, stage);
  // The modal cannot be dismissed while Stripe confirms the payment or the wheel turns.
  const guard = event => { if (paying || busy || spinning) event.preventDefault(); };

  return <Dialog open={open} onOpenChange={next => { if (!next && !paying && !busy && !spinning) dismiss(); }}>
    <DialogContent closeLabel={labels.close} className="offer-dialog post-offer-dialog max-w-lg" style={purchaseTheme(accentColor)} onInteractOutside={guard} onEscapeKeyDown={guard}>
      {stage === 'wheel' ? <PostPurchaseWheel offer={offer} onSpin={onSpin} onBusyChange={setSpinning} onWon={() => { setWon(true); onWon(); show({ open: true, stage: 'downsell', pay: false }); }} onDecline={dismiss} Title={DialogTitle} Description={DialogDescription} />
      : <PostPurchaseOfferCard offer={offer} currency={currency} money={money} stage={stage} won={won} deadline={deadline} busy={busy} error={error} canPurchase={canPurchase}
        onAccept={accept} onDecline={decline} Title={DialogTitle} Description={DialogDescription}
        payment={payment?.stage === stage ? <SessionPayment copy={checkoutConfig({ content: offer.content, store: { language: offer.content?.language || undefined } })} accentColor={accentColor} key={payment.clientSecret} clientSecret={payment.clientSecret} sessionId={payment.sessionId} expiresAt={payment.expiresAt} onRenew={renew} total={charge(price).total} currency={charge(price).currency} totalLabel={totalLabel(price)} onPayingChange={setPaying} /> : null} />}
    </DialogContent>
  </Dialog>;
}
