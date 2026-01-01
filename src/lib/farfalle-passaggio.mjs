// Butterflies crossing the white wall (0.4-T6, D95): the paths. Pure
// functions, no DOM; farfalle-passaggio-client.mjs puts them on the page.
//
// A crossing is one or two butterflies that fly straight from beyond one edge
// of the screen to beyond the other, on a gentle wave, and never land or turn
// back. Each one's path is a pure function of time: `crossingAt(spec, t, W)`.
// Its height is drawn so that the whole band it sweeps (the wave, its size
// and a margin) clears every fixed control (arrows, title, cart button,
// status line): since it crosses the whole width, any control in that band
// would be crossed. The wing beat is the hallway's (`wingOpen`).
import { wingOpen } from './farfalle.mjs';

const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

/** The vertical band (px) a crossing at height `y0` sweeps. */
function sweptBand(c, size, y0) {
  const reach = c.waveAmpPx + size / 2 + c.keepOutMarginPx;
  return [y0 - reach, y0 + reach];
}

/**
 * The fixed traits of one crossing: the side it enters from, the height of its
 * wave's centre, its speed, size, seed and colours; null when no height clears
 * the controls (30 tries).
 * @param {object} c the `passaggio` block of muro-bianco-scena.json, with
 *   `flap` and `colours` of the hallway's `farfalle` block added
 * @param {'orizzontale' | 'verticale'} orientation
 * @param {{ W: number, H: number }} view scene px
 * @param {{ top: number, bottom: number }[]} rects the fixed controls, scene px
 * @param {() => number} rng
 */
export function crossingSpec(c, orientation, view, rects, rng) {
  const size = c.sizePx[orientation];
  for (let i = 0; i < 30; i++) {
    const y0 = view.H * lerp(c.heightShare[0], c.heightShare[1], rng());
    const [top, bottom] = sweptBand(c, size, y0);
    if (rects.some((r) => r && r.bottom > top && r.top < bottom)) continue;
    return {
      dir: rng() < 0.5 ? 1 : -1,
      y0,
      speed: lerp(c.speedPxS.min, c.speedPxS.max, rng()),
      size,
      seed: Math.floor(rng() * 2 ** 31),
      phase: rng() * TAU,
      amp: c.waveAmpPx,
      hz: c.waveHz,
      flap: c.flap,
      colours: c.colours[Math.floor(rng() * c.colours.length)],
    };
  }
  return null;
}

/**
 * One crossing: 1–2 butterflies (`count`), the second after `staggerMs`.
 * Returns [{ delayMs, spec }], the ones that found a height.
 */
export function planCrossing(c, orientation, view, rects, rng) {
  const n = c.count.min + Math.floor(rng() * (c.count.max - c.count.min + 1));
  const out = [];
  let delayMs = 0;
  for (let i = 0; i < n; i++) {
    const spec = crossingSpec(c, orientation, view, rects, rng);
    if (spec) out.push({ delayMs, spec });
    delayMs += lerp(c.staggerMs.min, c.staggerMs.max, rng());
  }
  return out;
}

/** How long a crossing takes on a screen `W` wide (s). */
export function crossingSeconds(spec, W) {
  return (W + 2 * spec.size) / spec.speed;
}

/**
 * The butterfly `t` seconds into its crossing, on a screen `W` px wide:
 * its centre (x, y), the rotation (deg, 0 = body up: ±90° across, tilted by
 * the wave's slope), the wing opening and whether it has crossed.
 */
export function crossingAt(spec, t, W) {
  const total = W + 2 * spec.size;
  const raw = Math.max(0, t) * spec.speed;
  const travel = Math.min(raw, total);
  const x = spec.dir > 0 ? -spec.size + travel : W + spec.size - travel;
  const theta = TAU * spec.hz * t + spec.phase;
  const y = spec.y0 + spec.amp * Math.sin(theta);
  const slope = spec.amp * TAU * spec.hz * Math.cos(theta); // px/s
  const rotation = (Math.atan2(spec.dir * spec.speed, -slope) * 180) / Math.PI;
  return { x, y, rotation, open: wingOpen(spec, spec.flap, t).open, done: raw >= total - 1e-9 };
}
