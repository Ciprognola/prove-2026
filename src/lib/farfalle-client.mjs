// Butterflies over the corridor, in the browser (0.3-T10, D40; appearances
// 0.3-T12, D55, D59, D61). One small inline SVG per butterfly in a layer
// over the paintings (aria-hidden, no pointer events), moved with CSS
// transforms only, the wing beat included (the wings are their own layer,
// scaled in x). The paths come from farfalle.mjs and every number from the
// `farfalle` block of corridoio-scena.json.
//
// An appearance: start() lets 2–3 butterflies fly in from beyond the
// picture's edge, each to a flight area of its own clear of the keep-outs;
// leave() sends them out of the picture again, and onGone() follows. They
// stay through "Salta a…" (D59): its dialog never moves a flight area; each
// keeps its own flight and dodges it, gliding to its edge and held there
// (D63's rule, 0.3-T12c). "Vedi" leaves them in the corridor (D65): hide()
// fades them out where they are, then their loop stops and their clock
// waits; show() fades them back in at the same places and they fly on.
// Their own light requestAnimationFrame loop runs only while they are there
// and shown, and never while the tab is hidden; its clock advances with the
// frames, so nothing jumps when the tab comes back.
import {
  boundedDrift,
  butterflyAt,
  butterflySpec,
  butterflySvg,
  dodgeSpeed,
  dodgeStep,
  dodgeOffset,
  beneathShift,
  driftFactor,
  edgePoint,
  follow,
  holdIn,
  inflate,
  onTheWay,
  innerRect,
  isCentroKey,
  isDodgedKey,
  padded,
  pickSpotAmong,
  holdOut,
  restsBeside,
  stillSpot,
} from './farfalle.mjs';

const MAX_STEP_MS = 100;
const between = (r, rng) => r.min + (r.max - r.min) * rng();
const hits = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
const deg = (hx, hy) => Math.min(75, Math.max(-75, (Math.atan2(hx, -hy) * 180) / Math.PI));

/**
 * `layer`: the empty [data-farfalle] element over the scene. `scene`: the
 * element the layer covers (its box is the scene px origin). `frame()`:
 * { orientation, box, size, cameraZ, vanishingPoint } of the corridor now.
 * `under`: a second such element, below the centre canvas, for the ones that
 * may fly behind it (D70); without it they all stay in `layer`.
 * `keepOut`: what the butterflies never cross, as { area, el } (area: one of
 * KEEP_OUT_AREAS; only those listed in `keepOut.areas` count). The
 * rectangles are measured from the page and glide to a new place over
 * `keepOut.followMs` (the centre canvas changes size between paintings).
 */
