import { LockKeyhole, PartyPopper, Zap } from 'lucide-react';
import { postLabels, postOptions, wheelCopy } from '../../shared/purchase-copy.js';

export function PostPurchaseTrust({ labels, quick, disabled, className }) {
  const ready = quick && !disabled && !quick.busy && !quick.pending;
  return <p className={className}>
    <span className="inline-flex items-center gap-1"><Zap className="size-3.5" aria-hidden="true" />{labels.access}</span>
    <span className="inline-flex items-center gap-1"><LockKeyhole className="size-3.5" aria-hidden="true" />{ready ? labels.quickAccess : labels.secure}</span>
  </p>;
}

// The initial comparison can disappear when the two prices round to the same amount.
export default function PostPurchaseLabel({ stage, previous, content, prize = false }) {
  if (!postOptions(content).showDiscount) return null;
  let text;
  if (stage === 'downsell') text = wheelCopy(content?.language).won;
  else if (stage === 'final') text = postLabels(content).lastChance;
  else if (stage === 'offer' && previous) text = postLabels(content).specialPrice;
  else return null;
  return <span className={prize ? 'wheel-kicker' : 'post-price-label'}>
    {prize && <PartyPopper aria-hidden="true" />}{text}
  </span>;
}
