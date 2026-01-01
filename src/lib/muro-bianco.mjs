// "I miei quadri in vendita" (0.4-T3, 0.4-T6): the pure logic of the white
// wall. The client (muro-bianco-client.mjs) holds the DOM and pointer
// handling; the math lives here so it can be tested. Since 0.4-T6 the wall
// is a frontal flat wall the camera walks along (D92): paintings sit at
// positions in cm along it, one painting is on screen at rest, and the zoom
// is a camera move in towards it (D97).

import { computeCoverPlacement } from './draw-cover.mjs';
import { validateAnimali } from './animali.mjs';
import { EASINGS } from './corridoio-geometry.mjs';
import { misureMostrate } from './quadro-dettagli.mjs';
import { validateSaltaA } from './salta-a.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * D8: a sold painting stays on the wall for 30 days, then goes. Anything else
 * is shown. `buildDate` is the date of the build, so a site rebuilt after 30
 * days drops it.
 * @param {{ stato?: string, venduto_il?: Date | string }} q
 * @param {Date} buildDate
 */
export function visibleOnWall({ stato, venduto_il }, buildDate) {
  if (stato !== 'venduto' || !venduto_il) return true;
  const sold = new Date(venduto_il).getTime();
  if (!Number.isFinite(sold)) return true;
  return buildDate.getTime() - sold <= 30 * DAY_MS;
}

/**
 * A painting's size in cm as the wall draws it (D105): the photo's shape, the
 * stated long side; see misureMostrate.
 * @param {{ larghezza?: number, altezza?: number } | undefined} dimensioni_cm
 * @param {number} aspect width / height of the photo
 * @param {string} [forma]
 */
export function sizeCm(dimensioni_cm, aspect, forma) {
  return misureMostrate(dimensioni_cm, aspect, forma);
}

/**
 * The pan (translation from the centred position, px) kept so the scaled
 * painting never leaves a gap at an edge it covers; an axis the painting does
 * not fill stays centred.
 * @param {{ x: number, y: number }} pan
 * @param {number} scale
 * @param {{ w: number, h: number }} fitted painting size at scale 1, px
 * @param {{ w: number, h: number }} viewport px
 */
export function clampPan(pan, scale, fitted, viewport) {
  const limit = (size, view) => Math.max(0, (size * scale - view) / 2);
  const lx = limit(fitted.w, viewport.w);
  const ly = limit(fitted.h, viewport.h);
  return {
    x: Math.min(lx, Math.max(-lx, pan.x)) + 0,
    y: Math.min(ly, Math.max(-ly, pan.y)) + 0,
  };
}

/**
 * The largest zoom (D150, D151): one photo pixel per screen pixel, the screen's
 * pixel density counted as at most `dprMassimo`, never above 8×.
 * There is no floor: a photo too small for this screen gets less than 1.5×
 * and the painting is shown there without zoom (see zoomOfferto). Unusable
 * input gives 1 (no zoom).
 * @param {number} originalWidthPx the zoom photo's own width
 * @param {number} fittedWidthPx the painting's width in CSS px, fitted to the scene at zoom 1
 */
export function maxScale(originalWidthPx, fittedWidthPx, devicePixelRatio = 1, dprMassimo = 2) {
  if (!(originalWidthPx > 0) || !(fittedWidthPx > 0)) return 1;
  const dpr = Math.min(devicePixelRatio > 0 ? devicePixelRatio : 1, dprMassimo > 0 ? dprMassimo : 2);
  return Math.min(8, originalWidthPx / (fittedWidthPx * dpr));
}

/** D150: the zoom is offered on a screen where `max` reaches `minimo` (zoom.minimoOfferto). */
export function zoomOfferto(max, minimo = 1.5) {
  return max >= minimo;
}

/** D139: how long a painting rests before the zoom hint, and how long the hint stays. */
export const AIUTO_ATTESA_MS = 7000;
export const AIUTO_DURATA_MS = 8000;

/**
 * D108, D139: whether the hint pops up now. Once per browser (`visto`), never
 * after the visitor opened a painting, with the tab in view, after 7 s at rest
 * on one. Since 0.6-T8 every painting opens at a tap, so every one gets it.
 */