export function createFarfalle(layer, { config, scene, frame, under = null, keepOut = [], onGone = () => {} }) {
  const c = config;
  if (!layer || !c) return null;
  const areas = keepOut.filter((k) => k?.el && c.keepOut.areas.includes(k.area));
  // { spec, el, wings, m, gone, dodge (offset from its own path), at (shown), clear (per dodged key) }
  let flies = [];
  let clock = 0;
  let last = null;
  let raf = 0;
  let anchor = null;
  let rng = Math.random;
  let leaving = false;
  let still = false;
  let opacity = 1;
  // D65, "Vedi" open: `veil` multiplies the layer's opacity (0 = hidden);
  // `hiding` while it fades out, `hidden` once it has (the loop stopped).
  let veil = 1;
  let veilRaf = 0;
  let hiding = false;
  let hidden = false;
  // Measured (targets) and as used now (rects), by area.
  let targets = new Map();
  const rects = new Map();
  // Keep-outs that are not on the page yet: the next painting's canvas
  // during a walk.
  const extra = new Map();
  let lastPlaced = [];

  function measure() {
    const s = scene.getBoundingClientRect();
    targets = new Map();
    for (const k of areas) {
      const el = typeof k.el === 'function' ? k.el() : k.el;
      if (!el || el.getClientRects().length === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const key = k.key ?? k.area;
      targets.set(key, { key, left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top });
    }
    for (const [key, r] of extra) targets.set(key, { ...r, key });
  }

  /** Moves the rectangles in use towards the measured ones; at once when `snap`. */
  function glide(dt, snap) {
    for (const key of rects.keys()) if (!targets.has(key)) rects.delete(key);
    for (const [key, to] of targets) {
      const now = rects.get(key);
      if (!now || snap || c.keepOut.followMs <= 0) {
        rects.set(key, { ...to });
        continue;
      }
      for (const side of ['left', 'top', 'right', 'bottom']) now[side] = follow(now[side], to[side], dt, c.keepOut.followMs);
    }
  }

  function flightFrame(f, keep) {
    return { box: f.box, sceneWidth: f.size.width, sceneHeight: f.size.height, vanishingPoint: f.vanishingPoint, keepOut: keep };
  }

  function makeEl(spec) {
    const el = document.createElement('div');
    el.className = 'farfalla';
    el.innerHTML = butterflySvg(spec.index, spec.colours);
    el.style.transform = 'translate3d(-200px, -200px, 0)';
    (spec.behind && under ? under : layer).append(el);
    return { el, wings: el.querySelector('[data-ali]') };
  }

  /**
   * Gives butterflies whose flight area meets a keep-out a new one, gliding
   * there. The "Salta a…" dialog never does: it is dodged (dodge()).
   */
  function repick() {
    if (still) return;
    const f = frame();
    const o = c.orientations[f.orientation];
    const entries = [...targets].filter(([key]) => !isDodgedKey(key));
    const way = (spec) => flightFrame(f, onTheWay(spec, entries));
    const centro = entries.filter(([key]) => isCentroKey(key)).map(([, r]) => r);
    for (const [i, b] of flies.entries()) {
      if (b.m.leave || !b.m.spot) continue;
      const blocked = padded(c, b.spec, way(b.spec).keepOut).some((r) => hits(b.m.spot, r));
      if (!blocked && (!b.spec.behind || restsBeside(b.spec, b.m.spot, centro))) continue;
      const spot = pickSpotAmong(c, o, flightFrame(f, []), b.spec, rng, entries);
      // Still behind the canvas: it carries on where it is.
      if (spot && !blocked && !restsBeside(b.spec, spot, centro)) continue;
      if (!spot) {
        // No room left (a wider centre canvas after a walk): it flies out early.
        const here = lastPlaced[i];
        const at = here ? [here.x, here.y] : [(b.m.spot.left + b.m.spot.right) / 2, (b.m.spot.top + b.m.spot.bottom) / 2];
        const to = edgePoint(c, way(b.spec), b.spec, at, rng) ?? b.m.enter?.from ?? [at[0], -200];
        b.m.leave = { to, at: clock, ms: between(c.leaveMs, rng) };
        continue;
      }
      b.m.spotFrom = b.m.spot;
      b.m.spot = spot;
      b.m.spotAt = clock;
      b.m.glideMs = c.spot.glideMs;
    }
  }

  /**
   * D63's rule (0.3-T12b; for the "Salta a…" dialog since 0.3-T12c): a
   * butterfly dodging the dodged keep-outs (`soft`: [key, rect]), one frame
   * of `dt` ms on. It heads for a point that rides its own flight
   * (dodgeOffset: its own point, its path moved aside, or the edge it slides
   * along); what is left between where it is shown and that point closes
   * gently (dodgeStep), and is measured afresh only when the point jumps
   * elsewhere. So each frame it moves its own path's step, plus at most its
   * dodge speed. While it heads for a clear place it is held at the edge of
   * each rectangle it was already clear of, on the side it was on (the hold
   * never moves it farther than its own path went in: no jump).
   *
   * 0.3-T12c: a rectangle that opens over the butterfly (its centre beneath
   * it) keeps it beneath instead, wholly hidden, its own path held inside
   * (beneathShift, holdIn), so that it never comes out across the edge while
   * the dialog is open. Which side it keeps to is fixed when the rectangle
   * first meets it. Returns the point shown.
   */
  function dodge(b, s, o, soft, hard, size, dt) {
    const pad = b.spec.sizePx / 2 + b.spec.marginPx;
    const r = b.spec.sizePx / 2;
    const own = [s.x, s.y];
    const at = b.at ?? own;
    const sides = new Map();
    for (const [key, q] of soft) {
      const inner = innerRect(q, r + 1);
      sides.set(key, b.sides?.get(key) ?? (inner && at[0] > q.left && at[0] < q.right && at[1] > q.top && at[1] < q.bottom ? 'in' : 'out'));
    }
    b.sides = sides;
    const under = soft.find(([key]) => sides.get(key) === 'in');
    const inner = under ? innerRect(under[1], r + 1) : null;
    const seen = soft.map(([, q]) => inflate(q, r));
    const want = inner
      ? beneathShift(own, inner)
      : dodgeOffset(own, at, b.held ?? null, soft.map(([, q]) => inflate(q, pad)), hard.map((q) => inflate(q, pad)), seen, size, r);
    b.held = !inner && want && (want.x !== 0 || want.y !== 0) ? want : null;
    const goal = [own[0] + (want?.x ?? 0), own[1] + (want?.y ?? 0)];
    let e = b.dodge ?? { x: at[0] - goal[0], y: at[1] - goal[1], vx: 0, vy: 0 };
    if (b.goal && b.own && Math.hypot(goal[0] - b.goal[0], goal[1] - b.goal[1]) > Math.hypot(own[0] - b.own[0], own[1] - b.own[1]) + 1) {
      // The point jumped elsewhere: what is left is measured from where it is.
      e = { ...e, x: at[0] - goal[0], y: at[1] - goal[1] };
    }
    // Under reduced motion it is simply there (no movement to show).
    e = still ? { x: 0, y: 0, vx: 0, vy: 0 } : dodgeStep(e, { x: 0, y: 0 }, dt, c.dodge.followMs, dodgeSpeed(c, o, b.spec));
    b.goal = goal;
    b.own = own;
    let q = [goal[0] + e.x, goal[1] + e.y];
    const clear = new Map();
    const wholly = new Map();
    for (const [i, [key, rect]] of soft.entries()) {
      if (sides.get(key) === 'in') {
        // Wholly beneath it a frame ago: held there.
        const k = innerRect(rect, r + 1);
        if (b.wholly?.get(key) && !still) q = holdIn(q, k);
        wholly.set(key, q[0] >= k.left && q[0] <= k.right && q[1] >= k.top && q[1] <= k.bottom);
        clear.set(key, false);
        continue;
      }
      const k = seen[i];
      const inside = q[0] > k.left && q[0] < k.right && q[1] > k.top && q[1] < k.bottom;
      // Clear of it a frame ago (or when it appeared): held out of it, even
      // with no clear place to head for (it then slides along the edge).
      const was = b.clear?.has(key) ? b.clear.get(key) : !inside;
      if (was && inside && !still) q = holdOut(q, k, at);
      clear.set(key, !(q[0] > k.left && q[0] < k.right && q[1] > k.top && q[1] < k.bottom));
    }
    b.clear = clear;
    b.wholly = wholly;
    b.beneath = [...clear.values()].some((v) => !v);
    // Back on its own path with nothing to dodge: done.
    const home = soft.length === 0 && !b.held && Math.hypot(q[0] - own[0], q[1] - own[1]) < 0.01 && Math.hypot(e.vx, e.vy) < 0.5;
    b.dodge = home ? null : { x: q[0] - goal[0], y: q[1] - goal[1], vx: e.vx, vy: e.vy };
    b.at = q;
    return q;
  }

  function place(f, dt = 0) {
    const o = c.orientations[f.orientation];
    const k = still || anchor === null ? 1 : driftFactor(f.cameraZ - anchor, c.walkDrift);
    const soft = [];
    const hard = [];
    for (const [key, r] of rects) {
      if (isDodgedKey(key)) soft.push([key, r]);
      else hard.push([key, r]);
    }
    const placed = [];
    for (const b of flies) {
      if (b.gone) continue;
      const way = onTheWay(b.spec, hard);
      const s = butterflyAt(b.spec, c, o, { ...flightFrame(f, way), drift: k }, clock, b.m);
      const [x, y] = soft.length > 0 || b.dodge ? dodge(b, s, o, soft, way, f.size, dt) : [s.x, s.y];
      if (!b.dodge && soft.length === 0) {
        for (const key of ['at', 'clear', 'held', 'goal', 'own', 'sides', 'wholly']) b[key] = null;
        b.beneath = false;
      }
      // Its heading turns with the dodge too.
      const rotation = b.m.still ? b.m.rotation : b.dodge ? deg(s.heading[0] + b.dodge.vx * 0.25, s.heading[1] + b.dodge.vy * 0.25) : s.rotation;
      b.el.style.transform = `translate3d(${(x - 50).toFixed(2)}px, ${(y - 50).toFixed(2)}px, 0) rotate(${rotation.toFixed(2)}deg) scale(${s.scale.toFixed(4)})`;
      if (b.wings) b.wings.style.transform = `scaleX(${(b.m.still ? c.flap.halfOpen : s.open).toFixed(3)})`;
      placed.push({
        x,
        y,
        r: (100 * s.scale) / 2,
        depthCm: s.depthCm,
        behind: b.spec.behind,
        drift: boundedDrift(o, b.spec.depthCm, k).k,
        own: [s.x, s.y],
        dodge: Math.hypot(x - s.x, y - s.y),
        beneath: Boolean(b.beneath),
        dodgeMax: dodgeSpeed(c, o, b.spec),
      });
    }
    lastPlaced = placed;
  }

  function tick(now) {
    raf = 0;
    const dt = last === null ? 16 : Math.min(MAX_STEP_MS, Math.max(0, now - last));
    last = now;
    const f = frame();
    if (!still) clock += dt / 1000;
    glide(dt, still);
    // The walk drift follows the camera with a lag (0.3-T10).
    anchor = still || anchor === null ? f.cameraZ : follow(anchor, f.cameraZ, dt, c.walkDrift.followMs);
    // Out of the picture: gone.
    for (const b of flies) {
      if (!b.gone && b.m.leave && clock >= b.m.leave.at + b.m.leave.ms / 1000) {
        b.gone = true;
        b.el.remove();
      }
    }
    flies = flies.filter((b) => !b.gone);
    if (leaving && flies.length === 0) {
      leaving = false;
      onGone();
    }
    place(f, dt);
    if (flies.length > 0 && !still && !hidden && !document.hidden) raf = requestAnimationFrame(tick);
    else last = null;
  }

  function wake() {
    if (raf || hidden || document.hidden || flies.length === 0) return;
    raf = requestAnimationFrame(tick);
  }

  function paint() {
    const v = opacity * veil;
    for (const el of [layer, under]) {
      if (!el) continue;
      el.style.opacity = v >= 1 ? '' : String(v);
      el.style.visibility = hidden ? 'hidden' : '';
    }
  }

  /**
   * Fades the veil to `to` from now (the next frame already a step in): over
   * `ms` for a whole fade, less from part of the way.
   */
  function fadeVeil(to, ms, done) {
    cancelAnimationFrame(veilRaf);
    veilRaf = 0;
    const from = veil;
    const dur = ms * Math.abs(to - from);
    if (dur <= 0) {
      veil = to;
      paint();
      done?.();
      return;
    }
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, now - t0) / dur);
      veil = from + (to - from) * t;
      paint();
      if (t < 1) veilRaf = requestAnimationFrame(step);
      else {
        veilRaf = 0;
        done?.();
      }
    };
    veilRaf = requestAnimationFrame(step);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wake();
  });
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      measure();
      repick();
      wake();
    });
    for (const el of [scene, ...areas.map((k) => k.el)]) if (el instanceof Element) ro.observe(el);
  }
  measure();

  return {
    /** A new appearance: they fly in from beyond the picture's edge. */
    start(random) {
      rng = random;
      leaving = false;
      measure();
      glide(0, true);
      const f = frame();
      const o = c.orientations[f.orientation];
      const offset = Math.floor(rng() * c.colours.length);
      for (let i = 0; i < c.count; i++) {
        const spec = butterflySpec(c, o, i, c.count, rng, offset);
        const spot = pickSpotAmong(c, o, flightFrame(f, []), spec, rng, [...targets]);
        if (!spot) continue;
        const from = edgePoint(c, flightFrame(f, onTheWay(spec, [...targets])), spec, [(spot.left + spot.right) / 2, (spot.top + spot.bottom) / 2], rng);
        if (!from) continue;
        const m = { spot, enter: { from, at: clock + (i * c.staggerMs + rng() * c.staggerMs) / 1000, ms: between(c.enterMs, rng) } };
        flies.push({ spec, m, ...makeEl(spec) });
      }
      last = null;
      wake();
      return flies.length;
    },
    /** Time's up: each flies out of the picture, a little apart. */
    leave() {
      leaving = true;
      const f = frame();
      for (const [i, b] of flies.entries()) {
        if (b.m.leave) continue;
        const here = lastPlaced[i] ? [lastPlaced[i].x, lastPlaced[i].y] : [(b.m.spot.left + b.m.spot.right) / 2, (b.m.spot.top + b.m.spot.bottom) / 2];
        const to = edgePoint(c, flightFrame(f, onTheWay(b.spec, [...rects])), b.spec, here, rng) ?? b.m.enter?.from ?? [here[0], -200];
        b.m.leave = { to, at: clock + (rng() * c.staggerMs) / 1000, ms: between(c.leaveMs, rng) };
      }
      if (flies.length === 0) {
        leaving = false;
        onGone();
        return;
      }
      wake();
    },
    /** Gone at once (a scene fade took them). */
    clear() {
      leaving = false;
      still = false;
      for (const b of flies) b.el.remove();
      flies = [];
      lastPlaced = [];
      cancelAnimationFrame(raf);
      raf = 0;
      last = null;
      anchor = null;
    },
    /**
     * Under reduced motion: one butterfly, still, wings half open, at a spot
     * clear of `extraKeepOut` too (every painting's centre canvas).
     */
    still(random, extraKeepOut = []) {
      rng = random;
      measure();
      glide(0, true);
      const f = frame();
      const o = c.orientations[f.orientation];
      const spec = butterflySpec(c, o, 0, 1, () => 0.05, Math.floor(rng() * c.colours.length));
      const at = stillSpot(c, o, flightFrame(f, [...targets.values(), ...extraKeepOut]), spec, rng);
      if (!at) return false;
      still = true;
      const spot = { left: at[0], right: at[0], top: at[1], bottom: at[1] };
      const b = { spec: { ...spec, offset: 0 }, m: { spot, still: true, rotation: (rng() - 0.5) * 36 }, ...makeEl(spec) };
      flies = [b];
      // A still bounce-free spot: the bob is off for it.
      b.spec.speed = 0;
      place(f);
      return true;
    },
    /** A keep-out that is coming (scene px), or null when it has gone. */
    setExtra(key, rect) {
      this.setExtras({ [key]: rect });
    },
    /** Several at once (one new choice of spots for all of them). */
    setExtras(map) {
      let changed = false;
      for (const [key, rect] of Object.entries(map)) {
        if (rect) extra.set(key, rect);
        else if (!extra.delete(key)) continue;
        changed = true;
      }
      if (!changed) return;
      measure();
      repick();
      wake();
    },
    /**
     * D65, "Vedi" opens: they fade out where they are over `ms`, flying on
     * meanwhile; then the layer is hidden, their loop stops and their clock
     * waits. With 0: at once (the zoom was skipped).
     */
    hide(ms) {
      if (hidden) return;
      hiding = true;
      fadeVeil(0, ms, () => {
        hiding = false;
        hidden = true;
        paint();
        cancelAnimationFrame(raf);
        raf = 0;
        last = null;
      });
    },
    /** D65, "Vedi" closes: back at the same places, fading in over `ms`, and on with their flight. */
    show(ms) {
      if (!hidden && !hiding) return;
      hiding = false;
      hidden = false;
      paint();
      fadeVeil(1, ms);
      wake();
    },
    /** After a layout change (resize, rotation, controls changed, a dialog). */
    refresh() {
      measure();
      repick();
      if (still) {
        glide(0, true);
        place(frame());
      }
      wake();
    },
    set opacity(value) {
      opacity = value;
      paint();
    },
    get opacity() {
      return opacity;
    },
    get count() {
      return flies.length;
    },
    /** Read by the capture scripts. */
    get state() {
      return {
        running: raf !== 0,
        clock,
        still,
        hidden,
        veil,
        leaving,
        keepOut: [...rects].map(([area, r]) => ({ area, ...r })),
        butterflies: lastPlaced.map((b) => ({ ...b })),
        spots: flies.map((b) => ({ ...b.m.spot })),
        marginPx: c.keepOut.marginPx,
      };
    },
  };
}
