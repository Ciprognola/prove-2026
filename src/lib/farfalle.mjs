// Butterflies over the corridor (0.3-T10, D24, D40; appearances 0.3-T12,
// D55, D59, D61). Pure functions, no DOM: the flight paths, the wing beat,
// the keep-out rule, the SVG of one butterfly and the validation of the
// `farfalle` block of src/data/corridoio-scena.json. farfalle-client.mjs puts
// them on the page.
//
// Every butterfly of an appearance is a pure function of time: its position
// comes from seeded 1D gradient noise (smooth, never repeating), mapped into
// a flight area of its own, picked at random for the appearance among the
// places clear of the keep-outs (the centre canvas, the controls with the
// plaque and "Salta a…", "Indietro"). Depth is in cm from the resting
// camera (`depthCm` per orientation): the orientation's `area` is the flight
// area seen at the nearest depth, and a farther butterfly keeps to the same
// area drawn towards the vanishing point (perspective), smaller and slower.
// It enters from beyond the picture's edge and leaves the same way. The open
// "Salta a…" dialog never moves its flight area: it dodges it, gliding to its
// edge and along it at no more than its dodge speed (D63's rule, applied to
// the dialog in 0.3-T12c). "Vedi" hides the butterflies instead (D65,
// farfalle-client.mjs).

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isColour = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const ORIENTATIONS = ['orizzontale', 'verticale'];
/**
 * What the butterflies keep clear of (`keepOut.areas`): the controls with the
 * plaque and "Salta a…", "Indietro", the centre canvas (0.3-T11) and the
 * "Salta a…" dialog (0.3-T12). Not the "Vedi" panel: while it is open they
 * are hidden (D65).
 */
export const KEEP_OUT_AREAS = ['controlli', 'indietro', 'centro', 'menu'];

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** A 32-bit integer hash of (seed, i) mapped to [-1, 1). */
function hash(seed, i) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(i | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 2 ** 31 - 1;
}

/**
 * Seeded 1D gradient (Perlin) noise with a quintic fade: C2-smooth, zero at
 * every integer, about ±0.5 at most, and not periodic.
 */
export function noise1(seed, t) {
  const i = Math.floor(t);
  const f = t - i;
  const g0 = hash(seed, i);
  const g1 = hash(seed, i + 1);
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return lerp(g0 * f, g1 * (f - 1), u);
}

/** Two octaves of noise1, mapped smoothly into (0, 1) (0.5 on average). */
export function wander(seed, t, spread = 2.4) {
  const n = 0.72 * noise1(seed, t) + 0.28 * noise1(seed + 101, t * 2.31 + 7.3);
  return 0.5 + 0.5 * Math.tanh(n * spread * 2);
}

const rangeOk = (r, lo = 0) => r && isNum(r.min) && isNum(r.max) && r.min >= lo && r.min <= r.max;

