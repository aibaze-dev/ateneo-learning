import { useState } from 'react';
import { useMutation } from 'convex/react';
import { ArrowRight, Check, Gift, LockKeyhole, Zap } from 'lucide-react';
import { api } from '@/lib/api.js';
import { Button } from '@/components/ui/button';
import { buyerAmount } from '../../shared/currencies.js';
import { postLabels, postOptions, purchaseText, wheelCopy } from '../../shared/purchase-copy.js';
import { postPurchaseContent, videoSource } from '../../shared/post-purchase.js';
import { stripeKey } from './CheckoutPayment.jsx';
import PostPurchaseModal from './PostPurchaseModal.jsx';
import { Video } from './PurchaseVideo.jsx';
import { usePreviewSection } from './PreviewEditing.jsx';
import { useVisitorPrices } from './visitor-prices.js';
import { canSpin, openingStage, postPurchaseStage, unlockedStage } from './post-purchase-funnel.js';

// The post-purchase offer as the main content of the buyer's page: what it is, its price today
// and the wheel while it was not spun. `stage` is the price on screen. The panel's preview shows
// it too, without `onAccept`.
export function PostPurchasePitch({ offer, currency, money = amount => buyerAmount(amount, currency), stage = unlockedStage(offer), showWheel = canSpin(offer), canPurchase = true, preview = false, onAccept, onSpin }) {
  const edit = usePreviewSection();
  const language = offer.content?.language;
  const { postPurchase: copy, postPurchaseVideo: video, postPurchaseBenefits: benefits } = postPurchaseContent(offer.content);
  const labels = postLabels(offer.content);
  const options = postOptions(offer.content);
  const wheel = wheelCopy(language);
  const { price, percent } = postPurchaseStage(offer, stage);
  const hasVideo = video.enabled && Boolean(videoSource(video.url));
  const hasCover = options.showCover && Boolean(offer.coverUrl);
  const cta = stage === 'final' ? copy.finalCtaText : stage === 'downsell' ? copy.downsellCtaText : copy.ctaText;
  return <article className="thanks-card offer-pitch" aria-labelledby="offer-pitch-title">
    <header {...edit('postPurchase')} className="offer-pitch-head">
      {copy.eyebrow && <span className="thanks-kicker">{copy.eyebrow}</span>}
      <h2 id="offer-pitch-title">{offer.name}</h2>
    </header>
    {hasVideo && <Video key={video.url} video={video} labels={labels} preview={preview} />}
    <div className={`offer-pitch-body${hasCover ? '' : ' is-plain'}`}>
      {hasCover && <img className="offer-pitch-cover" src={offer.coverUrl} alt="" />}
      <div className="offer-pitch-buy">
        {offer.description && <p className="offer-pitch-text">{offer.description}</p>}
        {percent > 0 && <p className="offer-pitch-won"><Gift aria-hidden="true" /><span><strong>{purchaseText(wheel, 'off', { porcentaje: percent })}</strong>{stage === 'downsell' ? wheel.saved : copy.finalText}</span></p>}
        <p className="offer-pitch-price">{percent > 0 && <del>{money(offer.price)}</del>}<strong>{money.named?.(price) ?? money(price)}</strong></p>
        <Button type="button" size="lg" className="h-auto min-h-14 w-full py-3 text-base whitespace-normal" onClick={onAccept} disabled={!canPurchase}>{cta}<ArrowRight aria-hidden="true" /></Button>
        {options.showTrust && <p className="offer-pitch-trust"><span><Zap aria-hidden="true" />{labels.access}</span><span><LockKeyhole aria-hidden="true" />{labels.secure}</span></p>}
        {options.showPaymentNote && <p className="offer-pitch-note">{labels.paymentNote}</p>}
      </div>
    </div>
    {benefits.enabled && benefits.items.length > 0 && <section {...edit('postPurchaseBenefits')} className="offer-pitch-benefits">
      <h3>{benefits.title || labels.benefitsTitle}</h3>
      {benefits.subtitle && <p>{benefits.subtitle}</p>}
      <ul>{benefits.items.map((item, index) => <li key={index}><Check aria-hidden="true" /><span><strong>{item.title}</strong>{item.description && <small>{item.description}</small>}</span></li>)}</ul>
    </section>}
    {showWheel && <section {...edit('postPurchaseDownsell')} className="offer-pitch-wheel">
      <span className="offer-pitch-wheel-icon" aria-hidden="true" />
      <div><h3>{wheel.title}</h3><p>{wheel.hook}</p></div>
      <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={onSpin}>{wheel.spin}</Button>
    </section>}
  </article>;
}

// The offer on the buyer's page and the modal over it. `ready`: the celebration ended, so the
// modal may open. `paid` is the currency of the purchase, which the offer is charged in. `test`
// is an admin's test purchase: the whole flow, with nothing saved and nothing to pay.
export default function PostPurchaseOffer({ offer, sessionId, via, accentColor, paid, ready, fromEmail = false, test = false }) {
  const spinWheel = useMutation(api.postPurchase.spin);
  const { money } = useVisitorPrices({ store: { currency: offer.currency } }, { currency: paid ?? offer.currency });
  // A test purchase has no order to keep the discount on.
  const [testSpun, setTestSpun] = useState(false);
  const current = testSpun ? { ...offer, stage: 'downsell' } : offer;
  // The server unlocks the price before the wheel stops: the page waits for it.
  const [spinning, setSpinning] = useState(false);
  const [modal, setModal] = useState(() => { const stage = openingStage(offer, fromEmail); return { open: Boolean(stage), stage: stage ?? unlockedStage(offer), pay: false }; });
  const canPurchase = Boolean(stripeKey) && !test;
  const stage = spinning ? 'offer' : unlockedStage(current);
  return <>
    <PostPurchasePitch offer={current} currency={offer.currency} money={money} stage={stage} showWheel={spinning || canSpin(current)} canPurchase={canPurchase}
      onAccept={() => setModal({ open: true, stage, pay: true })} onSpin={() => setModal({ open: true, stage: 'wheel', pay: false })} />
    {ready && <PostPurchaseModal offer={current} sessionId={sessionId} via={via} paid={paid} accentColor={accentColor} fromEmail={fromEmail} canPurchase={canPurchase} modal={modal} onModal={setModal}
      onSpin={async () => { setSpinning(true); try { if (test) setTestSpun(true); else await spinWheel({ sessionId }); } catch (error) { setSpinning(false); throw error; } }}
      onWon={() => setSpinning(false)} />}
  </>;
}
