import { postLabels, postOptions, purchaseText } from '../../shared/purchase-copy.js';
import { quizCopy } from '../../shared/quiz-copy.js';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useCountdown } from '@/storefront/checkout-signals.js';
import { ArrowRight, Check, Clock3, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { buyerAmount } from '../../shared/currencies.js';
import { POST_PURCHASE_CONTENT, postPurchaseContent, videoSource } from '../../shared/post-purchase.js';
import { usePreviewSection } from './PreviewEditing.jsx';
import { WheelPrize } from './PostPurchaseWheel.jsx';
import PostPurchaseLabel, { PostPurchaseTrust } from './PostPurchaseLabel.jsx';
import { Video } from './PurchaseVideo.jsx';
import { postPurchaseAmounts, postPurchaseCta } from './post-purchase-funnel.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';

export const PlainTitle = props => <h2 data-slot="dialog-title" className="text-2xl font-semibold tracking-tight" {...props} />;
function OfferTimer({ deadline, label }) {
  return <div className="post-offer-timer" role="timer" aria-label={label} aria-live="off">
    <Clock3 aria-hidden="true" />{useCountdown(deadline)}
  </div>;
}
export const PlainDescription = ({ className = '', ...props }) => <p data-slot="dialog-description" className={`leading-7 text-muted-foreground ${className}`} {...props} />;

// Keep both ways to pay and the decline button in view on short phones.
function useLabelInHeader(titleRef, enabled) {
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) return;
    const media = titleRef.current?.ownerDocument.defaultView?.matchMedia('(max-width: 640px) and (max-height: 560px)');
    if (!media) return;
    const update = () => setShort(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [enabled, titleRef]);
  return enabled && short;
}

