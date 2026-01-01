// Swipe left or right to the next or previous painting (0.8-T12), shared by
// the corridor and the white wall. One finger, mostly sideways: the step
// starts as soon as the finger has gone far enough, however slowly, and one
// touch gives one step. A left swipe is "next".
//
// Left alone: vertical scrolling, a second finger (a pinch), a page the
// visitor has zoomed, and touches that start at the sides of the screen,
// where the phone's own back gesture lives.

/** A swipe's length (CSS px). */
export const SWIPE_PX = 40;
/** Touches this close to the left or right side belong to the phone (CSS px). */
export const BORDO_PX = 32;
/** How much more sideways than up or down it must be. */
const RAPPORTO = 1.5;
/** After this much movement up or down, the touch is a scroll for good (CSS px). */
const SCORRIMENTO_PX = 24;

/** The gesture alone, without the page. `muovi` returns 1 (next), −1 (previous) or 0. */
export function createSwipe({ minPx = SWIPE_PX, bordoPx = BORDO_PX } = {}) {
  let da = null;
  return {
    /** `larghezza`: the screen's width, or 0 for a pointer without a back gesture (a mouse). */
    inizia({ id, x, y, larghezza = 0 }) {
      da = larghezza > 0 && (x < bordoPx || x > larghezza - bordoPx) ? null : { id, x, y };
    },
    muovi({ id, x, y }) {
      if (!da || da.id !== id) return 0;
      const dx = x - da.x;
      const dy = Math.abs(y - da.y);
      if (Math.abs(dx) >= minPx && Math.abs(dx) > RAPPORTO * dy) {
        da = null;
        return dx < 0 ? 1 : -1;
      }
      if (dy >= SCORRIMENTO_PX && dy > Math.abs(dx)) da = null;
      return 0;
    },
    annulla() {
      da = null;
    },
  };
}

/** Is the page itself zoomed with two fingers? One finger then moves around it. */
export function paginaIngrandita() {
  return (window.visualViewport?.scale ?? 1) > 1.01;
}

/**
 * Listens on `root` and calls `vai(1 | -1)` for each swipe. `attivo()` false
 * refuses it. A mouse drag counts only with `mouse: true`.
 */
export function ascoltaSwipe(root, { vai, attivo = () => true, minPx, mouse = false }) {
  const swipe = createSwipe({ minPx });
  root.addEventListener('pointerdown', (e) => {
    swipe.annulla(); // also when a second finger comes down
    if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
    const conMouse = e.pointerType === 'mouse';
    if ((conMouse && !mouse) || !attivo() || paginaIngrandita()) return;
    if (e.target.closest('button, a, input, dialog')) return;
    swipe.inizia({ id: e.pointerId, x: e.clientX, y: e.clientY, larghezza: conMouse ? 0 : window.innerWidth });
  });
  const segui = (e) => {
    const verso = swipe.muovi({ id: e.pointerId, x: e.clientX, y: e.clientY });
    if (verso !== 0 && attivo()) vai(verso);
  };
  window.addEventListener('pointermove', segui);
  window.addEventListener('pointerup', (e) => {
    segui(e); // a quick flick may have no move of its own
    if (e.isPrimary) swipe.annulla();
  });
  window.addEventListener('pointercancel', () => swipe.annulla());
}
