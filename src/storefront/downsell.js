// Downsell of the checkout: the "back" trigger. The charged amount always comes from the server.

// Calls `onBack` the first time the visitor goes back, keeping them on the page. It adds a
// second history entry for the same address, so the first "back" lands on it. Browsers skip
// entries added before any interaction, so the entry waits for the first tap, click or key.
// Returns the cleanup.
const ACTIVATION_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown'];
export function watchBackIntent(win, onBack) {
  let guarded = false;
  const stopWaiting = () => ACTIVATION_EVENTS.forEach(name => win.removeEventListener(name, guard, true));
  function guard() {
    if (guarded || win.navigator.userActivation?.hasBeenActive === false) return;
    guarded = true;
    stopWaiting();
    // Reloads and React effect remounts reuse the guard already at this location.
    if (!win.history.state?.offerExitGuard) {
      win.history.pushState({ ...win.history.state, offerExitGuard: true }, '');
    }
  }
  const onPop = () => {
    if (!guarded) return;
    win.removeEventListener('popstate', onPop);
    onBack();
  };
  ACTIVATION_EVENTS.forEach(name => win.addEventListener(name, guard, true));
  win.addEventListener('popstate', onPop);
  guard();
  return () => { stopWaiting(); win.removeEventListener('popstate', onPop); };
}