// Content of the post-purchase modal: the thank-you page shows it inside a dialog and the
// panel preview inside a mock of that dialog. `payment` replaces the buttons once accepted.
// `money` writes the prices; without it they are in `currency`, the store's. `won`: the buyer comes
// from the wheel, so the card opens with what it gave them.
export default function PostPurchaseOfferCard({ quick, onOther, offer, currency, money = amount => buyerAmount(amount, currency), stage, won: justSpun = false, deadline, videoPosition, showVideo = true, preview = false, previewState = 'offer', busy = false, error = '', canPurchase = false, onAccept, onDecline, payment = null, editorSection, Title = PlainTitle, Description = PlainDescription }) {
  const won = justSpun && stage === 'downsell';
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
  const { previous, total, percent, savings } = postPurchaseAmounts(offer, stage, money);
  const totalId = useId();
  const saving = !paying && savings && <span className="post-savings">{savings}</span>;
  const prices = <p className="flex flex-wrap items-baseline gap-x-2">
    {previous && <del className="text-sm text-muted-foreground">{previous}</del>}
    <strong id={totalId} className={won && !paying ? 'text-2xl post-prize-total' : 'text-2xl'}>{total}</strong>
    {saving}
  </p>;
  const discounted = stage !== 'offer';
  const final = stage === 'final';
  const title = final ? copy.finalTitle || defaults.finalTitle : discounted ? copy.downsellTitle || offer.name : offer.name;
  const subtitle = final ? copy.finalText : discounted ? copy.downsellText : offer.description;
  const ctaText = postPurchaseCta(copy, stage);
  // The modal already shows the total above the action. Keep the payment status during confirmation.
  const quickCta = quick?.busy || quick?.pending ? quick.label
    : discounted && previous ? labels.quickBuyDiscount : labels.quickBuy;
  const hasVideo = showVideo && video.enabled && Boolean(videoSource(video.url));
  const intro = !discounted;
  const labelInHeader = useLabelInHeader(titleRef, Boolean(intro && !paying && previous));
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
        {prices}
      </div>
      <Description className={options.showPaymentNote ? 'text-sm' : 'sr-only'}>{options.showPaymentNote ? labels.paymentNote : labels.offerDescription}</Description>
    </div>
    {payment}
  </>;

  const player = !won && hasVideo && <Video key={video.url} video={video} autoPlay language={offer.content?.language} position={videoPosition} labels={labels} preview={preview} forceError={previewState === 'videoError'} />;
  const videoHint = preview && previewState === 'videoError' && !hasVideo && <p className="text-sm text-muted-foreground">Activá un video en Post-compra para revisar su mensaje de error.</p>;
  const priceLabel = <PostPurchaseLabel stage={stage} previous={previous} content={offer.content} />;
  const benefitList = !won && benefits.enabled && benefits.items.length > 0 && <div {...edit('postPurchaseBenefits')} className="grid gap-2 text-sm">
    <h3 className="font-bold">{labels.benefitsTitle}</h3>
    <ul className="grid gap-2">
      {benefits.items.slice(0, 3).map((item, index) => <li key={index} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /><strong className="font-semibold">{item.title}</strong></li>)}
    </ul>
  </div>;
  const actions = <div className="offer-actions grid gap-2">
    <ErrorAlert>{error}</ErrorAlert>
    <Button type="button" size="lg" className={intro || won ? 'wheel-action offer-buy-pulse' : 'h-auto min-h-12 w-full py-3 text-base whitespace-normal'} onClick={onAccept} disabled={busy || !canPurchase} aria-describedby={quick ? totalId : undefined}>
      {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
      {quick ? <span data-clarity-mask="true">{quickCta}</span> : busy ? <span>{labels.preparing}</span> : intro ? <span className="offer-intro-cta">
        <span>{ctaText}<ArrowRight aria-hidden="true" /></span>
        {options.showPaymentNote && <small>{quizCopy(null, offer.content?.language).paymentNote}</small>}
      </span> : <><span>{ctaText}</span><ArrowRight aria-hidden="true" /></>}
    </Button>
    {quick && <button type="button" className="min-h-11 text-sm underline underline-offset-2" onClick={onOther} disabled={busy}>{quick.other}</button>}
    <Button type="button" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal" onClick={onDecline} disabled={(busy && !quick?.pending) || !onDecline}>{quick?.pending ? labels.close : copy.declineText || defaults.declineText}</Button>
    {options.showTrust && <PostPurchaseTrust labels={labels} quick={quick} disabled={busy || !canPurchase} className="flex flex-wrap justify-center gap-4 text-xs text-muted-foreground" />}
    {options.showPaymentNote && <p className="text-center text-xs text-muted-foreground">{labels.paymentNote}</p>}
  </div>;

  // Keep the full-size media in the invitation only. The payment form uses the compact summary.
  if (intro) return <div className="offer-intro">
    <div className="offer-intro-body" role="region" aria-label={labels.offerStep} tabIndex={0}>
      <header {...edit('postPurchase')}>
        <ol className="offer-intro-steps">
          <li><span aria-hidden="true">1</span>{labels.paidEyebrow}</li>
          <li aria-current="step"><span aria-hidden="true">2</span>{labels.offerStep}</li>
        </ol>
        {labelInHeader && <>{priceLabel}{saving}</>}
        <Title ref={titleRef} tabIndex={-1}>{before}<span>{title}</span>{after}</Title>
        {subtitle ? <div className="offer-intro-summary">
          {hasVideo && coverImage}
          <Description>{subtitle}</Description>
        </div> : <Description className="sr-only">{labels.offerDescription}</Description>}
      </header>
      {player || (cover && <div className="offer-intro-cover">{coverImage}</div>)}
      {videoHint}
      {benefitList && <div className="offer-intro-details">{benefitList}</div>}
    </div>
    <div className="offer-intro-decision">
      <div className="offer-intro-price">
        {!labelInHeader && priceLabel}
        {previous && <del>{previous}</del>}
        <strong id={totalId}>{total}</strong>
        {deadline && <OfferTimer deadline={deadline} label={storefrontCopy(offer.content?.language).offerCountdown} />}
        {!labelInHeader && saving}
      </div>
      {actions}
    </div>
  </div>;

  return <>
    <div {...edit(editorSection ?? (final ? 'postPurchaseFinal' : discounted ? 'postPurchaseDownsell' : 'postPurchase'))} className={won ? 'wheel-prize wheel-copy' : 'space-y-2 pr-8'}>
      {won ? <WheelPrize offer={offer} Title={Title} Description={Description} titleRef={titleRef} justWon /> : <>
        {priceLabel}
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
        {prices}
      </div>
    </div>
    {benefitList}
    {actions}
  </>;
}
