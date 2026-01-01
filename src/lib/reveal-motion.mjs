// Pure decision logic for the home reveal and the "Entra" transition
// (0.2-T10), kept separate from the DOM/GSAP glue code so it's directly
// testable.

/** The brush reveal is skipped (finished frame shown at once) when the
 * visitor prefers reduced motion, or has already seen it in this browser. */
export function shouldSkipReveal({ prefersReducedMotion, hasSeenReveal }) {
  return Boolean(prefersReducedMotion) || Boolean(hasSeenReveal);
}

/** The "Entra" zoom-and-mist transition is replaced by a short fade when the
 * visitor prefers reduced motion. */
export function shouldSkipTransition({ prefersReducedMotion }) {
  return Boolean(prefersReducedMotion);
}
