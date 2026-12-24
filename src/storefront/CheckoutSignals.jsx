import { createContext, useContext, useState } from 'react';
import { LockKeyhole, Timer, Users } from 'lucide-react';
import { CHECKOUT_SHOPPERS, checkoutText } from '../../shared/checkout-copy.js';
import { isHexColor } from '../../shared/limits.js';
import { readableOn } from '../../shared/purchase-theme.js';
import { checkoutDeadline, useCountdown } from './checkout-signals.js';
import { usePreviewSection } from './PreviewEditing.jsx';

const TimeLeft = createContext(null);

// Keep one interval across payment states. Only the clock displays consume its ticks.
export function CheckoutCountdown({ children }) {
  const [deadline] = useState(checkoutDeadline);
  const timeLeft = useCountdown(deadline, { hideAtZero: true });
  return <TimeLeft.Provider value={timeLeft}>{children}</TimeLeft.Provider>;
}

export function CheckoutClock() {
  const timeLeft = useContext(TimeLeft);
  if (!timeLeft) return null;
  return <strong className="checkout-urgency-clock" role="timer" aria-live="off">
    <Timer className="size-4" aria-hidden="true" />{timeLeft}
  </strong>;
}

// The band takes its color from the palette (`--purchase-band`). A checkout that saved a color for
// the band alone, before the band and the headers shared one, keeps it.
export function CheckoutHeader({ copy }) {
  const edit = usePreviewSection();
  const color = copy.urgencyColor;
  const style = isHexColor(color) ? { background: color, color: readableOn(color) } : undefined;
  return <header className="checkout-urgency-bar" style={style} {...edit('checkoutColor')}>
    <LockKeyhole className="size-4" aria-hidden="true" />
    <span>{copy.secure}</span>
    <CheckoutClock />
  </header>;
}

export function CheckoutActivityBar({ copy }) {
  return <p className="checkout-activity-bar">
    <Users className="size-4 shrink-0" aria-hidden="true" />
    <span>{checkoutText(copy, 'activityText', { cantidad: CHECKOUT_SHOPPERS })}</span>
    <span className="checkout-live-dot" aria-hidden="true" />
  </p>;
}