/** Errors in the `farfalle` block of corridoio-scena.json; [] when valid. */
export function validateFarfalle(c) {
  const errors = [];
  if (!c || typeof c !== 'object') return ['farfalle missing'];
  const e = (m) => errors.push(`farfalle.${m}`);
  if (!Number.isInteger(c.count) || c.count < 0 || c.count > 12) e('count must be an integer from 0 to 12');
  if (!c.speed || !isNum(c.speed.near) || !isNum(c.speed.far) || c.speed.near < 0 || c.speed.far < 0) e('speed needs near and far ≥ 0');
  const f = c.flap ?? {};
  if (!isNum(f.hz) || f.hz <= 0 || f.hz > 20) e('flap.hz must be in (0, 20]');
  if (!isNum(f.irregularity) || f.irregularity < 0 || f.irregularity > 0.6) e('flap.irregularity must be in [0, 0.6]');
  for (const k of ['closed', 'halfOpen', 'glideShare']) if (!isNum(f[k]) || f[k] < 0 || f[k] > 1) e(`flap.${k} must be in [0, 1]`);
  if (!isNum(c.bobPx) || c.bobPx < 0) e('bobPx must be ≥ 0');
  if (!Array.isArray(c.colours) || c.colours.length === 0) e('colours must list at least one colour set');
  else {
    c.colours.forEach((col, i) => {
      for (const k of ['wing', 'light', 'body']) if (!isColour(col?.[k])) e(`colours[${i}].${k} must be a #rrggbb colour`);
    });
  }
  const d = c.walkDrift ?? {};
  if (!isNum(d.perMetre) || d.perMetre < 0) e('walkDrift.perMetre must be ≥ 0');
  if (!isNum(d.followMs) || d.followMs <= 0) e('walkDrift.followMs must be positive');
  if (!isNum(d.maxFactor) || d.maxFactor < 1) e('walkDrift.maxFactor must be ≥ 1');
  const k = c.keepOut ?? {};
  if (!isNum(k.marginPx) || k.marginPx < 0) e('keepOut.marginPx must be ≥ 0');
  if (!isNum(k.followMs) || k.followMs < 0) e('keepOut.followMs must be ≥ 0');
  if (!Array.isArray(k.areas) || !k.areas.every((a) => KEEP_OUT_AREAS.includes(a))) e(`keepOut.areas must list some of ${KEEP_OUT_AREAS.join(', ')}`);
  const dg = c.dodge ?? {};
  if (!isNum(dg.followMs) || dg.followMs <= 0) e('dodge.followMs must be positive');
  if (!dg.pxPerS || !isNum(dg.pxPerS.near) || !isNum(dg.pxPerS.far) || dg.pxPerS.near <= 0 || dg.pxPerS.far <= 0) e('dodge.pxPerS needs near and far > 0');
  const s = c.spot ?? {};
  if (!rangeOk(s.share) || s.share.min <= 0 || s.share.max > 1) e('spot.share needs 0 < min ≤ max ≤ 1');
  if (!isNum(s.glideMs) || s.glideMs < 0) e('spot.glideMs must be ≥ 0');
  const v = c.vedi ?? {};
  for (const k of ['fadeOutMs', 'fadeInMs']) if (!isNum(v[k]) || v[k] < 0) e(`vedi.${k} must be ≥ 0`);
  if (!rangeOk(c.enterMs, 1)) e('enterMs needs 1 ≤ min ≤ max');
  if (!rangeOk(c.leaveMs, 1)) e('leaveMs needs 1 ≤ min ≤ max');
  if (!isNum(c.staggerMs) || c.staggerMs < 0) e('staggerMs must be ≥ 0');
  for (const name of ORIENTATIONS) {
    const o = c.orientations?.[name];
    if (!o) {
      e(`orientations.${name} missing`);
      continue;
    }
    const a = o.area;
    if (!Array.isArray(a) || a.length !== 4 || !a.every(isNum) || !(a[0] < a[2] && a[1] < a[3]) || a[0] < -0.5 || a[1] < -0.5 || a[2] > 1.5 || a[3] > 1.5) {
      e(`orientations.${name}.area must be [x0, y0, x1, y1] with x0 < x1, y0 < y1, within -0.5–1.5`);
    }
    const dc = o.depthCm;
    if (!Array.isArray(dc) || dc.length !== 2 || !dc.every(isNum) || !(dc[0] > 0 && dc[0] <= dc[1])) {
      e(`orientations.${name}.depthCm must be [nearest, farthest] cm with 0 < nearest ≤ farthest`);
    }
    const sz = o.sizePx;
    if (!sz || !isNum(sz.near) || !isNum(sz.far) || sz.near < 1 || sz.far < 1) e(`orientations.${name}.sizePx needs near and far ≥ 1`);
    if (o.marginPx !== undefined && (!isNum(o.marginPx) || o.marginPx < 0)) e(`orientations.${name}.marginPx must be ≥ 0 when set`);
    if (o.behindCentroFromCm !== undefined && (!isNum(o.behindCentroFromCm) || o.behindCentroFromCm <= 0)) {
      e(`orientations.${name}.behindCentroFromCm must be positive when set`);
    }
  }
  return errors;
}

/** The centre canvas now, or the next painting's during a walk. */
export const isCentroKey = (key) => key === 'centro' || key === 'centro:next';

