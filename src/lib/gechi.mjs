// Geckos on the corridor's left wall (0.3-T12, D55, D59, D61). Pure
// functions, no DOM: the `gechi` config check, where a gecko may be, how it
// plans its walks, its gait at any moment and the SVG of one gecko.
// gechi-client.mjs puts them on the page.
//
// A gecko lives in wall coordinates: z (cm along the corridor, the same axis
// as the paintings' hang) and h (cm above the floor). It is drawn on the wall
// through the same camera as the paintings, so it streams past during a walk,
// scales with depth and follows the wall in the "Vedi" zoom.
//
// Where it may be:
// - on bare wall: never on a painting (its frame and a margin included), in
//   the configured height band;
// - never at a height whose line along the wall runs through the controls or
//   "Indietro" seen from a resting view (`forbiddenBands`): a walk carries
//   every point of the wall along its line, so this keeps a gecko off them
//   in every frame of every walk, not only at rest;
// - in the view it is in now (a camera, the visible picture and the opaque
//   things over the scene, the "occluders": the centre canvas, the "Vedi"
//   panel, the "Salta a…" dialog) it is either clear of every occluder, out
//   of the picture, or wholly hidden behind an opaque one (`classify`). Its
//   own walks at rest never cross an occluder's edge; it comes into view and
//   leaves only through the picture's edge.
//
// Seen from above, a gecko is drawn pointing up in a 100 × 100 box around
// its middle; the box is the wall square of side `lengthCm` around (z, h).

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isColour = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;
/** What the geckos keep clear of or hide behind (`keepOut.areas`). */
export const KEEP_OUT_AREAS = ['controlli', 'indietro', 'centro', 'pannello', 'menu'];

/** The configured count range: `count: 0` or a { min, max } with max 0 turns them off. */
export function countRange(c) {
  if (c?.count === 0) return { min: 0, max: 0 };
  return c?.count ?? { min: 0, max: 0 };
}

/** Errors in the `gechi` block; `wallHeightsCm`: each orientation's wall height. */
export function validateGechi(c, wallHeightsCm = []) {
  if (!c || typeof c !== 'object') return ['gechi missing'];
  const errors = [];
  const e = (m) => errors.push(`gechi.${m}`);
  const range = (r, name, lo = 0) => {
    if (!r || !isNum(r.min) || !isNum(r.max) || r.min < lo || r.min > r.max) e(`${name} needs ${lo} ≤ min ≤ max`);
  };
  const n = countRange(c);
  if (!(c.count === 0 || (Number.isInteger(n.min) && Number.isInteger(n.max) && n.min >= 0 && n.min <= n.max && n.max <= 4))) {
    e('count must be 0 or { min, max } integers with 0 ≤ min ≤ max ≤ 4');
  } else if (n.max > 0) {
    const w = c.countWeights;
    if (!Array.isArray(w) || w.length !== n.max - n.min + 1 || !w.every((v) => isNum(v) && v >= 0) || w.every((v) => v === 0)) {
      e(`countWeights needs ${n.max - n.min + 1} weights ≥ 0 (for ${n.min}…${n.max}), not all 0`);
    }
  }
  if (!isNum(c.lengthCm) || c.lengthCm < 5 || c.lengthCm > 80) e('lengthCm must be in [5, 80]');
  const b = c.bandCm;
  if (!Array.isArray(b) || b.length !== 2 || !b.every(isNum) || !(b[0] >= 0 && b[1] - b[0] >= (c.lengthCm ?? 0) * 2)) {
    e('bandCm must be [bottom, top] cm with room for two gecko lengths');
  } else {
    for (const wh of wallHeightsCm) if (b[1] > wh) e(`bandCm top must be within the wall (${wh} cm)`);
  }
  if (!isNum(c.wallMarginCm) || c.wallMarginCm < 0) e('wallMarginCm must be ≥ 0');
  const k = c.keepOut ?? {};
  if (!isNum(k.marginPx) || k.marginPx < 0) e('keepOut.marginPx must be ≥ 0');
  if (!Array.isArray(k.areas) || !k.areas.every((a) => KEEP_OUT_AREAS.includes(a))) e(`keepOut.areas must list some of ${KEEP_OUT_AREAS.join(', ')}`);
  range(c.speedCmS, 'speedCmS', 0.5);
  if (!isNum(c.exitSpeedCmS) || c.exitSpeedCmS <= 0) e('exitSpeedCmS must be positive');
  if (!isNum(c.turnDegPerS) || c.turnDegPerS <= 0) e('turnDegPerS must be positive');
  if (!isNum(c.strideCm) || c.strideCm <= 0) e('strideCm must be positive');
  range(c.moveCm, 'moveCm', 1);
  range(c.pauseMs, 'pauseMs');
  const g = c.gait ?? {};
  for (const key of ['legDeg', 'swayDeg', 'tailDeg']) if (!isNum(g[key]) || g[key] < 0 || g[key] > 60) e(`gait.${key} must be in [0, 60]`);
  if (!isNum(g.rampMs) || g.rampMs < 0) e('gait.rampMs must be ≥ 0');
  const ht = c.headTurn ?? {};
  if (!isNum(ht.share) || ht.share < 0 || ht.share > 1) e('headTurn.share must be in [0, 1]');
  if (!isNum(ht.maxDeg) || ht.maxDeg < 0 || ht.maxDeg > 60) e('headTurn.maxDeg must be in [0, 60]');
  if (!isNum(ht.ms) || ht.ms <= 0) e('headTurn.ms must be positive');
  if (!isNum(c.spawn?.nearShare) || c.spawn.nearShare < 0 || c.spawn.nearShare > 1) e('spawn.nearShare must be in [0, 1]');
  if (!isNum(c.spawn?.maxWalkCm) || c.spawn.maxWalkCm < (c.lengthCm ?? 0)) e('spawn.maxWalkCm must be at least one gecko length');
  if (!Array.isArray(c.colours) || c.colours.length === 0) e('colours must list at least one colour set');
  else {
    c.colours.forEach((col, i) => {
      for (const key of ['body', 'light', 'dark']) if (!isColour(col?.[key])) e(`colours[${i}].${key} must be a #rrggbb colour`);
    });
  }
  return errors;
}

