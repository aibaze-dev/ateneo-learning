import { useQuickPostPurchase } from './useQuickPostPurchase.js';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { ArrowRight, Check, Gift, Play } from 'lucide-react';
import { api } from '@/lib/api.js';
import { Button } from '@/components/ui/button';
import { buyerAmount } from '../../shared/currencies.js';
import { isDefaultText } from '../../shared/locales/index.js';
import { postLabels, postOptions, purchaseText, wheelCopy } from '../../shared/purchase-copy.js';
import { postPurchaseContent, videoSource } from '../../shared/post-purchase.js';
import { onVisible } from './useEmailReturn.js';
import { stripeKey } from './CheckoutPayment.jsx';
import PostPurchaseModal from './PostPurchaseModal.jsx';
import PostPurchaseLabel, { PostPurchaseTrust } from './PostPurchaseLabel.jsx';
import PostPurchaseWheel from './PostPurchaseWheel.jsx';
import { Video } from './PurchaseVideo.jsx';
import { usePreviewSection } from './PreviewEditing.jsx';
import { useVisitorPrices } from './visitor-prices.js';
import { canSpin, openingModal, postPurchaseAmounts, postPurchaseCta, quickPurchaseCta, unlockedStage } from './post-purchase-funnel.js';

// Whether `ref`'s element is out of sight, to repeat it in the bar. Seen until the browser says
// otherwise, so the bar never flashes over a button already on screen.
function useOutOfSight(ref, stage) {
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setOut(!entry.isIntersecting));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, stage]);
  return out;
}

