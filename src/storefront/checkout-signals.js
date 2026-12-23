import { useEffect, useState } from 'react';
import { sessionTimeLeft } from '../../shared/checkout-session.js';
import { CHECKOUT_SECONDS } from '../../shared/checkout-copy.js';

// One visual countdown per opening. No storage, session, promotion or payment side effects.
export const checkoutDeadline = (now = Date.now()) => now + CHECKOUT_SECONDS * 1000;

// The only thing shared with Stripe's session clock is mm:ss formatting.
export function useCountdown(deadline, { hideAtZero = false } = {}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(update, 1000);
    function stop() {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', update);
    }
    function update() {
      const time = Date.now();
      setNow(time);
      if (time >= deadline) stop();
    }
    document.addEventListener('visibilitychange', update);
    update();
    return stop;
  }, [deadline]);
  return hideAtZero && now >= deadline ? null : sessionTimeLeft(deadline, now);
}