/** How many geckos this appearance, by `countWeights`. */
export function drawCount(c, rng) {
  const { min, max } = countRange(c);
  if (max <= 0) return 0;
  const w = c.countWeights;
  const total = w.reduce((s, v) => s + v, 0);
  let r = rng() * total;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r < 0) return min + i;
  }
  return max;
}

// ---------------------------------------------------------------------------
// Where a gecko may be
// ---------------------------------------------------------------------------

/**
 * The paintings as wall rectangles (cm): their outer frame, widened by
 * `marginCm` (their shadow and some air). `items`: layoutPaintings().
 */
export function paintingObstacles(items, o, marginCm) {
  return items.map((it) => ({ it, fr: it.frameCm ?? o.hang.frameCm })).map(({ it, fr }) => ({
    z0: it.z - it.widthCm / 2 - fr - marginCm,
    z1: it.z + it.widthCm / 2 + fr + marginCm,
    h0: it.centreYCm - it.heightCm / 2 - fr - marginCm,
    h1: it.centreYCm + it.heightCm / 2 + fr + marginCm,
  }));
}

/** The wall's z range a gecko may use: from painting 1 to N, half a slot around. */
export function hangRange(items, o) {
  if (items.length === 0) return [0, 0];
  const s = o.hang.spacingCm / 2;
  return [items[0].z - s, items[items.length - 1].z + s];
}

function distToRect(z, h, r) {
  const dz = Math.max(r.z0 - z, 0, z - r.z1);
  const dh = Math.max(r.h0 - h, 0, h - r.h1);
  return Math.hypot(dz, dh);
}

/**
 * Whether a gecko of radius env.R fits at (z, h) on the wall: in the band,
 * off the forbidden heights, off every painting, inside the hang and away
 * from the other geckos (env.others, unless `alone`).
 */
export function wallFree(env, z, h, alone = false) {
  const R = env.R;
  if (z < env.zRange[0] || z > env.zRange[1]) return false;
  if (h - R < env.band[0] || h + R > env.band[1]) return false;
  for (const [a, b] of env.forbidden) if (h >= a && h <= b) return false;
  for (const r of env.obstacles) if (distToRect(z, h, r) < R) return false;
  if (!alone) for (const p of env.others ?? []) if (Math.hypot(p.z - z, p.h - h) < 2 * R + (env.gapCm ?? 0)) return false;
  return true;
}

/**
 * Where the other geckos are and will be: each one's position now and
 * points every R along the walks it has planned, for `env.others`.
 */
export function othersOf(geckos, self, t, cfg) {
  const R = cfg.lengthCm / 2;
  const out = [];
  for (const g of geckos) {
    if (g === self) continue;
    const p = poseAt(g, t, cfg);
    out.push({ z: p.z, h: p.h });
    for (const s of g.segs) {
      if (s.type !== 'walk' || s.t1 <= t) continue;
      for (const q of samples(s.a, s.b, Math.max(2, R))) out.push(q);
    }
  }
  return out;
}

/** The smallest distance (cm) from (z, h) to a painting or the band's edge, minus R. */
export function wallClearance(env, z, h) {
  let d = Math.min(h - env.band[0], env.band[1] - h);
  for (const r of env.obstacles) d = Math.min(d, distToRect(z, h, r));
  for (const [a, b] of env.forbidden) if (h < a) d = Math.min(d, a - h);
  else if (h > b) d = Math.min(d, h - b);
  return d - env.R;
}

