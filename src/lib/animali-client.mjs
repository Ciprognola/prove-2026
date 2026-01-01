// The corridor's animals in the browser (0.3-T12, D55, D59, D61): the phase
// machine of animali.mjs choosing butterflies, geckos or nothing, and the two
// clients that show them. Loaded by the corridor only when `animali.attivi`
// is true (a dynamic import after the first view), so a switched-off build
// loads none of this.
//
// The corridor reports what happens (`revealed`, `walk`, `rest`, `zoom`,
// `dialog`, `sceneOut` / `sceneIn`, `layout`, `draw`); this module turns it
// into what each kind needs. Animals stay through "Salta a…" and move with
// the walk; the geckos stay through "Vedi" too, while the butterflies stay
// behind in the corridor, hidden, their lifetime paused (D65); a scene fade
// (long jump, "Indietro") takes them with the scene, and a fresh phase is
// drawn after the quiet start.
import { cameraZFor, projectWorld, restPose } from './corridoio-geometry.mjs';
import { countRange, forbiddenBands, hangRange, paintingObstacles } from './gechi.mjs';
import { createScheduler, drawStill, mulberry32, randomSeed } from './animali.mjs';
import { createFarfalle } from './farfalle-client.mjs';
import { createGechi } from './gechi-client.mjs';

const rectOf = (el, s) => {
  if (!el || el.getClientRects().length === 0) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { left: r.left - s.left, top: r.top - s.top, right: r.right - s.left, bottom: r.bottom - s.top };
};

/**
 * `corridor`: { scene, wall, farfalleLayer, farfalleSotto, frame() (orientation, o, model,
 * box, size, cameraZ, pose, items, moving, zoomOpen), els ({ controlli,
 * indietro, centro, pannello, menu }), centro ({ rectAt(i), count, state }),
 * controlsEnvelope() (the controls' widest box, scene px) }.
 */