// The post-purchase offer as the main content of the buyer's page: the wheel, when the buyer has
// one to spin or already won with it; what the offer is, and its price today. With a discount, a
// bar repeats price and button on phones while the button is out of sight. `stage` is the price on
// screen; `busy`, that the wheel is turning and the price about to change. The panel's preview
// uses the same pitch with a simulated payment.
export function PostPurchasePitch({ quick, offer, currency, money = amount => buyerAmount(amount, currency), stage = unlockedStage(offer), showVideo = true, videoPosition, showWheel = canSpin(offer), canPurchase = true, busy = false, preview = false, onAccept, wheelTitle, ...wheelEvents }) {
  const edit = usePreviewSection();
  const media = useRef(null);
  const action = useRef(null);
  const actionHidden = useOutOfSight(action, stage);
  function openPayment() {
    media.current?.querySelector('video')?.pause();
    if (quick) quick.pay(); else onAccept?.();
  }
  const { postPurchase: copy, postPurchaseVideo: video, postPurchaseBenefits: benefits } = postPurchaseContent(offer.content);
  const labels = postLabels(offer.content);
  const options = postOptions(offer.content);
  const { previous, total, percent, savings } = postPurchaseAmounts(offer, stage, money);
  const wheel = wheelCopy(offer.content?.language);
  const off = stage === 'final' && purchaseText(wheel, 'off', { porcentaje: percent });
  const won = stage === 'downsell';
  // The introductory dialog owns the player until it closes. Avoid loading a second
  // stream or embedded player underneath it on the first visit.
  const hasVideo = showVideo && video.enabled && Boolean(videoSource(video.url));
  const hasCover = options.showCover && Boolean(offer.coverUrl);
  const quickWheel = quick && won;
  const priceId = useId();
  const totalId = quickWheel ? priceId : undefined;
  const barTotalId = quickWheel ? `${priceId}-bar` : undefined;
  const cta = quickWheel ? quickPurchaseCta(quick, labels, previous) : quick?.label ?? postPurchaseCta(copy, stage);
  const blocked = !canPurchase || busy;
  const prices = id => <>{previous && <del>{previous}</del>}<strong id={id}>{total}</strong></>;
  // When the wheel is out, the buyer gets the discounted checkout as soon as it stops.
  const purchase = <>
    {!won && <PostPurchaseLabel stage={stage} previous={previous} content={offer.content} />}
    <p className="offer-pitch-price">{prices(totalId)}{savings && <span className="post-savings">{savings}</span>}</p>
    <Button ref={action} type="button" size="lg" className={won ? 'wheel-action offer-buy-pulse' : 'h-auto min-h-14 w-full py-3 text-base whitespace-normal'} onClick={openPayment} disabled={blocked} aria-describedby={totalId}>
      <span data-clarity-mask="true">{cta}</span><ArrowRight aria-hidden="true" />
    </Button>
    {quick && <button type="button" className="min-h-11 text-sm underline underline-offset-2" disabled={blocked} onClick={onAccept}>{quick.other}</button>}
    {options.showTrust && <PostPurchaseTrust labels={labels} quick={quick} disabled={blocked} className="offer-pitch-trust" />}
    {options.showPaymentNote && <p className="offer-pitch-note">{labels.paymentNote}</p>}
  </>;
  const wheelVisible = won || showWheel;
  const showBenefits = benefits.enabled && benefits.items.length > 0;
  const benefitsTitle = !benefits.title || isDefaultText('postPurchaseBenefits', 'title', benefits.title, offer.content?.language)
    ? labels.pageBenefitsTitle : benefits.title;
  const showCover = hasCover && !hasVideo;
  const showBody = !wheelVisible || showCover || offer.description;
  // The wheel is the first screen after dismissing the offer. Link straight to
  // the one full-size player or cover below it, even after the prize is won.
  function openMedia() {
    const target = media.current;
    if (!target) return;
    const player = target.querySelector('video');
    if (player?.paused) player.play()?.catch(() => {});
    (player ?? target.querySelector('iframe') ?? target).focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  }
  const thumbnail = wheelVisible && (hasVideo || showCover) && <button type="button" className="wheel-media"
    aria-label={hasVideo ? video.title || labels.videoTitle : offer.name} onClick={openMedia}>
    {hasCover && <img src={offer.coverUrl} alt="" />}
    {hasVideo && <Play aria-hidden="true" />}
  </button>;
  return <>
    {wheelVisible && <PostPurchaseWheel offer={offer} won={won} disabled={Boolean(quick?.busy)} thumbnail={thumbnail} titleRef={wheelTitle} {...wheelEvents}>
      <div className="wheel-checkout"><strong>{thumbnail}{offer.name}</strong>{purchase}</div>
    </PostPurchaseWheel>}
    {(showBody || hasVideo || showBenefits) && <article className="thanks-card offer-pitch" aria-labelledby="offer-pitch-title">
      <header {...edit('postPurchase')} className="offer-pitch-head">
        {copy.eyebrow && <span className="thanks-kicker">{copy.eyebrow}</span>}
        <h2 id="offer-pitch-title">{offer.name}</h2>
      </header>
      {hasVideo && <div ref={media} className="offer-pitch-video">
        <Video key={video.url} video={video} labels={labels} position={videoPosition} preview={preview} />
      </div>}
      {showBody && <div className={`offer-pitch-body${showCover ? '' : ' is-plain'}`}>
        {showCover && <img ref={media} tabIndex={-1} className="offer-pitch-cover" src={offer.coverUrl} alt={offer.name} />}
        <div className="offer-pitch-buy">
          {offer.description && <p className="offer-pitch-text">{offer.description}</p>}
          {stage === 'final' && <p {...edit('postPurchaseFinal')} className="offer-pitch-won"><Gift aria-hidden="true" /><span>{options.showDiscount && <strong>{off}</strong>}{copy.finalText}</span></p>}
          {!wheelVisible && purchase}
        </div>
      </div>}
      {showBenefits && <section {...edit('postPurchaseBenefits')} className="offer-pitch-benefits">
        <h3>{benefitsTitle}</h3>
        {benefits.subtitle && <p>{benefits.subtitle}</p>}
        <ul>{benefits.items.map((item, index) => <li key={index}><Check aria-hidden="true" /><span><strong>{item.title}</strong>{item.description && <small>{item.description}</small>}</span></li>)}</ul>
      </section>}
    </article>}
    {percent > 0 && actionHidden && <div className="offer-bar">
      <p className="offer-pitch-price">{prices(barTotalId)}</p>
      <Button type="button" className={`h-auto min-h-12 py-2 whitespace-normal${won ? ' offer-buy-pulse' : ''}`} onClick={openPayment} disabled={blocked} aria-describedby={barTotalId}><span data-clarity-mask="true">{cta}</span></Button>
    </div>}
  </>;
}