/**
 * The gecko's footprint on screen: the box (scene px) around the projection
 * of the wall square of side 2R around (z, h), which holds the projection of
 * everything it draws. Null when a corner is behind the camera or nearer than
 * `view.nearCm`.
 */
export function footprint(view, z, h, R) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [dz, dh] of [[-R, R], [R, R], [R, -R], [-R, -R]]) {
    const p = view.project(z + dz, h + dh);
    if (!p || p[2] < (view.nearCm ?? 1)) return null;
    left = Math.min(left, p[0]);
    right = Math.max(right, p[0]);
    top = Math.min(top, p[1]);
    bottom = Math.max(bottom, p[1]);
  }
  return { left, top, right, bottom };
}

const overlaps = (a, b, m = 0) => a.right > b.left - m && a.left < b.right + m && a.bottom > b.top - m && a.top < b.bottom + m;
const inside = (a, b) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;

/**
 * How a gecko at (z, h) is seen in `view` ({ project, picture, occluders,
 * marginPx, nearCm }): 'out' (out of the picture or behind the camera),
 * 'hidden' (wholly behind an opaque occluder), 'clear' (in the picture,
 * clear of every occluder by marginPx; the picture's edge may cut it) or
 * 'edge' (touching an occluder: never by its own walking).
 */
export function classify(view, z, h, R) {
  const f = footprint(view, z, h, R);
  if (!f || !overlaps(f, view.picture)) return 'out';
  for (const o of view.occluders) if (o.opaque && inside(f, o)) return 'hidden';
  for (const o of view.occluders) if (overlaps(f, o, view.marginPx)) return 'edge';
  return 'clear';
}

/**
 * The heights (cm, of a gecko's middle) whose line along the wall, seen from
 * a resting view, brings a gecko of radius R onto one of `rects` (scene px:
 * the controls and "Indietro") somewhere in the picture: [[a, b], …], merged.
 * `view0` projects with the camera at z = 0 (a resting view; walks only move
 * it along z, so every resting and walking view sees the same lines).
 */
export function forbiddenBands(view0, rects, R, band, { marginPx = 0, stepCm = 2, zNearCm = 60, zFarCm = 5000, factor = 1.03 } = {}) {
  const out = [];
  let open = null;
  // Depth steps of 3 %: the footprint moves less than a third of its own
  // size from one to the next anywhere in the picture (tested).
  for (let h = band[0]; h <= band[1] + 1e-9; h += stepCm) {
    let hit = false;
    for (let zeta = Math.max(R + 1, zNearCm); zeta < zFarCm && !hit; zeta *= factor) {
      const f = footprint(view0, zeta, h, R);
      if (!f || !overlaps(f, view0.picture)) continue;
      // Only the part inside the picture is ever seen.
      const p = view0.picture;
      const seen = { left: Math.max(f.left, p.left), top: Math.max(f.top, p.top), right: Math.min(f.right, p.right), bottom: Math.min(f.bottom, p.bottom) };
      for (const r of rects) if (overlaps(seen, r, marginPx)) hit = true;
    }
    if (hit && open === null) open = h;
    if (!hit && open !== null) {
      out.push([open - stepCm, h]);
      open = null;
    }
  }
  if (open !== null) out.push([open - stepCm, band[1] + stepCm]);
  return out;
}

/** Samples along a straight wall segment, every `stepCm` (ends included). */
export function samples(a, b, stepCm) {
  const len = Math.hypot(b.z - a.z, b.h - a.h);
  const n = Math.max(1, Math.ceil(len / stepCm));
  return Array.from({ length: n + 1 }, (_, i) => ({ z: lerp(a.z, b.z, i / n), h: lerp(a.h, b.h, i / n) }));
}

/**
 * Whether a walk from `a` to `b` stays on free wall, and, in `view` (unless
 * null), keeps to the classes in `allowed` at every sample. Returns the
 * classes seen, or null when the walk is not possible.
 */
export function walkable(env, view, a, b, allowed, alone = false) {
  const seen = [];
  for (const p of samples(a, b, Math.max(1.5, env.R / 4))) {
    if (!wallFree(env, p.z, p.h, alone)) return null;
    if (view) {
      const k = classify(view, p.z, p.h, env.R);
      if (!allowed.includes(k)) return null;
      if (seen[seen.length - 1] !== k) seen.push(k);
    }
  }
  return seen;
}

/**
 * The shortest walk out of the picture from `from` through its edge, never
 * crossing an occluder: straight in one of a few directions, or two legs
 * (any wander move first). Returns the path [p1, …] (wall cm) or null.
 */
