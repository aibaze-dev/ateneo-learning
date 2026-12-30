import { useLayoutEffect, useRef, useState } from 'react';
import { RESULT_STATES, postLabels } from '../../../shared/purchase-copy.js';
import { checkoutConfig } from '../../../shared/checkout-copy.js';
import { purchasePresentation } from '../../../shared/checkout-content.js';
import { presentationColors, purchaseTheme } from '../../../shared/purchase-theme.js';
import { PreviewDialog } from '@/components/ui/dialog';
import { CheckoutPaymentPreview } from '@/storefront/CheckoutPayment.jsx';
import { PurchaseResult, PurchaseSection } from '@/storefront/PostPurchaseContent.jsx';
import PurchaseCelebration from '@/storefront/PurchaseCelebration.jsx';
import PostPurchaseOfferCard, { PlainDescription, PlainTitle } from '@/storefront/PostPurchaseOfferCard.jsx';
import PostPurchaseWheel from '@/storefront/PostPurchaseWheel.jsx';
import { PostPurchasePitch } from '@/storefront/PostPurchasePage.jsx';
import { visitorPrices } from '@/storefront/visitor-prices.js';
import { canSpin, quickCardLabel, postOfferDeadline, postPurchaseStage } from '@/storefront/post-purchase-funnel.js';

const paymentStates = { payment: 'ready', processing: 'processing', 'payment-error': 'error', 'payment-loading': 'loading' };
const { money } = visitorPrices(null);

// The first receipt includes selected extras. After a second payment the server returns both
// sets of accesses and the receipt of that second order alone.
function previewPurchase(view, bought) {
  const { main, bonuses = [], upsells = [] } = view.offer;
  const products = [{ ...main, role: 'main' }, ...bonuses.map(item => ({ ...item, role: 'bonus' })),
    ...upsells.map(item => ({ ...item, role: 'upsell' }))];
  if (bought) products.push({ ...bought, role: 'post_purchase' });
  const deliveries = products.flatMap(product => (product.deliverables ?? [{ title: '' }]).map(link => ({
    ...link, productName: product.name, role: product.role, coverUrl: product.coverUrl,
  })));
  const items = (bought ? products.slice(-1) : products).map(({ name, role, price = 0 }) => ({ name, role, price }));
  return { deliveries, order: { items, total: items.reduce((sum, item) => sum + item.price, 0), currency: view.store.currency } };
}

