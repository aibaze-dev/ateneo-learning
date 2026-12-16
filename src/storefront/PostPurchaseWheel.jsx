import { useEffect, useMemo, useRef, useState } from 'react';
import { Gift, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { defaultTexts } from '../../shared/locales/index.js';
import { purchaseText, wheelCopy } from '../../shared/purchase-copy.js';
import { WHEEL_WIN_INDEX, wheelSegments } from '../../shared/post-purchase.js';
import { wheelRotation } from './post-purchase-funnel.js';
import { usePreviewSection } from './PreviewEditing.jsx';

// The same time as the transition of `.offer-wheel-disc` (post-purchase.css).
const SPIN_MS = 5000;
const REST_MS = 450;

// The wheel of the post-purchase offer, after a «No» to the full price. It stops at the store's
// discount, the highest number on it. `onSpin` saves the discount on the purchase; the wheel only
// turns once the server has it. `onWon` comes when it stops.
export default function PostPurchaseWheel({ offer, onSpin, onWon, onBusyChange, onDecline, Title, Description }) {
  const edit = usePreviewSection();
  const language = offer.content?.language;
  const copy = wheelCopy(language);
  const segments = useMemo(() => wheelSegments(offer.downsellPercent), [offer.downsellPercent]);
  const [state, setState] = useState('ready');
  const [angle, setAngle] = useState(0);
  const [error, setError] = useState('');
  const timer = useRef(null);
  const title = useRef(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); return () => clearTimeout(timer.current); }, []);
  const busy = state !== 'ready';

  async function spin() {
    if (busy) return;
    setState('spinning'); setError(''); onBusyChange?.(true);
    try { await onSpin(); } catch {
      setState('ready'); setError(copy.error); onBusyChange?.(false);
      return;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setAngle(wheelRotation(WHEEL_WIN_INDEX, segments.length));
    timer.current = setTimeout(() => { onBusyChange?.(false); onWon(); }, reduced ? 300 : SPIN_MS + REST_MS);
  }

  return <div {...edit('postPurchaseDownsell')} className="offer-wheel">
    <div className="space-y-2 pr-8 text-left">
      <Title ref={title} tabIndex={-1}>{copy.title}</Title>
      <Description>{purchaseText(copy, 'text', { producto: offer.name })}</Description>
    </div>
    <p className="offer-wheel-hook">{copy.hook}</p>
    <div className="offer-wheel-frame" role="img" aria-label={copy.label}>
      <span className="offer-wheel-pointer" />
      <div className="offer-wheel-disc" style={{ transform: `rotate(${angle}deg)` }}>
        {segments.map((percent, index) => <span key={index} className="offer-wheel-slice" style={{ transform: `rotate(${(index + .5) * 360 / segments.length}deg)` }}><b>{percent}%</b></span>)}
      </div>
      <span className="offer-wheel-hub"><Gift /></span>
    </div>
    <ErrorAlert>{error}</ErrorAlert>
    <div className="grid gap-2">
      <Button type="button" size="lg" className="h-auto min-h-12 w-full py-3 text-base whitespace-normal" onClick={spin} disabled={busy}>
        {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? copy.spinning : copy.spin}
      </Button>
      <Button type="button" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal" onClick={onDecline} disabled={busy}>{defaultTexts('postPurchase', language).declineText}</Button>
    </div>
  </div>;
}