export function exitPath(env, view, from, rng, { maxCm = 900, tries = 14, stepCm = 3 } = {}) {
  const dirs = [180, 160, 200, 135, 225, 90, 270, 110, 250, 0, 45, 315].map((d) => (d * Math.PI) / 180);
  // On its way out a gecko may go past the hang's ends (but not through another gecko).
  const wide = { ...env, zRange: [env.zRange[0] - maxCm, env.zRange[1] + maxCm] };
  const march = (p) => {
    let best = null;
    for (const th of dirs) {
      const dz = Math.cos(th);
      const dh = Math.sin(th);
      for (let s = stepCm; s <= maxCm; s += stepCm) {
        const q = { z: p.z + dz * s, h: p.h + dh * s };
        if (!wallFree(wide, q.z, q.h)) break;
        const k = classify(view, q.z, q.h, env.R);
        if (k === 'edge' || k === 'hidden') break;
        if (k === 'out') {
          // A little further, so the whole gecko is out.
          const end = { z: q.z + dz * env.R * 0.5, h: q.h + dh * env.R * 0.5 };
          if (!best || s < best.len) best = { len: s, end: wallFree(wide, end.z, end.h) ? end : q };
          break;
        }
      }
    }
    return best;
  };
  const direct = march(from);
  if (direct) return [direct.end];
  let best = null;
  for (let i = 0; i < tries; i++) {
    const th = rng() * TAU;
    const len = 15 + rng() * 80;
    const mid = { z: from.z + Math.cos(th) * len, h: from.h + Math.sin(th) * len };
    if (!walkable(env, view, from, mid, ['clear'])) continue;
    const m = march(mid);
    if (m && (!best || len + m.len < best.len)) best = { len: len + m.len, path: [mid, m.end] };
  }
  return best ? best.path : null;
}

/** A wander move from `from` within the view (clear all the way), or null. */
export function wanderTarget(env, view, from, heading, cfg, rng, tries = 30) {
  for (let i = 0; i < tries; i++) {
    // Mostly onwards, sometimes anywhere.
    const th = rng() < 0.6 ? heading + (rng() - 0.5) * Math.PI : rng() * TAU;
    const len = lerp(cfg.moveCm.min, cfg.moveCm.max, rng());
    const to = { z: from.z + Math.cos(th) * len, h: from.h + Math.sin(th) * len };
    if (!wallFree(env, to.z, to.h)) continue;
    if (walkable(env, view, from, to, ['clear'])) return to;
  }
  return null;
}

/** The length (cm) of a walk from `from` along `path`. */
export function pathLength(from, path) {
  let len = 0;
  let p = from;
  for (const q of path) {
    len += Math.hypot(q.z - p.z, q.h - p.h);
    p = q;
  }
  return len;
}

/**
 * A place to spawn a gecko that walks into view from the picture's near
 * edge: at a random height it marches along the wall from `zeta[0]` (cm
 * ahead of `cameraZ`) until it is seen, starts just before that, out of the
 * picture, and walks in to a clear spot at most `maxCm` away, crossing no
 * occluder. Returns { start, path } or null.
 */
export function entryPlan(env, view, cameraZ, zeta, rng, { tries = 40, maxCm = 90, stepCm = 3 } = {}) {
  const wide = { ...env, zRange: [-Infinity, Infinity] };
  for (let i = 0; i < tries; i++) {
    const h = lerp(env.band[0] + env.R, env.band[1] - env.R, rng());
    let z = cameraZ + zeta[0];
    while (z < cameraZ + zeta[1] && classify(view, z, h, env.R) === 'out') z += stepCm;
    if (classify(view, z, h, env.R) !== 'clear') continue;
    const start = { z: z - stepCm - env.R * 0.5, h };
    if (!wallFree(wide, start.z, start.h)) continue;
    for (let k = 0; k < 4; k++) {
      const inner = lerp(env.R, Math.max(env.R, maxCm - (z - start.z)), rng());
      const to = { z: z + inner, h };
      if (!wallFree(env, to.z, to.h)) continue;
      if (classify(view, to.z, to.h, env.R) !== 'clear') continue;
      const seen = walkable(wide, view, start, to, ['out', 'clear']);
      if (seen && seen[0] === 'out') return { start, path: [to] };
    }
  }
  return null;
}

/** A spot anywhere along the hang that is out of view now (out of the picture or hidden). */
export function hiddenSpot(env, view, rng, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const p = { z: lerp(env.zRange[0], env.zRange[1], rng()), h: lerp(env.band[0] + env.R, env.band[1] - env.R, rng()) };
    if (!wallFree(env, p.z, p.h)) continue;
    const k = classify(view, p.z, p.h, env.R);
    if (k === 'out' || k === 'hidden') return p;
  }
  return null;
}

/**
 * Where to go, within `reachCm`, so that the gecko is not touching an
 * occluder in `view` (the view the camera is heading to): the nearest free
 * spot that is clear, out or hidden there. Far down the wall a gecko is seen
 * edge-on and the margin spans metres of wall; when no spot clears it in
 * reach, the nearest one that at least does not overlap an occluder.
 * Null when none is found.
 */