export function createAnimali(scena, corridor, { seed = randomSeed(), reducedMotion = false } = {}) {
  const ca = scena.animali;
  const cg = scena.gechi;
  const rng = mulberry32(seed);
  const appearanceRng = () => mulberry32(Math.floor(rng() * 2 ** 32));
  const counts = { farfalle: scena.farfalle.count, gechi: countRange(cg).max };
  const scheduler = createScheduler(ca, { counts, rng, now: performance.now() });
  let timer = 0;
  let paused = true;
  let current = null;
  let stillKind = null;
  let orientation = corridor.frame().orientation;
  // D65: "Vedi" opening, open or closing (until the camera is back).
  let vedi = false;
  let backTimer = 0;
  // Everything measured from the page, refreshed on the corridor's events
  // only (never in an animation frame, which would force a layout).
  let measured = null;
  const log = [];

  const { scene, els } = corridor;
  const farfalle = createFarfalle(corridor.farfalleLayer, {
    config: scena.farfalle,
    scene,
    under: corridor.farfalleSotto,
    frame: () => corridor.frame(),
    keepOut: [
      { area: 'controlli', el: els.controlli },
      { area: 'indietro', el: els.indietro },
      { area: 'centro', el: els.centro },
      { area: 'menu', el: els.menu },
    ],
    onGone: () => gone('farfalle'),
  });
  const gechi = createGechi(corridor.wall, { config: cg, view: () => geckoView(), onGone: () => gone('gechi') });
  const kinds = { farfalle, gechi };

  /**
   * Measures the page: the keep-out rectangles (scene px) and, at rest, the
   * heights the geckos never use (the controls' and "Indietro"'s lines along
   * the wall, from the controls' widest box).
   */
  function measure() {
    const f = corridor.frame();
    const s = scene.getBoundingClientRect();
    const rects = {};
    for (const [area, el] of Object.entries(els)) rects[area] = rectOf(el, s);
    const old = measured;
    const ctl = f.zoomOpen ? old?.envelope : corridor.controlsEnvelope();
    const fixed = [ctl, f.zoomOpen ? old?.rects.indietro : rects.indietro].filter(Boolean);
    const key = JSON.stringify([f.orientation, f.size, f.box, f.riempie, fixed]);
    let forbidden = old?.forbidden ?? [];
    if (!old || key !== old.key) forbidden = forbiddenBands(baseView({ ...f, zoomOpen: false, unclipped: false }, restPose(0), []), fixed, cg.lengthCm / 2, cg.bandCm, { marginPx: cg.keepOut.marginPx });
    measured = { key, rects, envelope: ctl, forbidden, env: env(f, forbidden) };
  }

  function baseView(f, pose, occluders) {
    const { model, box } = f;
    const project = (z, h) => {
      const p = projectWorld(model, -model.d, h - model.eye, z, pose);
      return p ? [box.left + p[0] * box.width, box.top + p[1] * box.height, p[2]] : null;
    };
    const picture = f.riempie || f.unclipped
      ? { left: 0, top: 0, right: f.size.width, bottom: f.size.height }
      : { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(f.size.width, box.left + box.width), bottom: Math.min(f.size.height, box.top + box.height) };
    return { project, picture, occluders, marginPx: cg.keepOut.marginPx, nearCm: f.o.walk.nearClipCm };
  }

  function env(f, forbiddenNow) {
    return {
      R: cg.lengthCm / 2,
      band: cg.bandCm,
      forbidden: forbiddenNow,
      obstacles: paintingObstacles(f.items, f.o, cg.wallMarginCm),
      zRange: hangRange(f.items, f.o),
      gapCm: cg.lengthCm / 2,
    };
  }

  /**
   * What hides a gecko or must not be crossed (from the last measure): now,
   * or at a resting view the camera is heading to (`resting`: no dialog).
   */
  function occludersNow(f, centroRect, resting = false) {
    const out = [];
    const areas = cg.keepOut.areas;
    const r = measured.rects;
    if (areas.includes('centro') && centroRect) out.push({ ...centroRect, opaque: true, area: 'centro' });
    if (!resting && areas.includes('pannello') && r.pannello) out.push({ ...r.pannello, opaque: true, area: 'pannello' });
    if (!resting && areas.includes('menu') && r.menu) out.push({ ...r.menu, opaque: true, area: 'menu' });
    if (!f.zoomOpen) {
      for (const area of ['controlli', 'indietro']) if (areas.includes(area) && r[area]) out.push({ ...r[area], opaque: false, area });
    }
    return out;
  }

  function quadFn(f, pose) {
    const { model, box } = f;
    return (z, h, R) =>
      [[z - R, h + R], [z + R, h + R], [z + R, h - R], [z - R, h - R]].map(([zz, hh]) => {
        const p = projectWorld(model, -model.d, hh - model.eye, zz, pose);
        return p ? [p[0] * box.width, p[1] * box.height] : [0, 0];
      });
  }

  /** The geckos' view of the corridor now (or at a resting camera `at`). */
  function geckoView(at = null) {
    if (!measured) measure();
    const f = corridor.frame();
    const pose = at ? restPose(at.cameraZ) : f.pose;
    const st = corridor.centro?.state;
    const centroRect = at ? corridor.centro?.rectAt(at.index) : st?.visible && st.index >= 0 ? corridor.centro.rectAt(st.index) : null;
    const fv = at ? { ...f, zoomOpen: false, unclipped: false } : f;
    return {
      ...baseView(fv, pose, occludersNow(fv, centroRect, Boolean(at))),
      env: measured.env,
      quad: quadFn(f, pose),
      cameraZ: at ? at.cameraZ : f.cameraZ,
      zeta: [60, 4000],
      moving: at ? false : f.moving,
    };
  }

  /** Under reduced motion: a view good for every painting (relative to the camera). */
  function stillGeckoView() {
    measure();
    const f = corridor.frame();
    const v = baseView({ ...f, zoomOpen: false, unclipped: false }, restPose(0), []);
    const canvases = [];
    for (let i = 0; i < corridor.centro.count; i++) {
      const r = corridor.centro.rectAt(i);
      if (r) canvases.push({ ...r, opaque: true, area: 'centro' });
    }
    v.occluders = [...canvases, ...occludersNow({ ...f, zoomOpen: false }, null, true), { ...measured.envelope, opaque: false }];
    // The largest painting there could be, at every slot around the view.
    const fr = f.o.hang.frameCm + cg.wallMarginCm;
    const w = Math.max(...f.items.map((it) => it.widthCm)) / 2 + fr;
    const h0 = Math.min(...f.items.map((it) => it.centreYCm - it.heightCm / 2)) - fr;
    const h1 = Math.max(...f.items.map((it) => it.centreYCm + it.heightCm / 2)) + fr;
    const obstacles = [];
    for (let k = -3; k <= 14; k++) {
      const z = f.o.hang.focusDistanceCm + k * f.o.hang.spacingCm;
      obstacles.push({ z0: z - w, z1: z + w, h0, h1 });
    }
    v.env = { ...measured.env, obstacles, zRange: [-1e9, 1e9] };
    v.zeta = [60, 3000];
    return v;
  }

  function allCanvases() {
    const out = [];
    for (let i = 0; i < corridor.centro.count; i++) {
      const r = corridor.centro.rectAt(i);
      if (r) out.push(r);
    }
    return out;
  }

  /**
   * D65: the butterflies' appearance waits while "Vedi" is open (its
   * lifetime, and so its leaving, run on once it has closed).
   */
  function syncHold() {
    const now = performance.now();
    if (vedi && current === 'farfalle') scheduler.hold(now);
    else scheduler.release(now);
  }

  function note(type, extra = {}) {
    log.push({ type, at: performance.now(), ...extra });
    if (log.length > 400) log.shift();
  }

  function run() {
    clearTimeout(timer);
    timer = 0;
    if (paused || reducedMotion) return;
    const now = performance.now();
    for (const a of scheduler.update(now)) {
      if (a.type === 'start') {
        current = a.kind;
        const shown = kinds[a.kind].start(appearanceRng());
        note('start', { kind: a.kind, lifetimeMs: a.lifetimeMs, shown });
      } else if (a.type === 'leave') {
        note('leave', { kind: a.kind });
        kinds[a.kind].leave();
      }
    }
    // Butterflies drawn while "Vedi" is open start hidden, their lifetime held.
    syncHold();
    const next = scheduler.nextAt;
    if (Number.isFinite(next)) timer = setTimeout(run, Math.max(0, next - performance.now()));
  }

  function gone(kind) {
    if (kind !== current) return;
    current = null;
    note('gone', { kind });
    syncHold();
    scheduler.gone(performance.now());
    run();
  }

  function restart() {
    for (const k of Object.values(kinds)) k.clear();
    current = null;
    scheduler.reset(performance.now());
    note('reset');
    run();
  }

  function showStill() {
    let kind = drawStill(ca, counts, rng);
    if (!kind) return;
    const r = appearanceRng();
    const place = (k) => (k === 'farfalle' ? farfalle.still(r, allCanvases()) : gechi.still(r, stillGeckoView()));
    // No still spot for the kind drawn (a phone with a wide canvas): the other one, if on.
    let ok = place(kind);
    const other = kind === 'farfalle' ? 'gechi' : 'farfalle';
    if (!ok && counts[other] > 0) {
      kind = other;
      ok = place(kind);
    }
    if (!ok) return;
    stillKind = kind;
    note('still', { kind });
    const k = kinds[kind];
    const ms = ca.reducedMotion.fadeMs;
    if (ms <= 0) return;
    k.opacity = 0;
    let t0 = null;
    const fade = (now) => {
      if (t0 === null) t0 = now;
      const t = Math.min(1, (now - t0) / ms);
      k.opacity = t;
      if (t < 1) requestAnimationFrame(fade);
    };
    requestAnimationFrame(fade);
  }

  return {
    /** The corridor is shown (first view or the turn's arrival). */
    revealed() {
      measure();
      if (reducedMotion) {
        if (!stillKind) setTimeout(showStill, ca.reducedMotion.appearDelayMs);
        return;
      }
      paused = false;
      restart();
    },
    /** A walk to painting `to` starts (← / →, or a short "Salta a…" jump). */
    walk(to, durationMs) {
      const f = corridor.frame();
      // The butterflies make room for the next painting's canvas at once.
      farfalle.setExtra('centro:next', corridor.centro?.rectAt(to) ?? null);
      gechi.willMove(performance.now(), geckoView({ cameraZ: cameraZFor(to, f.o), index: to }), performance.now() + durationMs);
    },
    /** At rest again (after a walk, a jump, or "Vedi" closed). */
    rest() {
      measure();
      gechi.settle();
      farfalle.setExtra('centro:next', null);
      farfalle.refresh();
    },
    /**
     * "Vedi": 'in' (pressed; the camera moves in), 'open', 'out' (closing:
     * the panel fades), 'back' (the camera moves back), null (closed).
     */
    zoom(phase, { durationMs = 0, index = 0 } = {}) {
      const fades = scena.farfalle.vedi;
      const rm = ca.reducedMotion.fadeMs;
      clearTimeout(backTimer);
      if (phase === 'in') {
        // D65: the butterflies stay in the corridor. They fade out where
        // they are, then wait, hidden, their lifetime paused.
        vedi = true;
        farfalle.hide(reducedMotion ? rm : fades.fadeOutMs);
        syncHold();
        gechi.willMove(performance.now(), geckoView(), performance.now() + durationMs);
      } else if (phase === 'out') {
        const f = corridor.frame();
        gechi.willMove(performance.now(), geckoView({ cameraZ: f.cameraZ, index }), performance.now() + durationMs);
      } else if (phase === 'back') {
        // Back at the same places as the camera moves out (`durationMs`),
        // fading in over its last stretch so that they are fully back
        // with the corridor, then flying on.
        const ms = reducedMotion ? rm : fades.fadeInMs;
        backTimer = setTimeout(() => farfalle.show(ms), Math.max(0, durationMs - ms));
      } else {
        measure();
        gechi.settle();
        if (phase === 'open') {
          // Gone before the painting and panel settle, even after a skip.
          farfalle.hide(0);
        } else {
          farfalle.show(reducedMotion ? rm : fades.fadeInMs);
          vedi = false;
          // Their lifetime runs on; if it is over, they leave now, the usual way.
          syncHold();
          run();
        }
        farfalle.refresh();
      }
    },
    /** The "Salta a…" dialog opened or closed. */
    dialog() {
      measure();
      farfalle.refresh();
      gechi.settle();
    },
    /** A scene fade has the scene out of sight: the animals go with it. */
    sceneOut({ keep = false } = {}) {
      paused = true;
      clearTimeout(timer);
      if (reducedMotion || keep) return;
      for (const k of Object.values(kinds)) k.clear();
      current = null;
      note('sceneOut');
    },
    /** The scene is back: a fresh draw after the quiet start. */
    sceneIn() {
      measure();
      if (reducedMotion) return;
      paused = false;
      restart();
    },
    /** Resize, rotation or the controls changed. */
    layout() {
      measure();
      const f = corridor.frame();
      if (f.orientation !== orientation) {
        orientation = f.orientation;
        if (reducedMotion) {
          for (const k of Object.values(kinds)) k.clear();
          stillKind = null;
          showStill();
        } else if (!paused) restart();
        return;
      }
      farfalle.refresh();
      gechi.settle();
    },
    /** The corridor drew a new camera: the geckos follow the wall. */
    draw() {
      gechi.redraw();
    },
    get state() {
      return {
        current,
        still: stillKind,
        paused,
        scheduler: scheduler.state,
        log: log.map((x) => ({ ...x })),
        farfalle: farfalle.state,
        gechi: gechi.state,
      };
    },
  };
}