export function mostraAiuto({ visto, giaZoomato, fermoMs, visibile }) {
  return !visto && !giaZoomato && Boolean(visibile) && fermoMs >= AIUTO_ATTESA_MS;
}

/**
 * Changes the scale keeping the painting's point under `point` (px from the
 * viewport centre) where it is. The transform is translate(x, y) scale(s)
 * about the centre, so the point's content coordinate is (point − t) / s.
 * Not clamped: the caller clamps the pan.
 * @param {{ scale: number, x: number, y: number }} state
 * @param {{ x: number, y: number }} point
 * @param {number} scale
 */
export function zoomAround(state, point, scale) {
  const ratio = scale / state.scale;
  return {
    scale,
    x: point.x - (point.x - state.x) * ratio,
    y: point.y - (point.y - state.y) * ratio,
  };
}

/** The index one step on, kept inside the wall: nothing left of painting 1 (D80). */
export function nextIndex(current, delta, count) {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, current + delta));
}

// ---------------------------------------------------------------------------
// 0.4-T6: layout of the walking wall (all in scene px unless it says cm)
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Px per cm: the largest painting fills `fill.h` of the scene's height or
 * `fill.w` of its width, whichever binds first (T3's CSS rule, now in JS).
 * @param {{ W: number, H: number }} view
 * @param {{ w: number, h: number }} maxCm
 * @param {{ w: number, h: number }} fill shares of the scene
 */
export function wallScale(view, maxCm, fill) {
  if (!(maxCm.h > 0) || !(maxCm.w > 0)) return 1;
  return Math.min((fill.h * view.H) / maxCm.h, (fill.w * view.W) / maxCm.w);
}

/**
 * The centre of each painting along the wall (cm), painting 1 at 0. Resting
 * on a painting, its neighbour's whole box (painting, price card, label) is
 * off screen: the centres are `W / 2 + half of the wider box + marginPx` apart,
 * and at least `passoPx`, which leaves a stretch of bare wall for what stands
 * along it (0.9.3-T3).
 * @param {{ wCm: number, labelPx: number }[]} items `labelPx`: the widest of the
 *   label block and the painting with its price card, measured
 * @param {{ W: number, H: number }} view
 * @param {number} k px per cm
 * @param {number} marginPx
 * @param {number} [passoPx]
 */
export function wallPositions(items, view, k, marginPx, passoPx = 0) {
  const xs = [];
  let x = 0;
  for (let i = 0; i < items.length; i++) {
    xs.push(x);
    const next = items[i + 1];
    if (!next) break;
    const wide = Math.max(items[i].wCm * k, next.wCm * k, items[i].labelPx, next.labelPx);
    x += Math.max(passoPx, view.W / 2 + wide / 2 + marginPx) / k;
  }
  return xs;
}

/**
 * Where the background's beam ends and its skirting starts, on screen (y px),
 * from the cover placement of the orientation's image. With no image (the CSS
 * wall of T3): no beam, skirting from 88 % of the height.
 * @param {null | { image: { width: number, height: number }, focus: number[], band: { beamBottom: number, skirtingTop: number } }} o
 * @param {{ W: number, H: number }} view
 */
export function coverBand(o, view) {
  if (!o) return { beamBottomY: 0, skirtingTopY: 0.88 * view.H, place: null };
  const place = computeCoverPlacement(o.image.width, o.image.height, view.W, view.H, o.focus[0], o.focus[1]);
  return {
    beamBottomY: place.y + o.band.beamBottom * place.height,
    skirtingTopY: place.y + o.band.skirtingTop * place.height,
    place,
  };
}

/**
 * Heights and screen rows: the eye line (`eyeLine` of the scene's height) is
 * at `eyeHeightCm`, one cm is `k` px.
 */
export function eyeMap(eyeLine, view, k, eyeHeightCm) {
  const eyeY = eyeLine * view.H;
  return {
    eyeY,
    yOf: (hCm) => eyeY - (hCm - eyeHeightCm) * k,
    hOf: (y) => eyeHeightCm - (y - eyeY) / k,
  };
}

/**
 * Makes room under the paintings for their labels: every label must end above
 * `basso`, where the scene's own controls begin. The eye line, one for the
 * whole wall, goes up as far as needed; if the tallest painting would then
 * reach `alto`, the scale of the whole wall shrinks too. A wall that already
 * fits does not change.
 * @param {{ hCm: number, sottoPx: number }[]} items `sottoPx`: from the painting's bottom to its label's
 * @param {{ eyeY: number, k: number, alto: number, basso: number }} muro px of the scene, px per cm
 */
export function postoEtichette(items, { eyeY, k, alto, basso }) {
  const sale = (scala) => Math.min(eyeY, ...items.map((i) => basso - i.sottoPx - (i.hCm * scala) / 2));
  const massima = Math.max(0, ...items.map((i) => i.hCm));
  if (sale(k) === eyeY || sale(k) - (massima * k) / 2 >= alto) return { eyeY: sale(k), k };
  const scala = Math.min(k, ...items.map((i) => (2 * (basso - alto - i.sottoPx)) / (massima + i.hCm)));
  // A scene too low for any painting keeps half of the scale: better tight than unreadable.
  const nuova = Math.max(scala, k / 2);
  return { eyeY: sale(nuova), k: nuova };
}

/**
 * The background strip's shift (px) for a camera `camCm` from painting 1. The
 * wall goes on for ever, its picture and its mirror image in turn, so the
 * strip only ever moves by one pair of copies, from -1 to 1 copy (0.9.3-T3).
 */
export function stripShift(camCm, k, copyWidthPx) {
  const coppia = 2 * copyWidthPx;
  const x = (((copyWidthPx - camCm * k) % coppia) + coppia) % coppia;
  return x - copyWidthPx;
}

/**
 * The camera of the zoom (D97) at progress p ∈ [0, 1]: its transform is
 * `translate(cx, cy) scale(s) translate(-px, -py)`, (px, py) being the
 * painting's centre in camera px. At p = 0 it is the identity (`rest` is that
 * centre); at p = 1 the painting's centre is on `target` (the scene centre)
 * and the scene is `target.s0` times larger. The scale is a geometric lerp,
 * so the move does not rush at the end.
 * @param {number} p
 * @param {{ cx: number, cy: number }} rest
 * @param {{ cx: number, cy: number, s0: number }} target
 */
export function zoomCamera(p, rest, target) {
  return cameraTra({ ...rest, s: 1 }, { cx: target.cx, cy: target.cy, s: target.s0 }, p);
}

/**
 * The camera between any two of its positions (0.6-T8: rest, "Vedi", the
 * zoom): the centre linearly, the scale geometrically.
 * @param {{ cx: number, cy: number, s: number }} da
 * @param {{ cx: number, cy: number, s: number }} a
 * @param {number} p
 */
export function cameraTra(da, a, p) {
  return { cx: lerp(da.cx, a.cx, p), cy: lerp(da.cy, a.cy, p), s: da.s * (a.s / da.s) ** p };
}

/**
 * Where "Vedi" puts the camera (0.6-T8, D108): the painting as large as fits
 * in `area` together with what its price card overhangs, so the card, which
 * stays visible and keeps its size on screen, never reaches the panel or the
 * scene's edge.
 * @param {{ w: number, h: number }} quadro px at rest
 * @param {{ x: number, y: number }} sporgenza the card's overhang, px on screen
 * @param {{ left: number, top: number, width: number, height: number }} area scene px
 */
export function vistaCamera(quadro, sporgenza, area) {
  const s = Math.min((area.width - 2 * sporgenza.x) / quadro.w, (area.height - 2 * sporgenza.y) / quadro.h);
  return { cx: area.left + area.width / 2, cy: area.top + area.height / 2, s };
}

/** The CSS of a camera `{ cx, cy, s }` about the painting's centre (px, py). */
export function cameraCss({ cx, cy, s }, px, py) {
  return `translate(${cx.toFixed(2)}px, ${cy.toFixed(2)}px) scale(${s.toFixed(5)}) translate(${(-px).toFixed(2)}px, ${(-py).toFixed(2)}px)`;
}

/**
 * A painting's size fitted into the scene (T3's `fit`): as wide as
 * `margin.w` of it, or as high as `margin.h`, whichever binds first.
 */
export function fitSize(aspect, view, margin) {
  const a = aspect > 0 ? aspect : 1;
  let w = view.W * margin.w;
  let h = w / a;
  if (h > view.H * margin.h) {
    h = view.H * margin.h;
    w = h * a;
  }
  return { w, h };
}

/**
 * The heights (cm) a gecko must not walk at on a frontal wall: a walk or a
 * step carries every height across the whole width, so a gecko's horizontal
 * strip (its square of side 2R, plus `marginPx`) meeting a fixed rectangle
 * (arrows, title, cart button, status line) anywhere along the wall forbids
 * that height. Merged, sorted, clipped to `band` when given.
 * @param {({ top: number, bottom: number } | null)[]} rects scene px
 * @param {(h: number) => number} yOf
 * @param {(y: number) => number} hOf
 * @param {number} R gecko radius, cm
 * @param {number} k px per cm
 * @param {[number, number] | null} band
 * @param {number} marginPx
 * @returns {[number, number][]}
 */
export function frontalForbiddenBands(rects, yOf, hOf, R, k, band, marginPx) {
  const reach = R * k + marginPx;
  const bands = rects
    .filter(Boolean)
    .map((r) => [hOf(r.bottom + reach), hOf(r.top - reach)])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [a, b] of bands) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  if (!band) return merged;
  return merged.map(([a, b]) => [Math.max(a, band[0]), Math.min(b, band[1])]).filter(([a, b]) => a <= b);
}