/**
 * What butterfly `spec` may not cross on its way, out of the keep-outs
 * ([key, rect]): all but the centre canvas for one that flies behind it (D70).
 */
export function onTheWay(spec, entries) {
  return entries.filter(([key]) => !(spec.behind && isCentroKey(key))).map(([, r]) => r);
}

/** How far towards the vanishing point the area is drawn at depth z (cm): 1 at the nearest depth. */
export function depthPull(o, zCm) {
  return o.depthCm[0] / zCm;
}

/** A butterfly's size (px) at depth z: from sizePx.near to sizePx.far, in perspective (1/z). */
export function sizeAt(o, zCm) {
  const [n, f] = o.depthCm;
  const t = f === n ? 0 : clamp((1 / zCm - 1 / n) / (1 / f - 1 / n), 0, 1);
  return lerp(o.sizePx.near, o.sizePx.far, t);
}

/**
 * The fixed traits of butterfly `i` of an appearance of `n`: a depth (cm)
 * drawn within its share of the orientation's depth range, its size, wander
 * speed, keep-out margin (the orientation's, or keepOut.marginPx), colours
 * and noise seeds; `behind`: far enough to fly behind the centre canvas (D70).
 * `rng`: the appearance's random numbers.
 */
export function butterflySpec(c, o, i, n, rng, colourOffset = 0) {
  const [near, far] = o.depthCm;
  const share = (i + rng()) / Math.max(1, n);
  const depthCm = lerp(near, far, share);
  const seed = Math.floor(rng() * 2 ** 31);
  return {
    index: i,
    depthCm,
    behind: depthCm >= (o.behindCentroFromCm ?? Infinity),
    sizePx: sizeAt(o, depthCm),
    marginPx: o.marginPx ?? c.keepOut.marginPx,
    speed: lerp(c.speed.near, c.speed.far, far === near ? 0 : (depthCm - near) / (far - near)),
    colours: c.colours[(colourOffset + i) % c.colours.length],
    seed,
    offset: 50 + rng() * 400,
  };
}

/**
 * The wing beat at time `t` (s): `open` from flap.closed (wings up, seen
 * edge-on) to 1 (spread). The beat's rate wavers with noise and now and then
 * the butterfly glides with its wings held half open.
 */
export function wingOpen(spec, flap, t) {
  const rate = 2 * Math.PI * flap.hz;
  // Phase modulation by a slow noise: the beat speeds up and slows down by
  // about ±irregularity, and its rate stays positive (tested).
  const wobble = (flap.irregularity * rate) / (0.9 * 2);
  const phase = rate * t + wobble * noise1(spec.seed + 11, t * 0.9);
  const beat = flap.closed + (1 - flap.closed) * (0.5 + 0.5 * Math.cos(phase));
  const glide = flap.glideShare <= 0 ? 0 : smoothstep(1 - flap.glideShare, 1 - flap.glideShare * 0.6, wander(spec.seed + 23, t * 0.35));
  return { open: lerp(beat, flap.halfOpen, glide), phase, glide };
}

/** Grows a rectangle by `by` px on every side. */
export function inflate(r, by) {
  return { ...r, left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by };
}

const hits = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/** The vanishing point in scene px. */
export function vanishingPx(frame) {
  return [frame.box.left + frame.vanishingPoint[0] * frame.box.width, frame.box.top + frame.vanishingPoint[1] * frame.box.height];
}

/**
 * The flight area (scene px) at depth z: the orientation's area, seen at
 * the nearest depth, drawn towards the vanishing point by depthPull().
 */
export function areaAt(o, frame, zCm) {
  const { box } = frame;
  const [vx, vy] = vanishingPx(frame);
  const k = depthPull(o, zCm);
  const x0 = box.left + o.area[0] * box.width;
  const x1 = box.left + o.area[2] * box.width;
  const y0 = box.top + o.area[1] * box.height;
  const y1 = box.top + o.area[3] * box.height;
  return { left: vx + (x0 - vx) * k, right: vx + (x1 - vx) * k, top: vy + (y0 - vy) * k, bottom: vy + (y1 - vy) * k };
}

