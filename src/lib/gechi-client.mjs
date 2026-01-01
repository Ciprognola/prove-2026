// Geckos on the corridor wall, in the browser (0.3-T12, D55, D59, D61). Each
// gecko is a small set of inline SVGs inside the wall layer, next to the
// paintings: the outer element is laid onto the wall with a CSS matrix3d
// through the same camera as the paintings (so it streams past in a walk and
// follows the wall into "Vedi"); its parts turn about their joints with CSS
// transforms for the gait, so nothing repaints. Plans, gait and drawing come
// from gechi.mjs and every number from the `gechi` block of
// corridoio-scena.json.
//
// The corridor tells it what the view is (`view()`), when the camera is
// about to move (`willMove`), when the view settles or its occluders change
// (`settle`) and when its camera moved (`redraw`). Its own animation loop
// runs only while a gecko moves; a still gecko costs nothing.
import { quadMatrix3d } from './homography.mjs';
import {
  JOINTS,
  addPause,
  addWalk,
  advance,
  classify,
  createGecko,
  drawCount,
  entryPlan,
  escapeTarget,
  footprint,
  geckoSvg,
  headingDeg,
  hiddenSpot,
  nextPlan,
  othersOf,
  partAngles,
  poseAt,
  rebase,
  stillSpot,
} from './gechi.mjs';

const BOX = 100;
const PARTS = ['frontLeft', 'frontRight', 'hindLeft', 'hindRight', 'tail', 'tip', 'head'];

/**
 * `wall`: the wall layer (box px origin). `view()`: the corridor now, as
 * gechi.mjs needs it ({ project, picture, occluders, marginPx, nearCm,
 * env, cameraZ, zeta, moving, quad }), where `env` is the wall's free space
 * and `quad(z, h, R)` the wall square's corners in box px for matrix3d.
 * `onGone()`: every gecko has left after leave(). `decora(el)`: called with
 * each new gecko's element (the first screen adds its pencil sketch, D350).
 */