// ---------------------------------------------------------------------------
// The scene config (src/data/muro-bianco-scena.json, ADR-010)
// ---------------------------------------------------------------------------

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isFrac = (v) => isNum(v) && v >= 0 && v <= 1;

/** Errors in muro-bianco-scena.json; [] when valid. */
export function validateMuroScena(c) {
  if (!c || typeof c !== 'object') return ['config missing'];
  const errors = [];
  const e = (m) => errors.push(m);
  const range = (r, name, lo = 0) => {
    if (!r || !isNum(r.min) || !isNum(r.max) || r.min < lo || r.min > r.max) e(`${name} needs ${lo} ≤ min ≤ max`);
  };
  for (const name of ['orizzontale', 'verticale']) {
    const o = c.orientations?.[name];
    if (!o) {
      e(`orientations.${name} missing`);
      continue;
    }
    const at = (m) => e(`orientations.${name}.${m}`);
    if (typeof o.image?.file !== 'string' || !o.image.file.endsWith('.png')) at('image.file must be a .png file name');
    if (!Number.isInteger(o.image?.width) || o.image.width < 1 || !Number.isInteger(o.image?.height) || o.image.height < 1) at('image.width and height must be positive integers');
    if (!Array.isArray(o.focus) || o.focus.length !== 2 || !o.focus.every((v) => isNum(v) && v >= 0 && v <= 100)) at('focus must be [x, y] in 0–100');
    if (!isFrac(o.band?.beamBottom) || !isFrac(o.band?.skirtingTop) || !(o.band.beamBottom < o.band.skirtingTop)) at('band needs 0 ≤ beamBottom < skirtingTop ≤ 1');
    if (!isNum(o.eyeLine) || o.eyeLine <= 0 || o.eyeLine >= 1) at('eyeLine must be in (0, 1)');
    if (!isNum(o.fill?.h) || o.fill.h <= 0 || o.fill.h > 1 || !isNum(o.fill?.w) || o.fill.w <= 0 || o.fill.w > 1) at('fill.h and fill.w must be in (0, 1]');
  }
  if (!isNum(c.eyeHeightCm) || c.eyeHeightCm <= 0) e('eyeHeightCm must be positive');
  if (!isNum(c.cartellinoSottoPx) || c.cartellinoSottoPx < 0) e('cartellinoSottoPx must be ≥ 0');
  if (!isNum(c.spacing?.marginPx) || c.spacing.marginPx < 0) e('spacing.marginPx must be ≥ 0');
  if (!isNum(c.input?.swipePx) || c.input.swipePx <= 0) e('input.swipePx must be positive');
  if (!isNum(c.input?.wheelStep) || c.input.wheelStep <= 0) e('input.wheelStep must be positive');
  const w = c.walk ?? {};
  if (!isNum(w.durationMs) || w.durationMs <= 0) e('walk.durationMs must be positive');
  if (!(w.easing in EASINGS)) e(`walk.easing must be one of ${Object.keys(EASINGS).join(', ')}`);
  if (!isNum(w.reducedMotionMs) || w.reducedMotionMs < 0) e('walk.reducedMotionMs must be ≥ 0');
  const z = c.zoom ?? {};
  if (!isNum(z.durationMs) || z.durationMs <= 0) e('zoom.durationMs must be positive');
  if (!(z.easing in EASINGS)) e(`zoom.easing must be one of ${Object.keys(EASINGS).join(', ')}`);
  for (const key of ['reducedMotionMs', 'uiFadeMs']) if (!isNum(z[key]) || z[key] < 0) e(`zoom.${key} must be ≥ 0`);
  if (!isNum(z.minimoOfferto) || z.minimoOfferto < 1) e('zoom.minimoOfferto must be ≥ 1');
  if (!isNum(z.dprMassimo) || z.dprMassimo < 1) e('zoom.dprMassimo must be ≥ 1');
  if (!isNum(z.fitMargin?.w) || z.fitMargin.w <= 0 || z.fitMargin.w > 1 || !isNum(z.fitMargin?.h) || z.fitMargin.h <= 0 || z.fitMargin.h > 1) e('zoom.fitMargin.w and h must be in (0, 1]');
  const v = c.vista ?? {};
  if (!isNum(v.stackBelowAspect) || v.stackBelowAspect <= 0) e('vista.stackBelowAspect must be positive');
  for (const mode of ['side', 'stacked']) {
    for (const part of ['painting', 'panel']) {
      const r = v.layouts?.[mode]?.[part];
      if (!Array.isArray(r) || r.length !== 4 || !r.every(isFrac) || !(r[0] < r[2]) || !(r[1] < r[3])) e(`vista.layouts.${mode}.${part} must be [x0, y0, x1, y1] in [0, 1]`);
    }
  }
  errors.push(...validateSaltaA(c.saltaA));
  errors.push(...validateAnimali(c.animali));
  if (!isNum(c.gechi?.keepOut?.marginPx) || c.gechi.keepOut.marginPx < 0) e('gechi.keepOut.marginPx must be ≥ 0');
  if (!isNum(c.gechi?.labelMarginCm) || c.gechi.labelMarginCm < 0) e('gechi.labelMarginCm must be ≥ 0');
  const p = c.passaggio ?? {};
  range(p.count, 'passaggio.count', 1);
  if (p.count && !(Number.isInteger(p.count.min) && Number.isInteger(p.count.max))) e('passaggio.count must be integers');
  for (const name of ['orizzontale', 'verticale']) if (!isNum(p.sizePx?.[name]) || p.sizePx[name] <= 0) e(`passaggio.sizePx.${name} must be positive`);
  range(p.speedPxS, 'passaggio.speedPxS', 1);
  if (!Array.isArray(p.heightShare) || p.heightShare.length !== 2 || !isFrac(p.heightShare[0]) || !isFrac(p.heightShare[1]) || !(p.heightShare[0] < p.heightShare[1])) e('passaggio.heightShare must be [lo, hi] in [0, 1]');
  for (const key of ['waveAmpPx', 'keepOutMarginPx', 'fadeOutMs', 'fadeInMs']) if (!isNum(p[key]) || p[key] < 0) e(`passaggio.${key} must be ≥ 0`);
  if (!isNum(p.waveHz) || p.waveHz <= 0) e('passaggio.waveHz must be positive');
  range(p.staggerMs, 'passaggio.staggerMs');
  if (!isFrac(p.walkFollow)) e('passaggio.walkFollow must be in [0, 1]');
  return errors;
}
