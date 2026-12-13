// The quiz result VSL has to start on its own, with sound. Browsers only allow that for a
// media element the visitor has already "touched": Safari/iOS asks that play() was called on
// that very element during a tap, and the result page usually arrives after an automatic
// loading screen, outside any tap. So the quiz keeps one <video> element for the VSL, calls
// play() on it (muted, detached, paused right away) inside the visitor's taps on the quiz,
// and the result page mounts that same element and plays it with sound.

let shared = null;
let inUse = false;
let primed = false;

function create() {
  const video = document.createElement('video');
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.preload = 'auto';
  return video;
}

// Call it from a tap (click/keydown) on the quiz with the result VSL's URL. The first call
// unlocks the element and starts loading the video; later calls do nothing.
export function primeVsl(src) {
  if (primed || !src || typeof document === 'undefined') return;
  shared ||= create();
  if (inUse) return;
  primed = true;
  shared.muted = true;
  shared.src = src;
  shared.play()?.then(() => { if (!inUse) shared.pause(); }, () => {});
  if (!inUse) shared.pause();
}

// The result page takes the unlocked element; a second VSL on the same screen gets a fresh one.
export function takeVsl() {
  if (inUse || typeof document === 'undefined') return create();
  shared ||= create();
  inUse = true;
  return shared;
}

export function releaseVsl(video) {
  video.pause();
  video.remove();
  if (video === shared) inUse = false;
}
