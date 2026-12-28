import { useEffect, useState } from 'react';

// At a store's address index.html asks, while the bundle is still downloading, for what the
// custom landing needs before it can show: the landing itself (storefront.getHome, null when
// none is published), the day's rates (fx.rates) and the visitor's country. It leaves the
// requests in window.__earlyLanding. They are only a head start: the live queries replace
// their answers as soon as they arrive, and a failed request simply resolves to undefined.
const early = () => (typeof window === 'undefined' ? null : window.__earlyLanding ?? null);

function earlyFor(subdomain) {
  const asked = early();
  return asked && asked.subdomain === subdomain ? asked : null;
}

export function useEarlyLanding(subdomain) {
  const [state, setState] = useState(() => ({ subdomain, value: earlyFor(subdomain)?.value }));
  useEffect(() => {
    const asked = earlyFor(subdomain);
    if (!asked) return;
    let active = true;
    asked.promise.then(value => { if (active) setState({ subdomain, value }); });
    return () => { active = false; };
  }, [subdomain]);
  return state.subdomain === subdomain ? state.value || undefined : undefined;
}

// The day's rates as fx.rates answered them: undefined while nobody has (or the request
// failed), null when there are none.
export function useEarlyRates() {
  const [answer, setAnswer] = useState(() => early()?.rates?.answer);
  useEffect(() => {
    const rates = early()?.rates;
    if (!rates) return;
    let active = true;
    rates.promise.then(result => { if (active && result) setAnswer(result); });
    return () => { active = false; };
  }, []);
  return answer?.value;
}

// The request to the first country source, already under way. Handed over once: whoever asks
// again makes a request of their own.
export function takeEarlyCountry() {
  const asked = early();
  const request = asked?.country ?? null;
  if (asked) asked.country = null;
  return request;
}