export function escapeTarget(env, view, from, reachCm, rng, tries = 160) {
  const tight = { ...view, marginPx: 0 };
  let best = null;
  let fallback = null;
  for (let i = 0; i < tries; i++) {
    const th = rng() * TAU;
    const len = reachCm * (0.15 + 0.85 * rng());
    const to = { z: from.z + Math.cos(th) * len, h: from.h + Math.sin(th) * len };
    if (!wallFree(env, to.z, to.h)) continue;
    const clear = classify(view, to.z, to.h, env.R) !== 'edge';
    if (!clear && (fallback && len >= fallback.len || classify(tight, to.z, to.h, env.R) === 'edge')) continue;
    if (!walkable(env, null, from, to, [])) continue;
    if (clear && (!best || len < best.len)) best = { len, to };
    else if (!clear && (!fallback || len < fallback.len)) fallback = { len, to };
  }
  return (best ?? fallback)?.to ?? null;
}

/**
 * Under reduced motion: one still spot, relative to the resting camera
 * (zeta = z − cameraZ), that is good for every painting: `env` holds, at
 * every slot, the largest painting there could be. The clearest of the
 * candidates that are clear in `view`, picked among the best few.
 */
export function stillSpot(env, view, zeta, rng, { stepCm = 3 } = {}) {
  // A grid over the wall (the clear room can be small on a phone), scored.
  const found = [];
  for (let z = zeta[0]; z <= Math.min(zeta[1], 1500); z += stepCm) {
    for (let h = env.band[0] + env.R; h <= env.band[1] - env.R; h += stepCm * 1.5) {
      if (!wallFree(env, z, h, true) || classify(view, z, h, env.R) !== 'clear') continue;
      // Its gap on screen to the occluders and the picture's edge, in gecko radii.
      const f = footprint(view, z, h, env.R);
      const r = (f.right - f.left) / 2;
      let gap = Math.min(f.left - view.picture.left, view.picture.right - f.right, f.top - view.picture.top, view.picture.bottom - f.bottom);
      for (const o of view.occluders) {
        const dx = Math.max(o.left - f.right, 0, f.left - o.right);
        const dy = Math.max(o.top - f.bottom, 0, f.top - o.bottom);
        gap = Math.min(gap, Math.hypot(dx, dy));
      }
      found.push({ z, h, score: Math.min(gap / r, 3) + Math.min(wallClearance(env, z, h) / env.R, 2) });
    }
  }
  if (found.length === 0) return null;
  found.sort((a, b) => b.score - a.score);
  const pick = found[Math.floor(rng() * Math.min(8, found.length))];
  return { zeta: pick.z, h: pick.h, heading: rng() * TAU };
}

// ---------------------------------------------------------------------------
// Motion: a queue of segments (pause, turn, walk), and the pose at any time
// ---------------------------------------------------------------------------

/** A gecko with its fixed traits; `colours` from the config. */
export function createGecko(index, at, colours, rng) {
  return {
    index,
    colours,
    z: at.z,
    h: at.h,
    heading: at.heading ?? rng() * TAU,
    phase: rng() * TAU,
    head: 0,
    amp: 0,
    mode: 'idle',
    segs: [],
  };
}

const wrapAngle = (a) => ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI;

/** Distance along a walk of length L lasting T (ms) at time u, with short ramps. */
function walkDistance(L, T, u, rampMs) {
  const ta = Math.min(rampMs, T / 3);
  const v = L / (T - ta);
  if (u <= 0) return 0;
  if (u >= T) return L;
  if (u < ta) return (v * u * u) / (2 * ta);
  if (u > T - ta) {
    const w = T - u;
    return L - (v * w * w) / (2 * ta);
  }
  return v * (u - ta / 2);
}

/** The pose at time t (ms) within segment s. */
export function segmentPose(s, t, cfg) {
  const u = clamp(t - s.t0, 0, Math.max(0, s.t1 - s.t0));
  const ramp = cfg.gait.rampMs;
  if (s.type === 'walk') {
    const L = Math.hypot(s.b.z - s.a.z, s.b.h - s.a.h);
    const T = s.t1 - s.t0;
    const d = L > 0 ? walkDistance(L, T, u, ramp) : 0;
    const k = L > 0 ? d / L : 1;
    const amp = ramp > 0 ? Math.min(1, u / ramp, (T - u) / ramp) : 1;
    return { z: lerp(s.a.z, s.b.z, k), h: lerp(s.a.h, s.b.h, k), heading: s.heading, phase: s.phase0 + (TAU * d) / cfg.strideCm, amp: Math.max(0, amp), head: s.head0 * Math.max(0, 1 - u / 200) };
  }
  if (s.type === 'turn') {
    const T = Math.max(1, s.t1 - s.t0);
    const k = 0.5 - 0.5 * Math.cos((Math.PI * u) / T);
    const swept = Math.abs(s.to - s.from) * k;
    const amp = 0.6 * Math.min(1, u / Math.max(1, ramp), (T - u) / Math.max(1, ramp));
    return { z: s.z, h: s.h, heading: s.from + (s.to - s.from) * k, phase: s.phase0 + (TAU * swept * cfg.lengthCm * 0.3) / cfg.strideCm, amp: Math.max(0, amp), head: s.head0 * Math.max(0, 1 - u / 200) };
  }
  // Pause: the legs settle from where they were, the head may turn.
  let head = s.head0;
  for (const turn of s.heads ?? []) {
    if (t <= turn.t0) break;
    const k = clamp((t - turn.t0) / Math.max(1, turn.t1 - turn.t0), 0, 1);
    head = lerp(turn.from, turn.to, 0.5 - 0.5 * Math.cos(Math.PI * k));
  }
  const amp = s.amp0 * Math.max(0, 1 - u / Math.max(1, ramp));
  return { z: s.z, h: s.h, heading: s.heading, phase: s.phase0, amp, head };
}