/** The keep-out rectangles grown by a butterfly's radius and the margin. */
export function padded(c, spec, rects) {
  const pad = spec.sizePx / 2 + (spec.marginPx ?? c.keepOut.marginPx);
  return rects.map((r) => inflate(r, pad));
}

/** Whether the middle of a flight area, where the butterfly mostly is, shows beside every one of `rects`. */
export function restsBeside(spec, spot, rects) {
  const x = (spot.left + spot.right) / 2;
  const y = (spot.top + spot.bottom) / 2;
  const r = spec.sizePx / 2;
  return !rects.some((k) => x > k.left - r && x < k.right + r && y > k.top - r && y < k.bottom + r);
}

/**
 * The flight area of butterfly `spec` among the keep-outs ([key, rect]):
 * pickSpot() clear of them all. One that flies behind the centre canvas (D70)
 * stays beside it when there is room, partly behind; when the canvas fills the
 * view, it flies behind it until the visitor walks on.
 */
export function pickSpotAmong(c, o, frame, spec, rng, entries) {
  const f = { ...frame, keepOut: onTheWay(spec, entries) };
  if (!spec.behind) return pickSpot(c, o, f, spec, rng);
  const centro = entries.filter(([key]) => isCentroKey(key)).map(([, r]) => r);
  return pickSpot(c, o, f, spec, rng, 40, null, centro) ?? pickSpot(c, o, f, spec, rng);
}

/**
 * A flight area of its own for one appearance: a random part of the area at
 * the butterfly's depth (spot.share of its width and height), clear of every
 * keep-out and reaching into the scene. `within` replaces that area (e.g.
 * the whole scene, when a dialog covers it). `beside`: rectangles it may reach
 * behind, but whose middle it stays out of (D70). Null when none fits.
 */
export function pickSpot(c, o, frame, spec, rng, tries = 40, within = null, beside = []) {
  const own = areaAt(o, frame, spec.depthCm);
  const a = within ?? own;
  const rects = padded(c, spec, frame.keepOut);
  const scene = { left: 0, top: 0, right: frame.sceneWidth, bottom: frame.sceneHeight };
  const r = spec.sizePx / 2;
  for (let i = 0; i < tries; i++) {
    // Smaller and smaller as the tries go on, so tight scenes still find room.
    const shrink = 1 - (0.6 * i) / tries;
    // As large as a part of its own area, wherever it is looked for.
    const w = Math.min(a.right - a.left, (own.right - own.left) * lerp(c.spot.share.min, c.spot.share.max, rng()) * shrink);
    const h = Math.min(a.bottom - a.top, (own.bottom - own.top) * lerp(c.spot.share.min, c.spot.share.max, rng()) * shrink);
    const left = lerp(a.left, a.right - w, rng());
    const top = lerp(a.top, a.bottom - h, rng());
    const spot = { left, top, right: left + w, bottom: top + h };
    if (rects.some((k) => hits(spot, k))) continue;
    if (!restsBeside(spec, spot, beside)) continue;
    // At least half of it on screen, the butterfly whole.
    const seenW = Math.min(spot.right, scene.right - r) - Math.max(spot.left, r);
    const seenH = Math.min(spot.bottom, scene.bottom - r) - Math.max(spot.top, r);
    if (seenW < w / 2 || seenH < h / 2) continue;
    return spot;
  }
  return null;
}

/**
 * A point beyond the picture's edge, reached from `from` (scene px) in a
 * straight line clear of the keep-outs: outwards from the vanishing point,
 * up, or to the right (the windows), in a shuffled order of preference.
 * Null when every way is blocked.
 */
