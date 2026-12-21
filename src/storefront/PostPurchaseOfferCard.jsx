import { postLabels, postOptions, purchaseText, wheelCopy } from '../../shared/purchase-copy.js';
import { quizCopy } from '../../shared/quiz-copy.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { checkoutTimeLeft } from '@/storefront/checkout-signals.js';
import { ArrowRight, Check, Clock3, LoaderCircle, LockKeyhole, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { buyerAmount } from '../../shared/currencies.js';
import { POST_PURCHASE_CONTENT, postPurchaseContent, videoSource } from '../../shared/post-purchase.js';
import { usePreviewSection } from './PreviewEditing.jsx';
import { WheelPrize } from './PostPurchaseWheel.jsx';
import { Video } from './PurchaseVideo.jsx';
import { postPurchaseStage } from './post-purchase-funnel.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';

export const PlainTitle = props => <h2 data-slot="dialog-title" className="text-2xl font-semibold tracking-tight" {...props} />;
function OfferTimer({ deadline, label }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let tick;
    function update() {
      const time = Date.now();
      setNow(time);
      if (time >= deadline) clearInterval(tick);
    }
    tick = setInterval(update, 1000);
    update();
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', update); };
  }, [deadline]);
  return <div className="post-offer-timer" role="timer" aria-label={label} aria-live="off">
    <Clock3 aria-hidden="true" />{checkoutTimeLeft(deadline, now)}
  </div>;
}
export const PlainDescription = ({ className = '', ...props }) => <p data-slot="dialog-description" className={`leading-7 text-muted-foreground ${className}`} {...props} />;