/** The gecko's pose at time t: from its current segment, or where it stands. */
export function poseAt(g, t, cfg) {
  const s = g.segs.find((x) => t < x.t1) ?? g.segs[g.segs.length - 1];
  if (!s) return { z: g.z, h: g.h, heading: g.heading, phase: g.phase, amp: g.amp, head: g.head };
  return segmentPose(s, t, cfg);
}

/** Cuts the gecko's plan at time t: it stands where it is (its pose kept). */
export function rebase(g, t, cfg) {
  const p = poseAt(g, t, cfg);
  Object.assign(g, { z: p.z, h: p.h, heading: p.heading, phase: p.phase, amp: p.amp, head: p.head });
  g.segs = [];
  return p;
}

/** Drops the segments that ended before t, keeping the end pose. */
export function advance(g, t, cfg) {
  while (g.segs.length > 0 && g.segs[0].t1 <= t) {
    const s = g.segs.shift();
    const p = segmentPose(s, s.t1, cfg);
    Object.assign(g, { z: p.z, h: p.h, heading: p.heading, phase: p.phase, amp: p.amp, head: p.head });
  }
}

/** The end time of the gecko's plan (its start time when empty). */
export function planEnd(g, t) {
  return g.segs.length > 0 ? g.segs[g.segs.length - 1].t1 : t;
}

function lastPose(g, t, cfg) {
  const s = g.segs[g.segs.length - 1];
  return s ? segmentPose(s, s.t1, cfg) : { z: g.z, h: g.h, heading: g.heading, phase: g.phase, amp: g.amp, head: g.head };
}

/** Adds a pause of `ms` (Infinity allowed), with head turns now and then. */
export function addPause(g, t, ms, cfg, rng, { headTurns = true } = {}) {
  const t0 = planEnd(g, t);
  const p = lastPose(g, t, cfg);
  const heads = [];
  if (headTurns && Number.isFinite(ms) && ms > cfg.headTurn.ms * 2) {
    let at = t0 + 150 + rng() * 400;
    let from = p.head;
    while (at + cfg.headTurn.ms < t0 + ms - 100) {
      if (rng() < cfg.headTurn.share) {
        const to = rng() < 0.3 ? 0 : (rng() * 2 - 1) * cfg.headTurn.maxDeg;
        heads.push({ t0: at, t1: at + cfg.headTurn.ms, from, to });
        from = to;
      }
      at += cfg.headTurn.ms + 300 + rng() * 900;
    }
  }
  g.segs.push({ type: 'pause', t0, t1: t0 + ms, z: p.z, h: p.h, heading: p.heading, phase0: p.phase, amp0: p.amp, head0: p.head, heads });
  return t0 + ms;
}

/** Adds a turn and a walk to each point of `path` at `speed` cm/s. */
export function addWalk(g, t, path, speed, cfg) {
  let t0 = planEnd(g, t);
  for (const to of path) {
    const p = lastPose(g, t, cfg);
    const dz = to.z - p.z;
    const dh = to.h - p.h;
    const len = Math.hypot(dz, dh);
    if (len < 0.01) continue;
    const want = Math.atan2(dh, dz);
    const target = p.heading + wrapAngle(want - p.heading);
    const turnMs = (Math.abs(target - p.heading) * 180) / Math.PI / cfg.turnDegPerS * 1000;
    if (turnMs > 16) {
      g.segs.push({ type: 'turn', t0, t1: t0 + turnMs, z: p.z, h: p.h, from: p.heading, to: target, phase0: p.phase, head0: p.head });
      t0 += turnMs;
    }
    const p2 = lastPose(g, t, cfg);
    const ms = (len / speed) * 1000 + cfg.gait.rampMs;
    g.segs.push({ type: 'walk', t0, t1: t0 + ms, a: { z: p2.z, h: p2.h }, b: { z: to.z, h: to.h }, heading: target, phase0: p2.phase, head0: p2.head });
    t0 += ms;
  }
  return t0;
}