export function edgePoint(c, frame, spec, from, rng) {
  const [vx, vy] = vanishingPx(frame);
  const rects = padded(c, spec, frame.keepOut);
  const out = spec.sizePx + 12;
  let ox = from[0] - vx;
  let oy = from[1] - vy;
  const n = Math.hypot(ox, oy) || 1;
  ox /= n;
  oy /= n;
  const dirs = [[ox, oy], [0, -1], [1, 0], [0.7, -0.7], [-0.7, -0.7], [-1, 0], [ox * 0.6, -0.8]];
  // The first two stay first; the rest come in a random order.
  const rest = dirs.slice(2).sort(() => rng() - 0.5);
  for (const [dx0, dy0] of [...dirs.slice(0, 2), ...rest]) {
    const m = Math.hypot(dx0, dy0) || 1;
    const dx = dx0 / m;
    const dy = dy0 / m;
    let ok = true;
    for (let s = 6; s < 6000; s += 6) {
      const x = from[0] + dx * s;
      const y = from[1] + dy * s;
      if (rects.some((r) => x > r.left && x < r.right && y > r.top && y < r.bottom)) {
        ok = false;
        break;
      }
      if (x < -out || x > frame.sceneWidth + out || y < -out || y > frame.sceneHeight + out) return [x, y];
    }
    if (!ok) continue;
  }
  return null;
}

/** Pushes a point out of every keep-out it is in, to the nearest side. */
export function pushOut(x, y, rects) {
  let px = x;
  let py = y;
  for (const r of rects) {
    if (!(px > r.left && px < r.right && py > r.top && py < r.bottom)) continue;
    const d = [px - r.left, r.right - px, py - r.top, r.bottom - py];
    const m = Math.min(...d);
    if (m === d[0]) px = r.left;
    else if (m === d[1]) px = r.right;
    else if (m === d[2]) py = r.top;
    else py = r.bottom;
  }
  return [px, py];
}

/**
 * The keep-outs that are dodged (D63's rule, 0.3-T12b; since 0.3-T12c the
 * "Salta a…" dialog, whose opening once moved flight areas): they never
 * move a butterfly's flight area and never push it at once; it dodges them
 * (dodgeOffset, dodgeStep, holdOut).
 */
export const isDodgedKey = (key) => key === 'menu';

/** Whether the segment a → b passes through the inside of rectangle r (Liang–Barsky). */
export function segmentHits(a, b, r) {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r.left], [dx, r.right - a[0]], [-dy, a[1] - r.top], [dy, r.bottom - a[1]]]) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return false;
  }
  return true;
}

/**
 * How far a butterfly dodging the dodged keep-outs is shifted from its own
 * point `p` (scene px): { x, y }, or null when nothing on screen is clear
 * and reached (the client then keeps it at the edge it is held at, since
 * 0.3-T12c). `at`: where it is shown now; `held`: the shift it heads for now
 * (null at first). `soft`: the dodged rectangles, `hard`: every other
 * keep-out, both already padded (padded()); `seen`: the dodged rectangles
 * grown by its radius only (where it would be over or under them);
 * `scene`: { width, height }; `r`: its radius, so it stays whole on screen.
 *
 * Its own point when that is clear and reached from `at` without crossing a
 * dodged rectangle; else the shift it already heads for, while that still
 * lands clear; else a new one, the nearest to `at` of the edges' lines
 * through `p` (so it slides along an edge) and then of the corners, reached
 * without crossing any dodged rectangle other than one it is beneath. With
 * the shift held, it flies its own path, only moved aside.
 */
export function dodgeOffset(p, at, held, soft, hard, seen, scene, r) {
  if (soft.length === 0) return { x: 0, y: 0 };
  const inside = (q, k) => q[0] > k.left && q[0] < k.right && q[1] > k.top && q[1] < k.bottom;
  const all = [...soft, ...hard];
  const clear = (q) => q[0] >= r && q[0] <= scene.width - r && q[1] >= r && q[1] <= scene.height - r && !all.some((k) => inside(q, k));
  const crossed = seen.filter((k) => !inside(at, k));
  const reached = (q) => !crossed.some((k) => segmentHits(at, q, k));
  if (clear(p) && reached(p)) return { x: 0, y: 0 };
  if (held) {
    const q = [p[0] + held.x, p[1] + held.y];
    if (clear(q) && reached(q)) return held;
  }
  const xs = all.flatMap((k) => [k.left, k.right]);
  const ys = all.flatMap((k) => [k.top, k.bottom]);
  const best = (cands) => {
    let pick = null;
    let d = Infinity;
    for (const q of cands) {
      const dq = Math.hypot(q[0] - at[0], q[1] - at[1]);
      if (dq < d && clear(q) && reached(q)) {
        d = dq;
        pick = q;
      }
    }
    return pick;
  };
  const q = best([...xs.map((x) => [x, p[1]]), ...ys.map((y) => [p[0], y])]) ?? best(xs.flatMap((x) => ys.map((y) => [x, y])));
  return q ? { x: q[0] - p[0], y: q[1] - p[1] } : null;
}

