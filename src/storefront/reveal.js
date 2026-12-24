import { useState } from 'react';

// Brings what the buyer has to fix into view and puts the focus on it. `block` is where it
// lands on the screen: a field in the middle, an alert at the top with the form under it.
export function reveal(element, block = 'center') {
  if (!element) return;
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView?.({ block, behavior: still ? 'auto' : 'smooth' });
  element.focus({ preventScroll: true });
}

// A required field left wrong: the checkout's own message under it instead of the browser's
// bubble. The browser still stops the form; only its first wrong field is brought into view.
export function useInvalidField() {
  const [invalid, setInvalid] = useState(false);
  function onInvalid(event) {
    event.preventDefault();
    setInvalid(true);
    const field = event.currentTarget;
    const first = [...(field.form?.elements ?? [])].find(control => control.willValidate && !control.validity.valid);
    if (!first || first === field) reveal(field);
  }
  return { invalid, onInvalid, clear: () => setInvalid(false) };
}