// Content of the post-purchase modal: the thank-you page shows it inside a dialog and the
// panel preview inside a mock of that dialog. `payment` replaces the buttons once accepted.
// `money` writes the prices; without it they are in `currency`, the store's. `won`: the buyer comes
// from the wheel, so the card opens with what it gave them.
export default function PostPurchaseOfferCard({ offer, currency, money = amount => buyerAmount(amount, currency), stage, won = false, deadline, videoPosition, showVideo = true, preview = false, previewState = 'offer', busy = false, error = '', canPurchase = false, onAccept, onDecline, payment = null, editorSection, Title = PlainTitle, Description = PlainDescription }) {
  const edit = usePreviewSection();
  const titleRef = useRef(null);
  const paying = Boolean(payment);
  const previousStage = useRef(stage);
  const [failedCover, setFailedCover] = useState(null);
  // The wheel is another component: its result arrives with a new card, so it takes the focus too.
  useLayoutEffect(() => {
    if (previousStage.current === stage && !won && !paying) return;
    previousStage.current = stage;
    const heading = titleRef.current;
    const dialog = heading?.closest('[role="dialog"]');
    if (!dialog) return;
    heading.focus({ preventScroll: true });
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    dialog.scrollTo({ top: 0, behavior: reducedMotion || paying ? 'instant' : 'smooth' });
  }, [stage, won, paying]);
  const { postPurchase: copy, postPurchaseVideo: video, postPurchaseBenefits: benefits } = postPurchaseContent(offer.content);
  const labels = postLabels(offer.content);
  const options = postOptions(offer.content);
  const defaults = POST_PURCHASE_CONTENT.postPurchase;
  const { price, percent } = postPurchaseStage(offer, stage);
  const total = money.named?.(price) ?? money(price);
  const discounted = stage !== 'offer';
  const final = stage === 'final';
  const title = final ? copy.finalTitle || defaults.finalTitle : discounted ? copy.downsellTitle || offer.name : offer.name;
  const subtitle = final ? copy.finalText : discounted ? copy.downsellText : offer.description;
  const ctaText = won ? purchaseText(wheelCopy(offer.content?.language), 'pay', { importe: total })
    : final ? copy.finalCtaText || defaults.finalCtaText : discounted ? copy.downsellCtaText || defaults.downsellCtaText : labels.introCta;
  const hasVideo = showVideo && video.enabled && Boolean(videoSource(video.url));
  const intro = !discounted;
  const [before, after] = labels.introTitle.split('{producto}');
  const cover = options.showCover && offer.coverUrl !== failedCover ? offer.coverUrl : null;
  const coverImage = cover && <img src={cover} alt="" onError={() => setFailedCover(cover)} />;
  // The buyer has already read the pitch. Keep the product, price and separate
  // charge visible without pushing Stripe below another copy of the sales text.
  if (payment) return <>
    <div className="post-payment-summary">
      {coverImage}
      <div>
        {discounted && options.showDiscount && <p className="text-xs font-bold uppercase text-primary">{purchaseText(labels, 'discount', { porcentaje: percent })}</p>}
        <Title ref={titleRef} tabIndex={-1}>{offer.name}</Title>
        <p className="flex flex-wrap items-baseline gap-x-2">
          {discounted && <del className="text-sm text-muted-foreground">{money(offer.price)}</del>}
          <strong className="text-2xl">{total}</strong>
        </p>
      </div>
      <Description className={options.showPaymentNote ? 'text-sm' : 'sr-only'}>{options.showPaymentNote ? labels.paymentNote : labels.offerDescription}</Description>
    </div>
    {payment}
  </>;

  const player = !won && hasVideo && <Video key={video.url} video={video} autoPlay language={offer.content?.language} position={videoPosition} labels={labels} preview={preview} forceError={previewState === 'videoError'} />;
  const videoHint = preview && previewState === 'videoError' && !hasVideo && <p className="text-sm text-muted-foreground">Activá un video en Post-compra para revisar su mensaje de error.</p>;
  const benefitList = !won && benefits.enabled && benefits.items.length > 0 && <ul {...edit('postPurchaseBenefits')} className="grid gap-2 text-sm" aria-label={benefits.title || labels.benefitsTitle}>
    {benefits.items.map((item, index) => <li key={index} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /><span><strong className="font-semibold">{item.title}</strong>{item.description && <span className="text-muted-foreground"> — {item.description}</span>}</span></li>)}
  </ul>;
  const actions = <div className="offer-actions grid gap-2">
    <ErrorAlert>{error}</ErrorAlert>
    <Button type="button" size="lg" className={intro || won ? 'wheel-action offer-buy-pulse' : 'h-auto min-h-12 w-full py-3 text-base whitespace-normal'} onClick={onAccept} disabled={busy || !canPurchase}>
      {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
      {busy ? <span>{labels.preparing}</span> : intro ? <span className="offer-intro-cta">
        <span>{ctaText}<ArrowRight aria-hidden="true" /></span>
        {options.showPaymentNote && <small>{quizCopy(null, offer.content?.language).paymentNote}</small>}
      </span> : <><span>{ctaText}</span><ArrowRight aria-hidden="true" /></>}
    </Button>
    <Button type="button" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal" onClick={onDecline} disabled={busy || !onDecline}>{copy.declineText || defaults.declineText}</Button>
    {options.showTrust && <p className="flex flex-wrap justify-center gap-4 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1"><Zap className="size-3.5" aria-hidden="true" />{labels.access}</span><span className="inline-flex items-center gap-1"><LockKeyhole className="size-3.5" aria-hidden="true" />{labels.secure}</span></p>}
    {options.showPaymentNote && <p className="text-center text-xs text-muted-foreground">{labels.paymentNote}</p>}
  </div>;

  // Keep the full-size media in the invitation only. The payment form uses the compact summary.
  if (intro) return <div className="offer-intro">
    <div className="offer-intro-body">
      <header {...edit('postPurchase')}>
        <ol className="offer-intro-steps">
          <li><span aria-hidden="true">1</span>{labels.paidEyebrow}</li>
          <li aria-current="step"><span aria-hidden="true">2</span>{labels.offerStep}</li>
        </ol>
        <Title ref={titleRef} tabIndex={-1}>{before}<span>{title}</span>{after}</Title>
      </header>
      {player || (cover && <div className="offer-intro-cover">{coverImage}</div>)}
      <div className="offer-intro-details">
        {videoHint}
        <div className="offer-intro-summary">
          {(hasVideo || subtitle) && coverImage}
          {subtitle ? <Description>{subtitle}</Description> : <Description className="sr-only">{labels.offerDescription}</Description>}
        </div>
        {benefitList}
      </div>
    </div>
    <div className="offer-intro-decision">
      <div className="offer-intro-price">
        <strong>{total}</strong>
        {deadline && <OfferTimer deadline={deadline} label={storefrontCopy(offer.content?.language).offerCountdown} />}
      </div>
      {actions}
    </div>
  </div>;

  return <>
    <div {...edit(editorSection ?? (final ? 'postPurchaseFinal' : discounted ? 'postPurchaseDownsell' : 'postPurchase'))} className={won ? 'wheel-prize wheel-copy' : 'space-y-2 pr-8'}>
      {won ? <WheelPrize offer={offer} Title={Title} Description={Description} titleRef={titleRef} /> : <>
        {options.showDiscount && <p className="text-xs font-bold tracking-widest text-primary uppercase">{purchaseText(labels, 'discount', { porcentaje: percent })}</p>}
        <Title ref={titleRef} tabIndex={-1}>{title}</Title>
        {subtitle ? <Description>{subtitle}</Description> : <Description className="sr-only">{labels.offerDescription}</Description>}
      </>}
    </div>
    {videoHint}
    {player}
    <div className="flex gap-4">
      {cover && <img src={cover} onError={() => setFailedCover(cover)} alt="" className="h-24 w-18 shrink-0 rounded-lg object-cover" />}
      <div className="min-w-0 space-y-1">
        <p className="leading-snug font-semibold">{offer.name}</p>
        {!won && offer.description && <p className="text-sm text-muted-foreground">{offer.description}</p>}
        <p className="flex flex-wrap items-baseline gap-x-2">
          <del className="text-sm text-muted-foreground">{money(offer.price)}</del>
          <strong className="text-2xl">{total}</strong>
        </p>
      </div>
    </div>
    {benefitList}
    {actions}
  </>;
}
