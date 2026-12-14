import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { RESULT_STATES, postLabels } from '../../../shared/purchase-copy.js';
import { checkoutConfig } from '../../../shared/checkout-copy.js';
import { normalizeCheckout } from '../../../shared/checkout-content.js';
import { buyerAmount as money } from '../../../shared/currencies.js';
import { purchaseTheme } from '../../../shared/purchase-theme.js';
import { CheckoutPaymentPreview } from '@/storefront/CheckoutPayment.jsx';
import { PurchaseResult, PurchaseSection } from '@/storefront/PostPurchaseContent.jsx';
import PostPurchaseOfferCard from '@/storefront/PostPurchaseOfferCard.jsx';
import { initialFunnel, afterDecline, claimReopen, nextStage, postOfferDeadline, postPurchaseStage } from '@/storefront/post-purchase-funnel.js';

// The thank-you page and its post-purchase offer as the checkout's editor shows them.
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
  const initialPreviewFunnel = () => ({ ...initialFunnel(), declined: stage === 'final' ? ['offer', 'downsell'] : stage === 'downsell' ? ['offer'] : [] });
  const [funnel, setFunnel] = useState(initialPreviewFunnel);
  const [shown, setShown] = useState(stage);
  const [reopened, setReopened] = useState(stage === 'final');
  const internalStage = useRef(null);
  useEffect(() => { if (internalStage.current === stage) { internalStage.current = null; return; } setDismissed(false); setAccepted(false); setShown(stage); setFunnel(initialPreviewFunnel()); setReopened(stage === 'final'); }, [stage, state, modal]);
  const configuredOffer = { ...offer, content: offerContent };
  function showStage(next) { setShown(next); if (onStageChange) { internalStage.current = next; onStageChange(next); } }
  function decline() {
    const result = afterDecline(configuredOffer, funnel, shown, reopened);
    setFunnel(result.funnel); setAccepted(false);
    if (result.stage) showStage(result.stage);
    else setDismissed(true);
  }
  function dismiss() {
    setFunnel(current => ({ ...current, declined: current.declined.includes(shown) ? current.declined : [...current.declined, shown] }));
    setDismissed(true); setAccepted(false);
  }
  function reopen(trigger) {
    const next = claimReopen(configuredOffer, funnel, trigger);
    if (!next) return;
    setFunnel(next); setReopened(true); setDismissed(false); setAccepted(false); showStage(nextStage(configuredOffer, next));
  }
  const example = role => product => ({ productName: product.name, title: '', role, ...(product.coverUrl ? { coverUrl: product.coverUrl } : {}) });
  const examples = view.offer ? [example('main')(view.offer.main), ...(view.offer.bonuses || []).map(example('bonus')), ...(view.offer.upsells || []).map(example('upsell'))] : [];
  const exampleItems = view.offer ? [{ name: view.offer.main.name, role: 'main', price: view.offer.main.price ?? 0 }, ...(view.offer.bonuses || []).map(product => ({ name: product.name, role: 'bonus', price: 0 })), ...(view.offer.upsells || []).map(product => ({ name: product.name, role: 'upsell', price: product.price ?? 0 }))] : [];
  const exampleOrder = exampleItems.length ? { items: exampleItems, total: exampleItems.reduce((sum, item) => sum + item.price, 0), currency: view.store?.currency } : null;
  const unavailableStage = shown === 'downsell' && !offer?.downsellPrice;
  const showOffer = !RESULT_STATES.includes(state);
  const paymentCopy = checkoutConfig(view);
  const card = offer && !unavailableStage && <PostPurchaseOfferCard offer={{ ...offer, content: offerContent }} currency={view.store.currency} stage={shown} deadline={deadline}
    preview previewState={state} busy={state === 'preparing'} error={state === 'error' ? labels.startError : ''} canPurchase
    onAccept={() => setAccepted(true)} onDecline={decline}
    payment={accepted || ['payment', 'processing', 'payment-error', 'payment-loading'].includes(state) ? <CheckoutPaymentPreview askContact={false} copy={paymentCopy} state={state === 'processing' ? state : state === 'payment-error' ? 'error' : state === 'payment-loading' ? 'loading' : 'ready'} totalLabel={money(postPurchaseStage(offer, shown).price, view.store.currency)} /> : null} />;
  return <div className="post-offer-preview">
    <PurchaseResult presentation={{ accentColor: content.style.accentColor, ...content.footer, language }} storeName={view.store?.name}
      status={RESULT_STATES.includes(state) && !['saved', 'empty'].includes(state) ? state : 'paid'} emailed={state !== 'saved'} deliveries={state === 'empty' ? [] : examples} order={state === 'empty' ? null : exampleOrder} preview>
      {unavailableStage && offer && showOffer && <PurchaseSection><p className="purchase-notice">No hay un descuento de post-compra configurado para este mercado. Configuralo en Downsell para previsualizar esta variante con su precio real.</p></PurchaseSection>}
      {!offer && showOffer && <PurchaseSection><p className="purchase-notice">Activá la oferta post-compra y elegí un producto en «Oferta post-compra» para previsualizar este modal.</p></PurchaseSection>}
      {offer && !modal && showOffer && !dismissed && <PurchaseSection label={labels.offerDescription}><div className="offer-dialog post-offer-preview-dialog is-inline" style={purchaseTheme(content.style.accentColor)}>{card}</div></PurchaseSection>}
      {dismissed && showOffer && <PurchaseSection><div className="space-y-4 rounded-xl border p-5 text-sm leading-6"><p>El modal se cerró. Probá los disparadores de reapertura o volvé a elegir una variante desde el mapa.</p><div className="flex flex-wrap gap-3">{['visibility', 'mouse'].map(trigger => <button key={trigger} type="button" className="rounded-lg border p-3 disabled:opacity-40" disabled={!claimReopen(configuredOffer, funnel, trigger)} onClick={() => reopen(trigger)}>{trigger === 'visibility' ? 'Simular regreso a la pestaña' : 'Simular salida con el mouse'}</button>)}</div></div></PurchaseSection>}
    </PurchaseResult>
    {offer && !unavailableStage && modal && showOffer && !dismissed && <div className="post-offer-preview-overlay">
      <div role="dialog" aria-modal="false" aria-label={labels.offerDescription} className="offer-dialog post-offer-preview-dialog" style={purchaseTheme(content.style.accentColor)}>
        <button type="button" className="post-offer-preview-close" disabled={state === 'processing' || state === 'preparing'} aria-label={labels.close} onClick={dismiss}><X /></button>
        {card}
      </div>
    </div>}
  </div>;
}