const between = (r, rng) => lerp(r.min, r.max, rng());

/**
 * What a gecko does next once its plan has run out, given the view and the
 * free wall (`env`, with the other geckos): it stands still while the
 * camera moves; leaving, it walks off the picture (first off an occluder it
 * touches) and is 'gone' once out of view; otherwise it pauses and wanders
 * in view, steps off an occluder it touches, or waits where it is when out
 * of view. Returns 'gone' or null.
 */
export function nextPlan(g, now, view, env, cfg, rng) {
  const R = env.R;
  const cls = classify(view, g.z, g.h, R);
  if (view.moving) {
    addPause(g, now, Infinity, cfg, rng, { headTurns: false });
    return null;
  }
  if (g.mode === 'enter') g.mode = 'wander';
  if (g.mode === 'exit') {
    if (cls === 'out' || cls === 'hidden') return 'gone';
    if (cls === 'edge') {
      const to = escapeTarget(env, view, { z: g.z, h: g.h }, 3 * R, rng);
      if (to) addWalk(g, now, [to], cfg.exitSpeedCmS, cfg);
      else addPause(g, now, 300, cfg, rng);
      return null;
    }
    const path = exitPath(env, view, { z: g.z, h: g.h }, rng);
    if (path) addWalk(g, now, path, cfg.exitSpeedCmS, cfg);
    else addPause(g, now, 500, cfg, rng);
    return null;
  }
  if (cls === 'edge') {
    const to = escapeTarget(env, view, { z: g.z, h: g.h }, 3 * R, rng);
    if (to) addWalk(g, now, [to], cfg.exitSpeedCmS, cfg);
    else addPause(g, now, 300, cfg, rng);
    return null;
  }
  if (cls !== 'clear') {
    // Out of view: it waits where it is until the visitor comes.
    addPause(g, now, Infinity, cfg, rng, { headTurns: false });
    return null;
  }
  if (g.justWalked) {
    g.justWalked = false;
    addPause(g, now, between(cfg.pauseMs, rng), cfg, rng);
    return null;
  }
  const to = wanderTarget(env, view, { z: g.z, h: g.h }, g.heading, cfg, rng);
  if (to) {
    addWalk(g, now, [to], between(cfg.speedCmS, rng), cfg);
    g.justWalked = true;
  } else addPause(g, now, between(cfg.pauseMs, rng), cfg, rng);
  return null;
}

/** The angles (deg) of each part at a pose: legs, body sway, tail, head. */
export function partAngles(p, cfg) {
  const a = cfg.gait;
  const s = Math.sin(p.phase);
  const cs = Math.cos(p.phase);
  const leg = a.legDeg * p.amp * s;
  const sway = a.swayDeg * p.amp * cs;
  return {
    // Diagonal pairs swing together: front left with hind right.
    frontLeft: leg,
    hindRight: -leg,
    frontRight: leg,
    hindLeft: -leg,
    body: sway,
    tail: -a.tailDeg * p.amp * cs,
    tip: -a.tailDeg * 0.8 * p.amp * Math.cos(p.phase - 0.9),
    head: -0.6 * sway + p.head,
  };
}

