// Shared "leaving a flat scene" transition: a short zoom toward a focal
// point that brightens as it goes, with a mist fade to white, or a plain
// fade under reduced motion. Extracted from the home reveal's "Entra"
// transition (0.2-T10) so the hall's exits (0.2-T11) play the same
// transition, and so the brightness ramp added in 0.2-T12 (PO feedback:
// "more brightness while zooming in") only has to change it in one place.

export function defaultNavigate(destination) {
  window.location.assign(destination);
}

// Guards the elements a transition is currently animating, keyed by the
// element itself (`root` for the fade, `target` for the zoom) so a second
// tap while one is already running on the same element is a no-op instead
// of starting a competing tween. Cleared on normal completion and by
// resetTransitionVisuals (the back/forward-cache recovery path below).
const activeTransitionElements = new WeakSet();

/** A short opacity fade on `root`, then navigate. Used under
 * `prefers-reduced-motion`. */
export function runFadeTransition({ gsap, root, durationSeconds, destination, navigate = defaultNavigate }) {
  if (activeTransitionElements.has(root)) return;
  activeTransitionElements.add(root);
  gsap.to(root, {
    opacity: 0,
    duration: durationSeconds,
    onComplete: () => {
      activeTransitionElements.delete(root);
      navigate(destination);
    },
  });
}

/** Scales `target` toward `focal` ({x, y} in percent) while it brightens and
 * `mist` fades in, ending near white, then navigates to `destination`.
 * Escape or a click during the transition cuts it short and navigates
 * immediately, so a visitor is never stuck waiting on the animation. */
export function runZoomTransition({
  gsap,
  target,
  mist,
  focal,
  durationSeconds,
  destination,
  scaleTo = 1.5,
  brightnessTo = 2.6,
  navigate = defaultNavigate,
}) {
  if (!mist) {
    navigate(destination);
    return;
  }
  if (activeTransitionElements.has(target)) return;
  activeTransitionElements.add(target);

  target.style.transformOrigin = `${focal.x}% ${focal.y}%`;
  // Give the target an explicit starting filter: GSAP treats an unset
  // `filter: none` as if every channel started at 0, not at the neutral
  // value, so without this the brightness briefly dips toward black before
  // climbing to brightnessTo instead of rising steadily.
  target.style.filter = 'brightness(1)';
  mist.style.display = 'block';

  let done = false;
  const timeline = gsap.timeline({ onComplete: finish });
  timeline.to(
    target,
    { scale: scaleTo, filter: `brightness(${brightnessTo})`, duration: durationSeconds, ease: 'power2.in' },
    0,
  );
  timeline.to(mist, { opacity: 1, duration: durationSeconds, ease: 'power1.in' }, 0);

  function finish() {
    if (done) return;
    done = true;
    activeTransitionElements.delete(target);
    window.removeEventListener('keydown', onKeydown);
    document.removeEventListener('click', onClickDuringTransition, true);
    navigate(destination);
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      timeline.kill();
      finish();
    }
  }

  function onClickDuringTransition() {
    timeline.kill();
    finish();
  }

  window.addEventListener('keydown', onKeydown);
  document.addEventListener('click', onClickDuringTransition, true);
}

/** Clears whatever a zoom or fade transition left on `root`/`target`/`mist`
 * — running tweens, and the inline transform/filter/opacity they set —
 * restoring each element to its idle CSS-default appearance. This is the
 * recovery used for 0.2-T14: the browser's back/forward cache restores the
 * page (DOM and JS state alike) exactly as it was the instant before the
 * visitor navigated away, which for a completed transition is its final,
 * almost-white, zoomed-in frame. */
export function resetTransitionVisuals({ gsap, root, target, mist }) {
  if (root) {
    gsap.killTweensOf(root);
    root.style.opacity = '';
    activeTransitionElements.delete(root);
  }
  if (target) {
    gsap.killTweensOf(target);
    target.style.transform = '';
    target.style.filter = '';
    activeTransitionElements.delete(target);
  }
  if (mist) {
    gsap.killTweensOf(mist);
    mist.style.opacity = '';
    mist.style.display = 'none';
  }
}

/** Registers the `pageshow` handler that calls `resetTransitionVisuals` when
 * the page is served from the back/forward cache (`event.persisted`) —
 * never on a normal load, where the elements are already in their build-time
 * idle state and nothing needs clearing. `onReset` lets a caller also clear
 * its own in-memory "a transition is running" flag, since bfcache restores
 * that closure state too. Returns the handler so a test can invoke it
 * directly without a real cache restore. */
export function watchBackNavigation({ gsap, root, target, mist, onReset, eventTarget = defaultEventTarget() }) {
  function handlePageShow(event) {
    if (!event || !event.persisted) return;
    resetTransitionVisuals({ gsap, root, target, mist });
    if (onReset) onReset();
  }
  if (eventTarget && typeof eventTarget.addEventListener === 'function') {
    eventTarget.addEventListener('pageshow', handlePageShow);
  }
  return handlePageShow;
}

function defaultEventTarget() {
  return typeof window !== 'undefined' ? window : undefined;
}