/**
 * Holds a point `q` out of rectangle `k` on the side `prev` (the point a
 * frame before, outside `k` or on its edge) was on, so the hold moves it no
 * farther than it went in, and never across to another side.
 */
export function holdOut(q, k, prev) {
  if (!(q[0] > k.left && q[0] < k.right && q[1] > k.top && q[1] < k.bottom)) return q;
  if (prev[0] <= k.left) return [k.left, q[1]];
  if (prev[0] >= k.right) return [k.right, q[1]];
  if (prev[1] <= k.top) return [q[0], k.top];
  return [q[0], k.bottom];
}

/**
 * A rectangle shrunk by `by` px on every side (where a butterfly of radius
 * `by` is wholly inside it), or null when nothing is left.
 */
export function innerRect(r, by) {
  const k = inflate(r, -by);
  return k.right > k.left && k.bottom > k.top ? k : null;
}

/**
 * 0.3-T12c: the shift that keeps a butterfly beneath a dialog that opened
 * over it: its own point `p` brought into `inner` (innerRect() of the
 * dialog by its radius), the nearest place there; { x: 0, y: 0 } when its
 * own point already is.
 */
export function beneathShift(p, inner) {
  return { x: clamp(p[0], inner.left, inner.right) - p[0], y: clamp(p[1], inner.top, inner.bottom) - p[1] };
}

/** Holds a point `q` inside rectangle `k` (it was inside a frame before: the hold never jumps). */
export function holdIn(q, k) {
  return [clamp(q[0], k.left, k.right), clamp(q[1], k.top, k.bottom)];
}

/**
 * One frame of the dodge: the offset { x, y, vx, vy } (px, px/s) from the
 * butterfly's own path towards `to` (the offset that would put it on its
 * target; { x: 0, y: 0 } to come back to its own path), critically damped
 * with time constant `followMs`, never faster than `maxPxPerS`. Smooth at
 * both ends: it starts and stops gently, and never jumps.
 */
export function dodgeStep(d, to, dtMs, followMs, maxPxPerS) {
  const dt = dtMs / 1000;
  if (dt <= 0) return { ...d };
  const w = 1000 / followMs;
  const e = Math.exp(-w * dt);
  const step = (x, v, target) => {
    const e0 = x - target;
    const k = v + w * e0;
    return [target + (e0 + k * dt) * e, (v - w * k * dt) * e];
  };
  let [x, vx] = step(d.x, d.vx, to.x);
  let [y, vy] = step(d.y, d.vy, to.y);
  const dx = x - d.x;
  const dy = y - d.y;
  const len = Math.hypot(dx, dy);
  const cap = maxPxPerS * dt;
  if (len > cap) {
    x = d.x + (dx * cap) / len;
    y = d.y + (dy * cap) / len;
    vx = (dx * maxPxPerS) / len;
    vy = (dy * maxPxPerS) / len;
  }
  return { x, y, vx, vy };
}

/** The top dodge speed of butterfly `spec` (px/s): from dodge.pxPerS.near to .far over the depth range. */
export function dodgeSpeed(c, o, spec) {
  const [near, far] = o.depthCm;
  return lerp(c.dodge.pxPerS.near, c.dodge.pxPerS.far, far === near ? 0 : clamp((spec.depthCm - near) / (far - near), 0, 1));
}

/**
 * The walk drift factor from the camera's lag behind its follower (cm):
 * 1 at rest, > 1 while walking forward, < 1 back, within maxFactor.
 */
export function driftFactor(lagCm, d) {
  const k = 1 + (lagCm / 100) * d.perMetre;
  return clamp(k, 1 / d.maxFactor, d.maxFactor);
}

/**
 * The drift at depth z, kept within the orientation's depth range (D61): a
 * butterfly already at the nearest depth drifts no nearer, at the farthest
 * no farther. Returns the factor and the depth it makes (cm).
 */