/** The CSS rotation (deg) of the gecko, drawn pointing up, for a wall heading (rad). */
export function headingDeg(heading) {
  return 90 - (heading * 180) / Math.PI;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Joints in the 100 × 100 box (px from its top left), for transform-origin. */
export const JOINTS = {
  frontLeft: [43.5, 27],
  frontRight: [56.5, 27],
  hindLeft: [44, 52],
  hindRight: [56, 52],
  tail: [50, 55],
  tip: [50, 77],
  head: [50, 20],
};

/**
 * The markup of gecko `i`, seen from above, pointing up: soft shapes (radial
 * gradients that fade at the edge), no outlines. Every moving part is its own
 * element ([data-p="…"]), turned with a CSS transform about its joint, so the
 * gait never repaints an SVG; `[data-corpo]` holds them all and turns with
 * the heading and the body's sway.
 */
export function geckoSvg(i, colours) {
  const id = `geco-${i}`;
  const { body, light, dark } = colours;
  const svg = (inner, defs = '') =>
    `<svg class="geco__svg" viewBox="-50 -50 100 100" width="100" height="100" aria-hidden="true" focusable="false">${defs}${inner}</svg>`;
  const part = (name, inner) => `<div class="geco__parte" data-p="${name}">${inner}</div>`;
  const toes = (pts) => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.25" fill="${body}" opacity="0.9"/>`).join('');
  const limb = (d, foot) =>
    `<path d="${d}" fill="none" stroke="${body}" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round" opacity="0.93"/>` + toes(foot);
  const front = limb('M -6.5 -23 L -13.5 -25.5 L -16.5 -32', [[-19.2, -34.4], [-17.8, -36.2], [-15.8, -36.4], [-14.2, -35], [-19.8, -32.4]]);
  const hind = limb('M -6 2 L -14 4.5 L -17 12', [[-19.8, 13.8], [-18.6, 15.8], [-16.6, 16.2], [-15, 14.8], [-20.2, 11.6]]);
  const mirror = (inner) => `<g transform="scale(-1,1)">${inner}</g>`;
  // Each drawing holds the gradient it uses, and names a plain colour in case it
  // is not painted: a gecko never loses its colour (0.8-T8).
  const fill = (name) => `fill="url(#${id}-${name}) ${body}"`;
  const torsoDefs =
    '<defs>' +
    `<radialGradient id="${id}-c" cx="0" cy="-12" r="22" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${light}" stop-opacity="0.95"/>` +
    `<stop offset="0.45" stop-color="${body}" stop-opacity="0.95"/>` +
    `<stop offset="0.86" stop-color="${body}" stop-opacity="0.85"/>` +
    `<stop offset="1" stop-color="${body}" stop-opacity="0"/>` +
    '</radialGradient>' +
    '</defs>';
  const headDefs =
    '<defs>' +
    `<radialGradient id="${id}-t" cx="0" cy="-40" r="10.5" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${light}" stop-opacity="0.95"/>` +
    `<stop offset="0.55" stop-color="${body}" stop-opacity="0.95"/>` +
    `<stop offset="1" stop-color="${body}" stop-opacity="0.2"/>` +
    '</radialGradient>' +
    '</defs>';
  const tailDefs = (name) =>
    '<defs>' +
    `<linearGradient id="${id}-${name}" x1="-5" y1="0" x2="5" y2="0" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${body}" stop-opacity="0.45"/>` +
    `<stop offset="0.3" stop-color="${body}" stop-opacity="0.95"/>` +
    `<stop offset="0.5" stop-color="${light}" stop-opacity="0.55"/>` +
    `<stop offset="0.7" stop-color="${body}" stop-opacity="0.95"/>` +
    `<stop offset="1" stop-color="${body}" stop-opacity="0.45"/>` +
    '</linearGradient>' +
    '</defs>';
  const spots = [[-3, -21, 2.2, 1.4], [3.4, -15, 2, 1.3], [-2.6, -7, 2.1, 1.3], [2.8, -1.5, 1.8, 1.2], [0.2, -27, 1.6, 1]]
    .map(([x, y, rx, ry]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${dark}" opacity="0.32"/>`)
    .join('');
  const torso = `<path d="M0 -33 C 6 -32, 8.5 -22, 8.5 -12 C 8.5 -2, 6.5 6, 0 9 C -6.5 6, -8.5 -2, -8.5 -12 C -8.5 -22, -6 -32, 0 -33 Z" ${fill('c')}/>${spots}`;
  // The tail in two pieces with the same soft fill, overlapping at the joint.
  const tail = `<path d="M -5.2 1 C -4.8 12, -3.3 21, -2.7 29.5 L 2.7 29.5 C 3.3 21, 4.8 12, 5.2 1 Z" ${fill('k')}/>` +
    `<ellipse cx="0" cy="12" rx="1.7" ry="1.1" fill="${dark}" opacity="0.28"/><ellipse cx="0.3" cy="21" rx="1.3" ry="0.9" fill="${dark}" opacity="0.24"/>`;
  const tip = `<path d="M -2.8 26 C -2.5 34, -1.3 42, 0 49.5 C 1.3 42, 2.5 34, 2.8 26 Z" ${fill('p')}/>` +
    `<ellipse cx="0" cy="34" rx="0.9" ry="0.8" fill="${dark}" opacity="0.22"/>`;
  const head =
    `<path d="M0 -48 C 5 -48, 7.6 -44, 7.6 -39 C 7.6 -34, 5 -31, 0 -29.5 C -5 -31, -7.6 -34, -7.6 -39 C -7.6 -44, -5 -48, 0 -48 Z" ${fill('t')}/>` +
    `<circle cx="-5.1" cy="-40.6" r="1.75" fill="${dark}" opacity="0.92"/><circle cx="5.1" cy="-40.6" r="1.75" fill="${dark}" opacity="0.92"/>` +
    `<circle cx="-5.5" cy="-41.2" r="0.5" fill="${light}"/><circle cx="4.7" cy="-41.2" r="0.5" fill="${light}"/>`;
  return (
    '<div class="geco__corpo" data-corpo="">' +
    part('hindLeft', svg(hind)) +
    part('hindRight', svg(mirror(hind))) +
    part('frontLeft', svg(front)) +
    part('frontRight', svg(mirror(front))) +
    part('tail', svg(tail, tailDefs('k')) + part('tip', svg(tip, tailDefs('p')))) +
    svg(torso, torsoDefs) +
    part('head', svg(head, headDefs)) +
    '</div>'
  );
}
