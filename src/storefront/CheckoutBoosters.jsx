import { checkoutText, isBoostColor } from '../../shared/checkout-copy.js';
import { readableOn } from '../../shared/purchase-theme.js';
import { useEffect, useState } from 'react';
import { BadgeCheck, Clock, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react';
import { productDiscount } from './offer-totals.js';
import { checkoutTimeLeft } from './checkoutSignals.js';

// Optional conversion pieces of the checkout (CHECKOUT_BOOST_FLAGS). All of them are simulated
// per visitor: they never change prices, orders or the life of Stripe's session.

const memory = new Map();
// Whether `value` is a number from `low` to `high`, both included.
const within = (value, low, high) => Number.isFinite(value) && Math.min(Math.max(value, low), high) === value;
function visitorStorage() {
  try { window.sessionStorage.getItem('checkout-boost:probe'); return window.sessionStorage; }
  catch { return { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) }; }
}

// The deadline saved for this visitor, or a new one when there is none or it already passed.
function urgencyDeadline(storage, key, length, time) {
  const saved = Number(storage.getItem(key));
  if (within(saved, time + 1, time + length)) return saved;
  const next = time + length;
  try { storage.setItem(key, String(next)); } catch { /* keeps going in memory */ }
  return next;
}

// A countdown of `minutes` that survives reloads and starts over when it reaches zero.
// The saved deadline is read on the first render, so a reload does not flash the full time.
export function useUrgencyCountdown(subdomain, minutes, { preview = false } = {}) {
  const length = Math.max(1, Math.min(120, Number(minutes) || 10)) * 60_000;
  const key = `checkout-boost:urgency:${subdomain}:${length}`;
  const [now, setNow] = useState(Date.now);
  const [deadline, setDeadline] = useState(() => preview ? null : urgencyDeadline(visitorStorage(), key, length, Date.now()));
  useEffect(() => {
    if (preview) return;
    const storage = visitorStorage();
    let current = urgencyDeadline(storage, key, length, Date.now());
    setDeadline(current);
    setNow(Date.now());
    const clock = setInterval(() => {
      const time = Date.now();
      if (time >= current) { current = urgencyDeadline(storage, key, length, time); setDeadline(current); }
      setNow(time);
    }, 1000);
    return () => clearInterval(clock);
  }, [key, length, preview]);
  if (preview || deadline === null) return checkoutTimeLeft(length, 0);
  return checkoutTimeLeft(deadline, now);
}

// The spots saved for this visitor when they are still within the range the seller set.
function savedSpots(storage, key, floor, initial) {
  const saved = Number(storage.getItem(key));
  return Number.isInteger(saved) && within(saved, floor, initial) ? saved : initial;
}

// Spots go down one at a time while the visitor stays (unless the seller turned it off),
// never below the minimum the seller chose. A minimum above the start keeps the start.
export function useSpotsLeft(subdomain, start, { preview = false, minimum = 3, decrease = true } = {}) {
  const initial = Math.max(1, Math.round(Number(start) || 20));
  const floor = decrease ? Math.min(initial, Math.max(0, Math.round(Number(minimum) || 0))) : initial;
  const key = `checkout-boost:spots:${subdomain}:${initial}`;
  const [spots, setSpots] = useState(() => preview ? initial : savedSpots(visitorStorage(), key, floor, initial));
  useEffect(() => {
    if (preview) { setSpots(initial); return; }
    const storage = visitorStorage();
    let current = savedSpots(storage, key, floor, initial);
    setSpots(current);
    let timer;
    const tick = () => {
      timer = setTimeout(() => {
        if (current > floor) {
          current -= 1;
          setSpots(current);
          try { storage.setItem(key, String(current)); } catch { /* memory only */ }
        }
        tick();
      }, 35_000 + Math.random() * 55_000);
    };
    if (current > floor) tick();
    return () => clearTimeout(timer);
  }, [key, initial, floor, preview]);
  return spots;
}

// With an own color, the text takes the contrast it needs (white or dark ink).
export function CheckoutUrgencyBar({ copy, timeLeft }) {
  const ending = /^00:/.test(timeLeft ?? '');
  const color = copy.urgencyColor && isBoostColor(copy.urgencyColor) ? copy.urgencyColor : '';
  const style = color ? { '--urgency-bg': color, '--urgency-ink': readableOn(color) } : undefined;
  return <div className={`checkout-urgency-bar${ending ? ' is-ending' : ''}${color ? ' has-own-color' : ''}`} style={style} role="timer" aria-live="off">
    <Clock className="size-4 shrink-0" aria-hidden="true" />
    {copy.urgencyText?.trim() && <span>{copy.urgencyText}</span>}
    <strong className="checkout-urgency-clock">{timeLeft}</strong>
  </div>;
}

export function CheckoutProductHeader({ name, cover, price, reference, money, discountLabel }) {
  const [broken, setBroken] = useState(false);
  const percent = productDiscount(price, reference);
  return <section className="checkout-product-header" aria-label={name}>
    {cover && !broken && <img src={cover} alt="" className="checkout-product-cover" onError={() => setBroken(true)} />}
    <div className="min-w-0">
      <p className="checkout-product-name">{name}</p>
      <p className="checkout-product-price">
        <strong>{money(price)}</strong>
        {reference > price && <del>{money(reference)}</del>}
        {percent > 0 && <span className="checkout-product-off">{discountLabel(percent)}</span>}
      </p>
    </div>
  </section>;
}

// Not a live region: the number goes down on its own and should not interrupt a screen reader.
export function CheckoutSpots({ copy, spots }) {
  return <p className="checkout-spots">
    <span className="checkout-live-dot" aria-hidden="true" />
    <span key={spots} className="checkout-spots-text">{checkoutText(copy, 'spotsText', { cantidad: spots })}</span>
  </p>;
}

// Four seals in two columns; the guarantee seal shows only when the offer has one.
export function CheckoutTrustGrid({ copy, guaranteeDays, guarantee }) {
  const seals = [
    { icon: LockKeyhole, label: copy.trustPayLabel, text: copy.trustPayText, tone: 'neutral' },
    { icon: BadgeCheck, label: copy.trustApprovedLabel, text: copy.trustApprovedText, tone: 'positive' },
    { icon: EyeOff, label: copy.trustDataLabel, text: copy.trustDataText, tone: 'positive' },
    guarantee && { icon: ShieldCheck, label: guaranteeDays ? checkoutText(copy, 'trustGuaranteeLabel', { dias: guaranteeDays }) : '', text: copy.trustGuaranteeText, tone: 'positive' },
  ].filter(seal => seal && (seal.label || seal.text));
  if (!seals.length) return null;
  return <ul className={`checkout-trust-grid is-${seals.length}`}>
    {seals.map(({ icon: Icon, label, text, tone }) => <li key={`${label}${text}`}>
      <span className={`checkout-trust-icon is-${tone}`} aria-hidden="true"><Icon /></span>
      {label && <small>{label}</small>}
      {text && <strong>{text}</strong>}
    </li>)}
  </ul>;
}

// The number of a step, in place of its icon.
export function StepNumber({ value }) {
  return <span className="checkout-step-number" aria-hidden="true">{value}</span>;
}
