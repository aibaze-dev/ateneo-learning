import { useEffect, useMemo, useRef, useState } from 'react';
import { buyerStep, reportBuyerError } from '@/lib/sentry.js';
import { Gift, LoaderCircle, RotateCw, Sparkle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { defaultTexts } from '../../shared/locales/index.js';
import { purchaseText, wheelCopy } from '../../shared/purchase-copy.js';
import PostPurchaseLabel from './PostPurchaseLabel.jsx';
import { WHEEL_WIN_INDEX, wheelSegments } from '../../shared/post-purchase.js';
import { wheelRotation } from './post-purchase-funnel.js';
import { usePreviewSection } from './PreviewEditing.jsx';

const SPIN_MS = 5000;
const REST_MS = 450;

// The wheel of the post-purchase offer, after a «No» to the full price. It stops at the store's
// discount, the highest number on it. It lives on the buyer's page; the modal shows it
// to whoever was leaving without spinning it.
//
// One spin: `onSpin` saves the discount on the purchase and the wheel only turns once the server
// has it; `onWon` comes when it stops. `won` is a wheel already spun, here or anywhere else: it
// rests on the prize.
function useWheel({ offer, won = false, disabled = false, onSpin, onWon, onBusyChange }) {
  const copy = wheelCopy(offer.content?.language);
  const segments = useMemo(() => wheelSegments(offer.downsellPercent), [offer.downsellPercent]);
  const [busy, setBusy] = useState(false);
  const [angle, setAngle] = useState(null);
  const [error, setError] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function spin() {
    if (busy || won || disabled) return;
    setBusy(true); setError(''); onBusyChange?.(true);
    const trace = buyerStep('offer.spin');
    try { await onSpin(); } catch (error) {
      reportBuyerError('postpurchase-spin', error, { trace });
      setBusy(false); setError(copy.error); onBusyChange?.(false);
      return;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setAngle(wheelRotation(WHEEL_WIN_INDEX, segments.length));
    timer.current = setTimeout(() => { setBusy(false); onBusyChange?.(false); onWon(); }, reduced ? 300 : SPIN_MS + REST_MS);
  }

  const turned = angle ?? (won ? wheelRotation(WHEEL_WIN_INDEX, segments.length, .5) : 0);
  return { copy, busy, error, spin, justWon: won && angle !== null, face: { segments, angle: turned, spinning: busy, label: copy.label } };
}

function WheelFace({ segments, angle, spinning, label }) {
  return <div className="offer-wheel-frame" role="img" aria-label={label}>
    <span className="offer-wheel-pointer" />
    <div className={`offer-wheel-disc${spinning ? ' is-spinning' : ''}`} style={{ transform: `rotate(${angle}deg)`, '--spin-duration': `${SPIN_MS}ms` }}>
      {segments.map((percent, index) => <span key={index} className="offer-wheel-slice" style={{ transform: `rotate(${(index + .5) * 360 / segments.length}deg)` }}><b>{percent}%</b></span>)}
    </div>
    <span className="offer-wheel-hub"><Gift /></span>
  </div>;
}

export function WheelPrize({ offer, Title, Description, titleRef, id, justWon }) {
  const copy = wheelCopy(offer.content?.language);
  return <>
    <PostPurchaseLabel stage="downsell" content={offer.content} prize />
    <Title {...(id && { id })} ref={titleRef} tabIndex={-1} className="wheel-title">{purchaseText(copy, 'off', { porcentaje: offer.downsellPercent })}</Title>
    <Description className="wheel-lead">{justWon ? copy.applied : copy.saved}</Description>
  </>;
}

// The same invitation on the page and in the exit dialog. On the page the wheel stays
// mounted after the spin, so the pointer still marks the discount beside the new price.
// `disabled`: a payment at the current price is still being confirmed, so no discount can be won yet.
export default function PostPurchaseWheel({ offer, won = false, disabled = false, thumbnail, titleRef, children, onDecline, Title = 'h2', Description = 'p', ...events }) {
  const edit = usePreviewSection();
  const { copy, busy, error, spin, justWon, face } = useWheel({ offer, won, disabled, ...events });
  const localTitle = useRef(null);
  const title = titleRef ?? localTitle;
  const modal = Boolean(onDecline);
  const pressed = useRef(false);
  useEffect(() => {
    if (modal) title.current?.focus({ preventScroll: true });
    if (!won || !pressed.current) return;
    pressed.current = false;
    title.current?.focus({ preventScroll: true });
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // A tall invitation can leave the smaller prize above the viewport on a phone.
    const section = title.current?.closest('section');
    if (section) section.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: section.getBoundingClientRect().top < 0 ? 'start' : 'nearest' });
  }, [modal, won, title]);

  const id = modal ? undefined : 'page-wheel-title';
  const [before, after] = copy.text.split('{producto}');
  return <section className={modal ? 'offer-wheel' : `thanks-card page-wheel${won ? ' is-won' : ''}`} aria-labelledby={id} data-just-won={justWon || undefined}>
    <div className={won ? 'wheel-prize' : 'wheel-invite'}>
      <div {...edit('postPurchaseDownsell')} className="wheel-copy">
        {won ? <WheelPrize offer={offer} Title={Title} Description={Description} titleRef={title} id={id} justWon={justWon} /> : <>
          <Title {...(id && { id })} ref={title} tabIndex={-1} className="wheel-title">{copy.intro} <em>{copy.title}</em></Title>
          <Description className="wheel-lead">{before}<strong>{offer.name}</strong>{after}</Description>
          <div className="wheel-hook">
            {thumbnail}
            <div>
              <span className="wheel-kicker"><Sparkle aria-hidden="true" />{copy.kicker}<Sparkle aria-hidden="true" /></span>
              <strong>{copy.hook}</strong>
            </div>
          </div>
        </>}
      </div>
      <div className="wheel-play">
        <WheelFace {...face} />
        {!won && <>
          <ErrorAlert>{error}</ErrorAlert>
          <Button type="button" size="lg" className="wheel-action" onClick={() => { pressed.current = true; spin(); }} disabled={busy || disabled}>
            {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
            {busy ? copy.spinning : copy.reveal}
          </Button>
        </>}
      </div>
    </div>
    {won && children}
    {modal && <Button type="button" variant="ghost" className="wheel-decline" onClick={onDecline} disabled={busy}>{defaultTexts('postPurchase', offer.content?.language).declineText}</Button>}
  </section>;
}