// Uses the buyer's components, with a local spin and payment in place of Convex and Stripe.
export function PostPurchasePreview({ view, stage = 'offer', modal = stage === 'offer', withCard = true, state = 'offer', onStageChange }) {
  const { content, postPurchaseOffer: offer, store } = view;
  const presentation = { ...purchasePresentation(content, store.language), sender: view.sender };
  const labels = postLabels(content, store.language);
  const [phase, setPhase] = useState(state === 'celebration' ? 'celebrating' : 'done');
  const [deadline] = useState(() => postOfferDeadline());
  const open = modal || Boolean(paymentStates[state]) || ['preparing', 'error', 'videoError'].includes(state);
  const won = stage === 'downsell' && state === 'offer' && modal;
  const [bought, setBought] = useState(null);
  const [spinning, setSpinning] = useState(false);
  const videoPosition = useRef(null);
  const wheelTitle = useRef(null);
  const bringWheel = useRef(false);
  const page = useRef(null);
  const unlocked = stage === 'wheel' ? 'offer' : stage;
  const configuredOffer = { ...offer, content: { ...content, language: store.language }, stage: unlocked };
  const available = canSpin(configuredOffer);
  const unavailableStage = (stage === 'wheel' && !available) || (stage === 'downsell' && !offer?.downsellPrice);
  const showOffer = !bought && !RESULT_STATES.includes(state);
  const active = showOffer && offer && !unavailableStage;
  const locked = spinning || state === 'processing' || state === 'preparing';
  const { deliveries, order } = previewPurchase(view, bought);

  function showStage(next, inModal, nextState = 'offer') {
    onStageChange?.(next, nextState, inModal);
  }
  const accept = () => showStage(stage, true, 'payment');
  function dismiss() {
    if (locked) return;
    bringWheel.current = won || (stage === 'offer' && available);
    showStage(stage === 'offer' && available ? 'wheel' : stage, false);
  }
  useLayoutEffect(() => {
    if (open || !bringWheel.current) return;
    bringWheel.current = false;
    const title = wheelTitle.current;
    title?.focus({ preventScroll: true });
    title?.closest('section').scrollIntoView({ block: 'start' });
  }, [open]);
  function completePayment() {
    setBought({ ...offer, price: postPurchaseStage(offer, unlocked).price });
    showStage(stage, false, 'paid');
    setPhase('celebrating');
    page.current.ownerDocument.defaultView.scrollTo({ top: 0, behavior: 'instant' });
  }
  const copy = checkoutConfig(view);
  const total = active && money.named(postPurchaseStage(offer, unlocked).price);
  const quick = active && withCard && stage !== 'final' && state === 'offer' && !spinning ? {
    pay: completePayment, other: copy.otherPayment, label: quickCardLabel(copy, total, { brand: 'visa', last4: '4242' }),
  } : null;
  const turn = { onSpin: async () => {}, onBusyChange: setSpinning };
  const pitch = active && <PostPurchasePitch quick={quick} offer={configuredOffer} currency={store.currency} money={money} preview
    videoPosition={videoPosition} showVideo={!open || stage !== 'offer'} showWheel={stage === 'wheel'} busy={spinning} wheelTitle={wheelTitle} {...turn}
    onAccept={accept} onWon={() => showStage('downsell', false)} />;
  const payment = paymentStates[state] && active && <CheckoutPaymentPreview session askContact={false} copy={copy}
    state={paymentStates[state]} totalLabel={total} onPay={completePayment} />;
  const product = bought ?? view.offer.main;
  const cover = deliveries.find(link => link.role === 'main' && link.coverUrl)?.coverUrl ?? deliveries.find(link => link.coverUrl)?.coverUrl;
  const celebrating = phase === 'celebrating' || phase === 'leaving';
  return <div ref={page}>
    <PurchaseResult presentation={presentation} storeName={store.name} offer={pitch || null}
      status={RESULT_STATES.includes(state) && !['saved', 'empty'].includes(state) ? state : 'paid'} emailed={state !== 'saved'}
      deliveries={state === 'empty' ? [] : deliveries} order={state === 'empty' ? null : order} preview
      entrance={phase === 'celebrating' ? '' : phase === 'done' ? 'is-entering' : 'is-entering is-handoff'}>
      {unavailableStage && offer && showOffer && <PurchaseSection><p className="purchase-notice">Para ver este paso, configurá un descuento de post-compra y activá la ruleta.</p></PurchaseSection>}
      {!offer && showOffer && state !== 'celebration' && <PurchaseSection><p className="purchase-notice">Activá la oferta post-compra y elegí un producto para previsualizarla.</p></PurchaseSection>}
      {celebrating && <PurchaseCelebration productName={product.name} coverUrl={cover} presentation={presentation}
        onExitStart={() => setPhase('leaving')} onDone={() => {
          setPhase('arrived');
          if (state === 'celebration') showStage(stage, open);
        }} />}
    </PurchaseResult>
    {!celebrating && active && open && <PreviewDialog className="offer-dialog post-offer-dialog max-w-lg" style={purchaseTheme(presentationColors(presentation))}
      aria-label={labels.offerDescription} closeLabel={labels.close} locked={locked} onDismiss={dismiss}>
      {stage === 'wheel'
        ? <PostPurchaseWheel offer={configuredOffer} {...turn} onWon={() => showStage('downsell', true)}
            onDecline={dismiss} Title={PlainTitle} Description={PlainDescription} />
        : <PostPurchaseOfferCard offer={configuredOffer} currency={store.currency} money={money} stage={stage} won={won} deadline={deadline} videoPosition={videoPosition}
            preview previewState={state} busy={state === 'preparing'} error={state === 'error' ? labels.startError : ''} canPurchase
            quick={quick} onAccept={quick?.pay ?? accept} onOther={accept} onDecline={dismiss} payment={payment} />}
    </PreviewDialog>}
  </div>;
}
