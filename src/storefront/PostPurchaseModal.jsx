import { postLabels } from '../../shared/purchase-copy.js';
import { checkoutConfig } from '../../shared/checkout-copy.js';
import { useEffect, useRef, useState } from 'react';
import { useAction } from 'convex/react';
import { api } from '@/lib/api.js';
import { classicTheme } from '../../shared/classic-design.js';
import { postPurchaseStage } from '@/templates/PostPurchaseContent.jsx';
import PostPurchaseOfferCard from '@/templates/PostPurchaseOfferCard.jsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SessionPayment, stripeKey } from './CheckoutPayment.jsx';
import { sessionEnded } from '../../shared/checkout-session.js';
import { detectDeviceType } from './deviceType.js';
import { useBuyerPrices } from './buyerCurrency.js';
import { claimExitIntent, leftDocument } from './exitIntent.js';
import { afterDecline, claimReopen, funnelStore, nextStage, postOfferDeadline } from './postPurchaseFunnel.js';

// The post-purchase offer of the thank-you page, in a modal that opens on load.
// Payment happens inside the same modal; the amounts are charged by the server.
// `paid` is the currency the buyer paid the purchase in, when it was not the store's: the offer
// is written in it from the start, also where no payment form ran in this tab.
export default function PostPurchaseModal({ offer, sessionId, via, accentColor, subdomain, paid = null }) {
  // The receipt can predate a change of currency. The new offer carries its own.
  const { currency } = offer;
  const labels = postLabels(offer.content);
  const start = useAction(api.checkout.startPostPurchase);
  const [funnel, setFunnelState] = useState(() => funnelStore.read(sessionId));
  const [stage, setStage] = useState('offer');
  const [open, setOpen] = useState(true);
  const [deadline] = useState(() => postOfferDeadline(sessionId));
  const [reopened, setReopened] = useState(false);
  const [payment, setPayment] = useState(null);
  const { money, totalLabel, onPrices } = useBuyerPrices({ subdomain, currency, language: offer.content?.language, sessionId: payment?.sessionId, fallback: paid });
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  const attempts = useRef(new Map());
  // Always the latest values, for the window listeners.
  const live = useRef({});
  live.current = { funnel, open, offer };

  function setFunnel(next) { setFunnelState(next); funnelStore.write(sessionId, next); }

  function decline() {
    const result = afterDecline(offer, funnel, stage, reopened);
    setFunnel(result.funnel);
    setPayment(null); setError('');
    if (result.stage) setStage(result.stage);
    else setOpen(false);
  }

  // Closing with the X or outside counts as declining this step, without moving on.
  function dismiss() {
    if (!funnel.declined.includes(stage)) setFunnel({ ...funnel, declined: [...funnel.declined, stage] });
    setPayment(null); setError(''); setOpen(false);
  }

  // Coming back to the tab (once) or the mouse leaving the page (twice) reopens the
  // modal on the next step not declined yet.
  useEffect(() => {
    let hidden = document.visibilityState === 'hidden';
    function reopen(trigger) {
      const { funnel: current, open: isOpen, offer: currentOffer } = live.current;
      if (isOpen) return;
      const claimed = claimReopen(currentOffer, current, trigger);
      if (!claimed) return;
      setFunnel(claimed);
      setStage(nextStage(currentOffer, claimed));
      setPayment(null); setError(''); setReopened(true); setOpen(true);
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

  async function accept() {
    if (busy || !stage) return;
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
        ...(attempt.failed ? { retry: true } : {}),
      });
      attempt.expiresAt = result.expiresAt;
      setPayment({ stage, ...result });
    } catch (failure) { attempt.failed = true; setError(labels.startError); }
    finally { setBusy(false); }
  }

  // An expired session cannot be paid: the same step starts again with a new order.
  function renew() { attempts.current.delete(stage); setPayment(null); accept(); }

  if (!stage) return null;
  const { price } = postPurchaseStage(offer, stage);
  // While Stripe confirms the payment the modal cannot be dismissed.
  const guard = event => { if (paying || busy) event.preventDefault(); };

  return <Dialog open={open} onOpenChange={next => { if (next) setOpen(true); else if (!paying && !busy) dismiss(); }}>
    <DialogContent closeLabel={labels.close} className="classic-offer-dialog post-offer-dialog max-w-lg" style={classicTheme(accentColor)} onInteractOutside={guard} onEscapeKeyDown={guard}>
      <PostPurchaseOfferCard offer={offer} currency={currency} money={money} stage={stage} deadline={deadline} busy={busy} error={error} canPurchase={Boolean(stripeKey)}
        onAccept={accept} onDecline={decline} Title={DialogTitle} Description={DialogDescription}
        payment={payment?.stage === stage ? <SessionPayment copy={checkoutConfig({ content: offer.content, store: { language: offer.content?.language || undefined } })} key={payment.clientSecret} clientSecret={payment.clientSecret} sessionId={payment.sessionId} expiresAt={payment.expiresAt} onRenew={renew} total={price} currency={currency} totalLabel={totalLabel(price)} onPrices={onPrices} onPayingChange={setPaying} /> : null} />
    </DialogContent>
  </Dialog>;
}