export function createGechi(wall, { config: cfg, view, onGone = () => {}, decora = () => {} }) {
  const R = cfg.lengthCm / 2;
  let geckos = [];
  let raf = 0;
  let timer = 0;
  let leaving = false;
  let rng = Math.random;
  let still = null;
  let pendingStart = false;
  let opacity = 1;
  let lastView = null;
  let lastClasses = [];

  function makeEl(i, colours) {
    const el = document.createElement('div');
    el.className = 'geco';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = geckoSvg(i, colours);
    const parts = { corpo: el.querySelector('[data-corpo]') };
    for (const name of PARTS) {
      const p = el.querySelector(`[data-p="${name}"]`);
      const [x, y] = JOINTS[name];
      p.style.transformOrigin = `${x}px ${y}px`;
      parts[name] = p;
    }
    decora(el);
    el.style.visibility = 'hidden';
    wall.append(el);
    return { el, parts, last: {} };
  }

  function envFor(v, g) {
    return { ...v.env, others: othersOf(geckos, g, performance.now(), cfg) };
  }

  function remove(g) {
    g.dom.el.remove();
    geckos = geckos.filter((x) => x !== g);
    if (leaving && geckos.length === 0) {
      leaving = false;
      onGone();
    }
  }

  function place(g, p, v) {
    const { el, parts, last } = g.dom;
    const f = footprint(v, p.z, p.h, R);
    const seen = f && f.right > v.picture.left && f.left < v.picture.right && f.bottom > v.picture.top && f.top < v.picture.bottom;
    g.footprint = f;
    if (!seen) {
      if (last.visible !== false) el.style.visibility = 'hidden';
      last.visible = false;
      return;
    }
    if (last.visible !== true) el.style.visibility = 'visible';
    last.visible = true;
    const m = quadMatrix3d(BOX, BOX, v.quad(p.z, p.h, R));
    if (m !== last.m) el.style.transform = last.m = m;
    const a = partAngles(p, cfg);
    const write = (key, node, value) => {
      if (last[key] !== value) node.style.transform = last[key] = value;
    };
    write('corpo', parts.corpo, `rotate(${(headingDeg(p.heading) + a.body).toFixed(2)}deg)`);
    for (const name of PARTS) write(name, parts[name], `rotate(${a[name].toFixed(2)}deg)`);
  }

  /** The time the pose next changes (Infinity: never by itself). */
  function nextChange(g, now) {
    const s = g.segs.find((x) => now < x.t1);
    if (!s) return Infinity;
    if (s.t0 > now) return s.t0;
    if (s.type !== 'pause') return now;
    if (now - s.t0 < cfg.gait.rampMs && s.amp0 > 0) return now;
    for (const h of s.heads ?? []) {
      if (now < h.t0) return Math.min(h.t0, s.t1);
      if (now < h.t1) return now;
    }
    return s.t1;
  }

  function frame(now) {
    raf = 0;
    clearTimeout(timer);
    timer = 0;
    const v = view();
    lastView = v;
    for (const g of [...geckos]) {
      if (still) break;
      advance(g, now, cfg);
      if (g.mode === 'percorso') {
        // Its route ends out of view.
        if (g.segs.length === 0) remove(g);
        continue;
      }
      if (g.segs.length === 0 && nextPlan(g, now, v, envFor(v, g), cfg, rng) === 'gone') {
        remove(g);
        continue;
      }
      // A gecko leaving is gone once it is out of the picture (walking off,
      // or carried off by the visitor's walk).
      if (g.mode === 'exit') {
        const p = poseAt(g, now, cfg);
        if (classify(v, p.z, p.h, R) === 'out') remove(g);
      }
    }
    lastClasses = [];
    for (const g of geckos) {
      const p = poseAt(g, now, cfg);
      place(g, p, v);
      lastClasses.push(classify(v, p.z, p.h, R));
    }
    schedule(now);
  }

  function schedule(now) {
    if (still || geckos.length === 0 || document.hidden) return;
    const next = Math.min(...geckos.map((g) => nextChange(g, now)));
    if (next <= now + 20) raf = requestAnimationFrame(frame);
    else if (Number.isFinite(next)) timer = setTimeout(() => wake(), next - now - 10);
  }

  function wake() {
    if (raf) return;
    clearTimeout(timer);
    timer = 0;
    if (!document.hidden) raf = requestAnimationFrame(frame);
  }

  function spawn(now, v) {
    const n = drawCount(cfg, rng);
    for (let i = 0; i < n; i++) {
      const env = envFor(v, null);
      let g = null;
      if (rng() < cfg.spawn.nearShare) {
        const plan = entryPlan(env, v, v.cameraZ, v.zeta, rng, { maxCm: cfg.spawn.maxWalkCm });
        if (plan) {
          g = createGecko(geckos.length, plan.start, cfg.colours[(i + Math.floor(rng() * 7)) % cfg.colours.length], rng);
          g.mode = 'enter';
          g.dom = makeEl(g.index, g.colours);
          geckos.push(g);
          // A moment before it walks in, so two do not arrive together.
          addPause(g, now, i * 900 + rng() * 1200, cfg, rng, { headTurns: false });
          addWalk(g, now, plan.path, cfg.speedCmS.min + (cfg.speedCmS.max - cfg.speedCmS.min) * rng(), cfg);
          g.justWalked = true;
          continue;
        }
      }
      const at = hiddenSpot(env, v, rng);
      if (!at) continue;
      g = createGecko(geckos.length, at, cfg.colours[(i + 1) % cfg.colours.length], rng);
      g.mode = 'wander';
      g.dom = makeEl(g.index, g.colours);
      geckos.push(g);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && geckos.length > 0) wake();
  });

  return {
    /** A new appearance: 1–2 geckos, out of view at first. */
    start(random) {
      rng = random;
      leaving = false;
      const v = view();
      if (v.moving) {
        pendingStart = true;
        return;
      }
      spawn(performance.now(), v);
      wake();
    },
    /**
     * The first screen (0.8-T7, D350): one gecko on each route, in view from
     * the start. `routes`: [{ points: [{ z, h }, …], waitMs, heading, colour }];
     * it waits, walks from point to point and is gone at the last one.
     */
    startRoutes(random, routes) {
      rng = random;
      leaving = false;
      const now = performance.now();
      for (const { points, waitMs, heading, colour } of routes) {
        const [start, ...path] = points;
        const g = createGecko(geckos.length, { ...start, heading }, cfg.colours[colour % cfg.colours.length], rng);
        g.mode = 'percorso';
        g.dom = makeEl(g.index, g.colours);
        geckos.push(g);
        addPause(g, now, waitMs, cfg, rng);
        for (const to of path) addWalk(g, now, [to], cfg.speedCmS.min + (cfg.speedCmS.max - cfg.speedCmS.min) * (0.4 + 0.6 * rng()), cfg);
      }
      wake();
    },
    /** The appearance's time is up: each gecko walks off the picture. */
    leave() {
      pendingStart = false;
      leaving = true;
      const now = performance.now();
      for (const g of geckos) {
        g.mode = 'exit';
        rebase(g, now, cfg);
      }
      if (geckos.length === 0) {
        leaving = false;
        onGone();
        return;
      }
      wake();
    },
    /** Gone at once (a scene fade took them). */
    clear() {
      pendingStart = false;
      leaving = false;
      for (const g of geckos) g.dom.el.remove();
      geckos = [];
      still = null;
      cancelAnimationFrame(raf);
      raf = 0;
      clearTimeout(timer);
    },
    /**
     * The camera is about to move to `dest` (a view like view()), arriving
     * at `endAt`: each gecko stands still, unless where it stands would
     * touch an occluder there; then it moves off in time.
     */
    willMove(now, dest, endAt) {
      if (still) return;
      for (const g of geckos) {
        rebase(g, now, cfg);
        if (g.mode === 'enter') g.mode = 'wander';
        if (classify(dest, g.z, g.h, R) === 'edge') {
          const reach = (cfg.exitSpeedCmS * Math.max(0, endAt - now)) / 1000 * 0.8;
          const to = escapeTarget(envFor(dest, g), dest, { z: g.z, h: g.h }, Math.max(R, reach), rng);
          if (to) addWalk(g, now, [to], cfg.exitSpeedCmS, cfg);
        }
        addPause(g, now, Infinity, cfg, rng, { headTurns: false });
      }
      wake();
    },
    /** The view settled or its occluders changed: every gecko plans afresh. */
    settle() {
      const now = performance.now();
      if (still) {
        this.redraw();
        return;
      }
      for (const g of geckos) {
        rebase(g, now, cfg);
        if (g.mode === 'enter') g.mode = 'wander';
      }
      if (pendingStart && !view().moving) {
        pendingStart = false;
        spawn(now, view());
      }
      wake();
    },
    /** The camera moved: lay the geckos onto the wall again, now. */
    redraw() {
      if (geckos.length === 0) return;
      const now = performance.now();
      const v = view();
      lastView = v;
      for (const g of geckos) {
        if (still) {
          g.z = v.cameraZ + still.zeta;
          g.segs = [];
        }
        place(g, poseAt(g, now, cfg), v);
      }
      if (!still) wake();
    },
    /** Under reduced motion: one gecko, still, at a spot good for every painting. */
    still(random, stillView) {
      rng = random;
      const v = view();
      const spot = stillSpot(stillView.env, stillView, stillView.zeta, rng);
      if (!spot) return false;
      still = spot;
      const g = createGecko(0, { z: v.cameraZ + spot.zeta, h: spot.h, heading: spot.heading }, cfg.colours[Math.floor(rng() * cfg.colours.length)], rng);
      g.mode = 'still';
      g.amp = 0;
      g.dom = makeEl(0, g.colours);
      geckos = [g];
      place(g, poseAt(g, performance.now(), cfg), v);
      return true;
    },
    /** The geckos' opacity (the reduced-motion appearance). */
    set opacity(value) {
      opacity = value;
      for (const g of geckos) g.dom.el.style.opacity = value >= 1 ? '' : String(value);
    },
    get opacity() {
      return opacity;
    },
    get count() {
      return geckos.length;
    },
    /** Read by the capture scripts. */
    get state() {
      const now = performance.now();
      return {
        leaving,
        still: Boolean(still),
        running: raf !== 0,
        geckos: geckos.map((g, i) => {
          const p = poseAt(g, now, cfg);
          const seg = g.segs.find((x) => now < x.t1);
          return {
            mode: g.mode,
            z: p.z,
            h: p.h,
            R,
            heading: p.heading,
            seg: seg ? seg.type : null,
            cls: lastClasses[i] ?? null,
            footprint: g.footprint ? { ...g.footprint } : null,
            visible: g.dom.last.visible === true,
          };
        }),
        view: lastView
          ? {
              picture: { ...lastView.picture },
              occluders: lastView.occluders.map((o) => ({ ...o })),
              forbidden: lastView.env.forbidden,
              obstacles: lastView.env.obstacles,
              zRange: lastView.env.zRange,
              cameraZ: lastView.cameraZ,
            }
          : null,
      };
    },
  };
}
