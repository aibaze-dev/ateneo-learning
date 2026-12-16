import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { RESULT_STATES, postLabels } from '../../../shared/purchase-copy.js';
import { checkoutConfig } from '../../../shared/checkout-copy.js';
import { normalizeCheckout } from '../../../shared/checkout-content.js';
import { buyerAmount as money } from '../../../shared/currencies.js';
import { purchaseTheme } from '../../../shared/purchase-theme.js';
import { CheckoutPaymentPreview } from '@/storefront/CheckoutPayment.jsx';
import { PurchaseResult, PurchaseSection } from '@/storefront/PostPurchaseContent.jsx';
import PostPurchaseOfferCard, { PlainDescription, PlainTitle } from '@/storefront/PostPurchaseOfferCard.jsx';
import PostPurchaseWheel from '@/storefront/PostPurchaseWheel.jsx';
import { PostPurchasePitch } from '@/storefront/PostPurchasePage.jsx';
import { initialFunnel, afterDecline, canSpin, claimReopen, postOfferDeadline, postPurchaseStage } from '@/storefront/post-purchase-funnel.js';

// The buyer's page (/post-purchase), with and without the offer, as the checkout's editor shows it.
// No payment session or tracking is started by these preview actions.
export function PostPurchasePreview({ view, stage = 'offer', modal = true, state = 'offer', onStageChange }) {
  const [deadline] = useState(() => postOfferDeadline());
  const language = view.store?.language ?? '';
  const content = { ...view.content, ...normalizeCheckout(view.content, language) };
  const labels = postLabels(content, language);
  // The offer card reads its labels from its own content: it carries the store's language too.
  const offerContent = { ...view.content, language };
  const offer = view.postPurchaseOffer;
  const [dismissed, setDismissed] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [funnel, setFunnel] = useState(initialFunnel);
  const [shown, setShown] = useState(stage);
  const [won, setWon] = useState(false);
  const internalStage = useRef(null);
  // The last discount comes with an email: the page opens at that price, without a modal.
  const restart = () => { setDismissed(stage === 'final'); setAccepted(false); setShown(stage); setWon(stage === 'downsell'); setFunnel(initialFunnel()); };
  useEffect(() => { if (internalStage.current === stage) { internalStage.current = null; return; } restart(); }, [stage, state, modal]); // eslint-disable-line react-hooks/exhaustive-deps
  // The price the page shows behind the modal: until the wheel stops, the full one.
  const unlocked = shown === 'wheel' ? 'offer' : shown;
  const configuredOffer = { ...offer, content: offerContent, stage: unlocked };
  function showStage(next) { setShown(next); setAccepted(false); setDismissed(false); if (onStageChange) { internalStage.current = next; onStageChange(next); } }
  const dismiss = () => { setDismissed(true); setAccepted(false); setWon(false); };
  function decline() {
    const next = afterDecline(configuredOffer, shown);
    if (next) showStage(next);
    else dismiss();
  }
  function reopen(trigger) {
    const next = claimReopen(configuredOffer, funnel, trigger);
    if (!next) return;
    setFunnel(next); showStage('wheel');
  }
  const example = role => product => ({ productName: product.name, title: '', role, ...(product.coverUrl ? { coverUrl: product.coverUrl } : {}) });
  const examples = view.offer ? [example('main')(view.offer.main), ...(view.offer.bonuses || []).map(example('bonus')), ...(view.offer.upsells || []).map(example('upsell'))] : [];
  const exampleItems = view.offer ? [{ name: view.offer.main.name, role: 'main', price: view.offer.main.price ?? 0 }, ...(view.offer.bonuses || []).map(product => ({ name: product.name, role: 'bonus', price: 0 })), ...(view.offer.upsells || []).map(product => ({ name: product.name, role: 'upsell', price: product.price ?? 0 }))] : [];
  const exampleOrder = exampleItems.length ? { items: exampleItems, total: exampleItems.reduce((sum, item) => sum + item.price, 0), currency: view.store?.currency } : null;
  const unavailableStage = (shown === 'downsell' || shown === 'wheel') && !offer?.downsellPrice;
  const showOffer = !RESULT_STATES.includes(state);
  const paymentCopy = checkoutConfig(view);
  const paying = accepted || ['payment', 'processing', 'payment-error', 'payment-loading'].includes(state);
  const showModal = offer && !unavailableStage && showOffer && (modal && !dismissed || accepted);
  const card = showModal && (shown === 'wheel'
    ? <PostPurchaseWheel offer={configuredOffer} onSpin={async () => {}} onWon={() => { setWon(true); showStage('downsell'); }} onDecline={dismiss} Title={PlainTitle} Description={PlainDescription} />
    : <PostPurchaseOfferCard offer={configuredOffer} currency={view.store.currency} stage={shown} won={won} deadline={deadline}
      preview previewState={state} busy={state === 'preparing'} error={state === 'error' ? labels.startError : ''} canPurchase
      onAccept={() => setAccepted(true)} onDecline={decline}
      payment={paying ? <CheckoutPaymentPreview askContact={false} copy={paymentCopy} state={state === 'processing' ? state : state === 'payment-error' ? 'error' : state === 'payment-loading' ? 'loading' : 'ready'} totalLabel={money(postPurchaseStage(offer, shown).price, view.store.currency)} /> : null} />);
  const pitch = offer && showOffer && !unavailableStage && <PostPurchasePitch offer={configuredOffer} currency={view.store.currency} preview
    onAccept={() => setAccepted(true)} onSpin={() => showStage('wheel')} />;
  return <div className="post-offer-preview">
    <PurchaseResult presentation={{ accentColor: content.style.accentColor, ...content.footer, language }} storeName={view.store?.name} offer={pitch || null}
      status={RESULT_STATES.includes(state) && !['saved', 'empty'].includes(state) ? state : 'paid'} emailed={state !== 'saved'} deliveries={state === 'empty' ? [] : examples} order={state === 'empty' ? null : exampleOrder} preview>
      {unavailableStage && offer && showOffer && <PurchaseSection><p className="purchase-notice">No hay un descuento de post-compra configurado: sin él no hay ruleta. Configuralo en Downsell para ver este paso con su precio real.</p></PurchaseSection>}
      {!offer && showOffer && <PurchaseSection><p className="purchase-notice">Activá la oferta post-compra y elegí un producto en «Oferta post-compra» para previsualizarla. Sin ella, el comprador ve esta página.</p></PurchaseSection>}
      {pitch && modal && dismissed && !accepted && canSpin(configuredOffer) && <PurchaseSection><div className="space-y-4 rounded-xl border p-5 text-sm leading-6"><p>El modal se cerró y la página queda con la oferta. Probá los disparadores que lo reabren en la ruleta.</p><div className="flex flex-wrap gap-3">{['visibility', 'mouse'].map(trigger => <button key={trigger} type="button" className="rounded-lg border p-3 disabled:opacity-40" disabled={!claimReopen(configuredOffer, funnel, trigger)} onClick={() => reopen(trigger)}>{trigger === 'visibility' ? 'Volver a la pestaña' : 'Salir con el mouse'}</button>)}</div></div></PurchaseSection>}
    </PurchaseResult>
    {showModal && <div className="post-offer-preview-overlay">
      <div role="dialog" aria-modal="false" aria-label={labels.offerDescription} className="offer-dialog post-offer-preview-dialog" style={purchaseTheme(content.style.accentColor)}>
        <button type="button" className="post-offer-preview-close" disabled={state === 'processing' || state === 'preparing'} aria-label={labels.close} onClick={dismiss}><X /></button>
        {card}
      </div>
    </div>}
  </div>;
}