// The offer on the buyer's page and the modal over it. `ready`: the celebration ended, so the
// modal may open. `paid` is the currency of the purchase, which the offer is charged in. `test`
// is an admin's test purchase: the whole flow, with nothing saved and nothing to pay.
export default function PostPurchaseOffer({ onPaid, offer, pixelIds, flow, sessionId, via, colors, paid, ready, fromEmail = false, test = false }) {
  const spinWheel = useMutation(api.postPurchase.spin);
  const prices = useVisitorPrices({ store: { currency: offer.currency } }, { currency: paid ?? offer.currency });
  // A test purchase has no order to keep the discount on.
  const [testSpun, setTestSpun] = useState(false);
  const current = testSpun ? { ...offer, stage: 'downsell' } : offer;
  // The server unlocks the price before the wheel stops: the page waits for it.
  const [spinning, setSpinning] = useState(false);
  const [modal, setModal] = useState(() => openingModal(offer, fromEmail && !test));
  const viewed = useMutation(api.postPurchase.viewed);
  const [visible, setVisible] = useState(false);
  const shown = useRef(false);
  // The wheel comes out when the buyer closes the first modal, and stays.
  const [wheelOut, setWheelOut] = useState(!modal.open);
  useEffect(() => {
    if (test || !ready || !sessionId || shown.current) return;
    return onVisible(() => {
      shown.current = true;
      // The discount may have improved while the tab was in the background.
      if (fromEmail) {
        const next = openingModal(offer, true);
        setModal(next);
        setWheelOut(!next.open);
      }
      setVisible(true);
      viewed({ sessionId }).catch(() => {});
    });
  }, [sessionId, ready, test, viewed, offer, fromEmail]);
  const wheelTitle = useRef(null);
  const videoPosition = useRef(null);
  const bringWheel = useRef(false);
  const canPurchase = Boolean(stripeKey) && !test;
  const stage = spinning ? 'offer' : unlockedStage(current);
  const dismissedPending = useRef(false);
  const openForm = useCallback((failed = false) => {
    if (failed && dismissedPending.current) return;
    setModal({ open: true, stage, pay: true, failed });
  }, [stage]);
  const quick = useQuickPostPurchase({
    sessionId, offer: current, stage: unlockedStage(current), prices, via, pixelIds, flow, onPaid, onForm: openForm,
    enabled: canPurchase && !fromEmail && Boolean(onPaid),
  });
  useEffect(() => { if (!quick?.pending) dismissedPending.current = false; }, [quick?.pending]);
  // Drop an old form when another view has already improved the price.
  useEffect(() => {
    if (spinning || quick?.busy) return;
    setModal(previous => previous.open && previous.stage !== stage && !(previous.stage === 'wheel' && stage === 'offer')
      ? { open: true, stage, pay: false } : previous);
  }, [stage, spinning, quick?.busy]);

  // Closing the modal shows the buyer the wheel: the first time, and with the prize won in it.
  function changeModal(next, { won = false } = {}) {
    if (!next.open && quick?.pending) dismissedPending.current = true;
    if (!next.open) { bringWheel.current = !wheelOut || won; setWheelOut(true); }
    setModal(next);
  }
  // Once the modal is gone and the page scrolls again.
  function showWheel() {
    const title = wheelTitle.current;
    if (!bringWheel.current || !title) return;
    bringWheel.current = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    title.focus({ preventScroll: true });
    title.closest('section').scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'start' });
  }
  const wheel = {
    onSpin: async () => { if (test) setTestSpun(true); else await spinWheel({ sessionId }); },
    onBusyChange: setSpinning,
  };
  return <>
    <PostPurchasePitch quick={spinning ? null : quick} offer={current} currency={offer.currency} money={prices.money} stage={stage} videoPosition={videoPosition} showVideo={wheelOut} showWheel={wheelOut && (spinning || canSpin(current))} canPurchase={canPurchase} busy={spinning || quick?.busy}
      onAccept={() => openForm()} wheelTitle={wheelTitle} {...wheel} onWon={() => {}} />
    {ready && (test || visible) && <PostPurchaseModal quick={quick} pixelIds={pixelIds} flow={flow} videoPosition={videoPosition} offer={current} sessionId={sessionId} via={via} paid={paid} colors={colors} fromEmail={fromEmail} canPurchase={canPurchase} modal={modal} onModal={changeModal} onClosed={showWheel} spinning={spinning} {...wheel} />}
  </>;
}