export function boundedDrift(o, zCm, k) {
  const kk = clamp(k, zCm / o.depthCm[1], zCm / o.depthCm[0]);
  return { k: kk, depthCm: zCm / kk };
}

/** The follower's next value: it trails `target` with time constant followMs. */
export function follow(current, target, dtMs, followMs) {
  return target + (current - target) * Math.exp(-dtMs / followMs);
}

const ease = (t) => smoothstep(0, 1, t);

/**
 * Where butterfly `spec` is at time `t` (s), in scene px.
 * `frame`: { box (the view box: image → scene px), sceneWidth, sceneHeight,
 * vanishingPoint ([x, y] image), keepOut (rectangles, scene px), drift (the
 * walk drift factor) }. `m`, the appearance's motion: { spot (its flight
 * area, scene px), spotFrom + spotAt (s) + glideMs (the area it glides
 * from, when the keep-outs moved, and how fast), enter { from: [x, y], at,
 * ms } and leave { to, at, ms } (seconds, from beyond the picture's edge
 * and back out) }.
 * Returns { x, y, rotation (deg), heading (the path's direction, px per
 * quarter second, leaning upright), scale, open, depthCm }.
 */
export function butterflyAt(spec, c, o, frame, t, m) {
  const [vx, vy] = vanishingPx(frame);
  const glideMs = m.glideMs ?? c.spot.glideMs;
  const glide = m.spotFrom && glideMs > 0 ? ease((t - m.spotAt) / (glideMs / 1000)) : 1;
  const rects = padded(c, spec, frame.keepOut);
  const { k, depthCm } = boundedDrift(o, spec.depthCm, frame.drift ?? 1);
  const position = (time) => {
    const tt = time * spec.speed + spec.offset;
    const a = m.spot;
    const b = m.spotFrom && glide < 1 ? m.spotFrom : a;
    const left = lerp(b.left, a.left, glide);
    const right = lerp(b.right, a.right, glide);
    const top = lerp(b.top, a.top, glide);
    const bottom = lerp(b.bottom, a.bottom, glide);
    let x = lerp(left, right, wander(spec.seed, tt));
    let y = lerp(top, bottom, wander(spec.seed + 1, tt * 0.87 + 3.7));
    // A small bounce with the wing beat.
    y += c.bobPx * Math.sin(wingOpen(spec, c.flap, time).phase);
    // Walk drift: away from (forward) or towards (back) the vanishing point.
    x = vx + (x - vx) * k;
    y = vy + (y - vy) * k;
    if (m.enter) {
      const p = ease((time - m.enter.at) / (m.enter.ms / 1000));
      x = lerp(m.enter.from[0], x, p);
      y = lerp(m.enter.from[1], y, p);
    }
    if (m.leave) {
      const p = ease((time - m.leave.at) / (m.leave.ms / 1000));
      x = lerp(x, m.leave.to[0], p);
      y = lerp(y, m.leave.to[1], p);
    }
    return pushOut(x, y, rects);
  };

  const [x, y] = position(t);
  // Heading from the path itself, leaning upright when it hovers.
  const [x2, y2] = position(t + 0.25);
  const vxp = x2 - x;
  const vyp = y2 - y - spec.sizePx * 0.25;
  const rotation = clamp((Math.atan2(vxp, -vyp) * 180) / Math.PI, -75, 75);
  return { x, y, rotation, heading: [vxp, vyp], scale: spec.sizePx / 100, open: wingOpen(spec, c.flap, t).open, depthCm };
}

/**
 * Under reduced motion: the one still butterfly's spot (scene px), the
 * clearest of a grid over the area at its depth, from the best few.
 * `keepOut` should already hold everything it must never meet (every
 * painting's centre canvas). Null when nothing is clear.
 */
