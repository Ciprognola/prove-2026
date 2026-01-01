// "Salta a…" (0.3-T9, D47): the quick menu of the corridor. Pure functions:
// which paintings count as seen, when the menu unlocks, what each entry of
// the menu shows and how a jump moves. Every number comes from the `saltaA`
// block of the scene config (src/data/corridoio-scena.json). Since 0.5.6-T2
// (D172) the menu is open from the first painting (`progressiveUnlock`: false);
// the progressive unlock of D47 and D56 stays in the code behind that flag.

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Errors in the `saltaA` block of the scene config; [] when valid. */
export function validateSaltaA(c) {
  if (!c || typeof c !== 'object') return ['saltaA missing'];
  const errors = [];
  if (typeof c.progressiveUnlock !== 'boolean') errors.push('saltaA.progressiveUnlock must be true or false');
  if (!Number.isInteger(c.unlockAfterSeen) || c.unlockAfterSeen < 1) errors.push('saltaA.unlockAfterSeen must be an integer ≥ 1');
  if (!Number.isInteger(c.minPaintings) || c.minPaintings < 2) errors.push('saltaA.minPaintings must be an integer ≥ 2');
  if (!Number.isInteger(c.maxWalkSteps) || c.maxWalkSteps < 0 || c.maxWalkSteps > 2) errors.push('saltaA.maxWalkSteps must be 0, 1 or 2');
  for (const k of ['twoStepWalkMs', 'fadeOutMs', 'fadeInMs']) if (!isNum(c[k]) || c[k] <= 0) errors.push(`saltaA.${k} must be positive`);
  for (const k of ['reducedMotionFadeMs', 'appearMs']) if (!isNum(c[k]) || c[k] < 0) errors.push(`saltaA.${k} must be a number ≥ 0`);
  return errors;
}

/** Indices of the paintings seen, from the stored slugs; unknown slugs are ignored. */
export function seenIndices(visti, slugs) {
  const seen = new Set(visti);
  const out = new Set();
  slugs.forEach((slug, i) => {
    if (seen.has(slug)) out.add(i);
  });
  return out;
}

/**
 * Whether "Salta a…" is available. Never in a room of fewer than
 * `minPaintings`. With `progressiveUnlock` off (D172) that is all: it is
 * open from the first painting. With it on (D47, D56): after
 * `unlockAfterSeen` distinct paintings seen, in a smaller collection once all
 * are seen. `total` is how many hang; `roomTotal` how many the room has
 * (D189: a filter that hangs fewer must not take "Salta a…", and with it the
 * filters, away).
 */
export function isUnlocked(seenCount, total, c, roomTotal = total) {
  if (roomTotal < c.minPaintings) return false;
  if (c.progressiveUnlock === false) return true;
  return seenCount >= Math.min(c.unlockAfterSeen, total);
}

/**
 * The menu, 1 → N in the order given (room order). Each entry is
 * 'current' (where the visitor is: marked, not selectable) or, for the
 * others, 'seen' (selectable). With `progressive` (D47) a painting not yet
 * seen is 'locked' (not selectable); without it (D172) every other entry is
 * selectable. `posizione` is the number in the room, which a filtered
 * hallway keeps (D174).
 */
export function menuEntries(paintings, seen, currentIndex, { progressive = true } = {}) {
  return paintings.map((p, index) => ({
    index,
    posizione: p.posizione,
    titolo: p.titolo,
    state: index === currentIndex ? 'current' : !progressive || seen.has(index) ? 'seen' : 'locked',
  }));
}

/**
 * The label of the "Salta a…" pill: the plain one, or with a filter on the
 * template `salta.pulsante_filtri` ("Salta a… ({n} di {totale})").
 */
export function saltaLabel(plain, template, { attiva, appesi, totale }) {
  if (!attiva || !template) return plain;
  return template.replace('{n}', String(appesi)).replace('{totale}', String(totale));
}

/** Whether an entry of the menu can be chosen. */
export const isChoosable = (state) => state === 'seen';

/**
 * How a jump from `from` to `to` moves (D47):
 * - reduced motion: always a short crossfade;
 * - up to `maxWalkSteps` positions: the walk along the wall, one step in the
 *   walk's own time (`stepMs`, the same walk as ← / →), two in `twoStepWalkMs`;
 * - further: fade out, camera set at the target's resting view, fade in.
 * Null when there is nowhere to go.
 */
export function planJump(from, to, c, { reducedMotion = false, stepMs } = {}) {
  const steps = Math.abs(to - from);
  if (!Number.isInteger(steps) || steps === 0) return null;
  if (reducedMotion) return { kind: 'crossfade', steps, durationMs: c.reducedMotionFadeMs };
  if (steps <= c.maxWalkSteps) return { kind: 'walk', steps, durationMs: steps === 1 ? stepMs : c.twoStepWalkMs };
  return { kind: 'fade', steps, outMs: c.fadeOutMs, inMs: c.fadeInMs };
}

/** The scene's opacity during a fade jump: out, hold at 0 until ready, in. */
export function fadeJumpOpacity(phase, t) {
  const x = Math.min(1, Math.max(0, t));
  if (phase === 'out') return 1 - x;
  if (phase === 'in') return x;
  return 0;
}