export function stillSpot(c, o, frame, spec, rng) {
  const a = areaAt(o, frame, spec.depthCm);
  const rects = padded(c, spec, frame.keepOut);
  const r = spec.sizePx / 2 + 4;
  const found = [];
  for (let i = 0; i <= 12; i++) {
    for (let j = 0; j <= 8; j++) {
      const x = lerp(a.left, a.right, i / 12);
      const y = lerp(a.top, a.bottom, j / 8);
      if (x < r || y < r || x > frame.sceneWidth - r || y > frame.sceneHeight - r) continue;
      let gap = Infinity;
      for (const k of rects) {
        const dx = Math.max(k.left - x, 0, x - k.right);
        const dy = Math.max(k.top - y, 0, y - k.bottom);
        gap = Math.min(gap, Math.hypot(dx, dy));
      }
      if (gap > 0) found.push({ x, y, gap: Math.min(gap, 200) });
    }
  }
  if (found.length === 0) return null;
  found.sort((p, q) => q.gap - p.gap);
  const pick = found[Math.floor(rng() * Math.min(5, found.length))];
  return [pick.x, pick.y];
}

/**
 * The markup of butterfly `i`, seen from above, 100 × 100 px around its
 * centre, body up: two SVGs, the wings and the body. Soft-edged wings (a
 * radial gradient that fades out at the edge), no outlines. The wings sit in
 * their own element, `[data-ali]`, which the client scales in x with a CSS
 * transform for the beat, so the beat never repaints the SVG.
 */
export function butterflySvg(i, colours) {
  const id = `farfalla-${i}`;
  const { wing, light, body } = colours;
  // Left half; the right one is its mirror. The forewing sweeps up and out
  // to a rounded tip, the hindwing tucks under it: together one silhouette.
  const forewing = 'M0 -3 C -6 -20, -26 -40, -44 -38 C -52 -36, -50 -22, -42 -12 C -32 -2, -14 2, 0 2 Z';
  const hindwing = 'M0 0 C -14 0, -34 4, -38 16 C -41 27, -30 36, -18 33 C -8 30, -3 18, 0 6 Z';
  const half = (side) =>
    `<g transform="scale(${side},1)">` +
    `<path d="${hindwing}" fill="url(#${id}-b)"/>` +
    `<path d="${forewing}" fill="url(#${id}-a)"/>` +
    `<ellipse cx="-36" cy="-27" rx="5" ry="3.6" transform="rotate(-30 -36 -27)" fill="${body}" opacity="0.2"/>` +
    '</g>';
  return (
    '<div class="farfalla__ali" data-ali="">' +
    `<svg class="farfalla__svg" viewBox="-50 -50 100 100" width="100" height="100" aria-hidden="true" focusable="false">` +
    '<defs>' +
    `<radialGradient id="${id}-a" cx="-4" cy="-4" r="50" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${wing}" stop-opacity="0.95"/>` +
    `<stop offset="0.55" stop-color="${wing}" stop-opacity="0.92"/>` +
    `<stop offset="0.82" stop-color="${light}" stop-opacity="0.85"/>` +
    `<stop offset="1" stop-color="${light}" stop-opacity="0"/>` +
    '</radialGradient>' +
    `<radialGradient id="${id}-b" cx="-4" cy="4" r="40" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${wing}" stop-opacity="0.92"/>` +
    `<stop offset="0.6" stop-color="${wing}" stop-opacity="0.8"/>` +
    `<stop offset="0.85" stop-color="${light}" stop-opacity="0.75"/>` +
    `<stop offset="1" stop-color="${light}" stop-opacity="0"/>` +
    '</radialGradient>' +
    '</defs>' +
    `${half(1)}${half(-1)}` +
    '</svg>' +
    '</div>' +
    `<svg class="farfalla__svg" viewBox="-50 -50 100 100" width="100" height="100" aria-hidden="true" focusable="false">` +
    '<defs>' +
    `<linearGradient id="${id}-c" x1="0" y1="-18" x2="0" y2="20" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${body}" stop-opacity="0.95"/>` +
    `<stop offset="1" stop-color="${body}" stop-opacity="0.6"/>` +
    '</linearGradient>' +
    '</defs>' +
    `<ellipse cx="0" cy="1" rx="2.4" ry="16" fill="url(#${id}-c)"/>` +
    `<circle cx="0" cy="-15.5" r="2.6" fill="${body}" opacity="0.9"/>` +
    '</svg>'
  );
}
