// The animals on the white wall (0.4-T6, D94, D95): the phase machine of
// animali.mjs choosing butterflies, geckos or nothing, and the two clients
// that show them. A trimmed copy of animali-client.mjs for a flat wall seen
// from the front. Loaded by the wall only when `animali.attivi` is true (a
// dynamic import when the page is idle), so a switched-off build loads none
// of this. Gecko looks and gait come from the hallway's `gechi` block, wing
// beat and colours from its `farfalle` block (corridoio-scena.json); the
// wall's own numbers are in muro-bianco-scena.json.
//
// The wall reports what happens (`revealed`, `walk`, `rest`, `zoom`,
// `dialog`, `layout`, `draw`, `nudge`); this module turns it into what each
// kind needs. Geckos live in wall cm like the paintings, inside the wall's
// own layer, so they walk with it in a step and zoom with it; while the wall
// is zoomed they stand still (D94) and their appearance's lifetime is held.
// Butterflies cross the screen only in a "farfalle" phase, so never while a
// gecko is on the wall, and are never visible while zoomed (D95).
import corridoio from '../data/corridoio-scena.json';
import { countRange } from './gechi.mjs';
import { createScheduler, drawStill, mulberry32, randomSeed } from './animali.mjs';
import { frontalForbiddenBands } from './muro-bianco.mjs';
import { createGechi } from './gechi-client.mjs';
import { createPassaggio } from './farfalle-passaggio-client.mjs';

/**
 * `scena`: muro-bianco-scena.json. `wall`: { scene, parete, farfalleLayer,
 * frame() (W, H, orientation, k, xCm, index, cameraX, moving, zooming, yOf,
 * hOf, beamBottomY, skirtingTopY, obstacles (cm), largest ({ halfCm, h0, h1 })),
 * rects() (the fixed controls, scene px), drawer() (the open cart drawer's
 * rectangle or null) }.
 */
export function createMuroAnimali(scena, wall, { seed = randomSeed(), reducedMotion = false } = {}) {
  const ca = scena.animali;
  const cg = { ...corridoio.gechi, keepOut: { ...corridoio.gechi.keepOut, ...scena.gechi.keepOut } };
  const R = cg.lengthCm / 2;
  const rng = mulberry32(seed);
  const appearanceRng = () => mulberry32(Math.floor(rng() * 2 ** 32));
  const counts = { farfalle: reducedMotion ? 0 : 1, gechi: countRange(cg).max };
  const scheduler = createScheduler(ca, { counts, rng, now: performance.now() });
  let timer = 0;
  let paused = true;
  let current = null;
  let stillKind = null;
  let orientation = wall.frame().orientation;
  let measured = null;
  const log = [];

  const farfalle = createPassaggio(wall.farfalleLayer, {
    config: { ...scena.passaggio, flap: corridoio.farfalle.flap, colours: corridoio.farfalle.colours },
    frame: () => {
      const f = wall.frame();
      return { W: f.W, H: f.H, orientation: f.orientation };
    },
    rects: () => wall.rects(),
    onGone: () => gone('farfalle'),
  });
  const gechi = createGechi(wall.parete, { config: cg, view: () => geckoView(), onGone: () => gone('gechi') });
  const kinds = { farfalle, gechi };

  /**
   * Measures the page: the controls' rectangles, the open drawer and the free
   * wall (the band between beam and skirting, the heights the controls cross,
   * the paintings with their labels). Refreshed on the wall's events only,
   * never in an animation frame, which would force a layout.
   */
  function measure() {
    const f = wall.frame();
    const rects = wall.rects();
    const band = [f.hOf(f.skirtingTopY) + cg.wallMarginCm, f.hOf(f.beamBottomY) - cg.wallMarginCm];
    const forbidden = frontalForbiddenBands(rects, f.yOf, f.hOf, R, f.k, band, cg.keepOut.marginPx);
    const half = f.W / (2 * f.k);
    measured = {
      rects,
      drawer: wall.drawer(),
      env: {
        R,
        band,
        forbidden,
        obstacles: f.obstacles,
        // Past the screen's edges by three gecko lengths, so a gecko that has just walked in (or was
        // stopped by the zoom as it came) is still on free wall and can plan its next move.
        zRange: [f.xCm[0] - half - 3 * R, f.xCm[f.xCm.length - 1] + half + 3 * R],
        gapCm: R,
      },
    };
  }

  /** The geckos' view of the wall now (or at a resting camera `at`: { cameraX }). */
  function geckoView(at = null) {
    if (!measured) measure();
    const f = wall.frame();
    const k = f.k;
    const cameraX = at ? at.cameraX : f.cameraX;
    const occluders = measured.rects.map((r) => ({ ...r, opaque: false }));
    // The open cart drawer hides what is behind it; at a resting view still to come it is not counted.
    if (!at && measured.drawer) occluders.push({ ...measured.drawer, opaque: true, area: 'carrello' });
    return {
      project: (z, h) => [f.W / 2 + (z - cameraX) * k, f.yOf(h), 1000],
      picture: { left: 0, top: 0, right: f.W, bottom: f.H },
      occluders,
      marginPx: cg.keepOut.marginPx,
      nearCm: 1,
      env: measured.env,
      // The wall square's corners in the wall layer's px (matrix3d of the gecko).
      quad: (z, h, r) => [[z - r, h + r], [z + r, h + r], [z + r, h - r], [z - r, h - r]].map(([zz, hh]) => [zz * k, f.yOf(hh)]),
      cameraZ: cameraX,
      // It walks in from beyond the picture's left edge (entryPlan marches from here).
      zeta: [-f.W / (2 * k) - 2 * R, f.W / (2 * k) + 2 * R],
      moving: at ? false : f.moving || f.zooming,
    };
  }

  /** Under reduced motion: a view good for every painting (relative to the camera at 0). */
  function stillGeckoView() {
    measure();
    const f = wall.frame();
    const v = geckoView({ cameraX: 0 });
    v.occluders = measured.rects.map((r) => ({ ...r, opaque: false }));
    const { halfCm, h0, h1 } = f.largest;
    v.env = { ...measured.env, obstacles: [{ z0: -halfCm, z1: halfCm, h0, h1 }], zRange: [-1e9, 1e9] };
    v.zeta = [-f.W / (2 * f.k) + R, f.W / (2 * f.k) - R];
    return v;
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
        kinds[a.kind].start(appearanceRng());
        note('start', { kind: a.kind, lifetimeMs: a.lifetimeMs });
      } else if (a.type === 'leave') {
        note('leave', { kind: a.kind });
        kinds[a.kind].leave();
      }
    }
    const next = scheduler.nextAt;
    if (Number.isFinite(next)) timer = setTimeout(run, Math.max(0, next - performance.now()));
  }

  function gone(kind) {
    if (kind !== current) return;
    current = null;
    note('gone', { kind });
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
    const kind = drawStill(ca, counts, rng);
    if (kind !== 'gechi') return;
    if (!gechi.still(appearanceRng(), stillGeckoView())) return;
    stillKind = kind;
    note('still', { kind });
    const ms = ca.reducedMotion.fadeMs;
    if (ms <= 0) return;
    gechi.opacity = 0;
    let t0 = null;
    const fade = (now) => {
      if (t0 === null) t0 = now;
      const t = Math.min(1, (now - t0) / ms);
      gechi.opacity = t;
      if (t < 1) requestAnimationFrame(fade);
    };
    requestAnimationFrame(fade);
  }

  return {
    /** The wall is shown (the page is idle after its first view). */
    revealed() {
      measure();
      if (reducedMotion) {
        if (!stillKind) setTimeout(showStill, ca.reducedMotion.appearDelayMs);
        return;
      }
      paused = false;
      restart();
    },
    /** A step to painting `to` starts: the geckos stand still and are carried with the wall. */
    walk(to, durationMs) {
      const f = wall.frame();
      const now = performance.now();
      gechi.willMove(now, geckoView({ cameraX: f.xCm[to] }), now + durationMs);
    },
    /** At rest again (after a step). */
    rest() {
      measure();
      gechi.settle();
    },
    /**
     * The zoom: 'in' (it starts: the geckos stand still, and stay on the wall,
     * the butterflies fade out, the phase's clock stops), 'out' (the camera
     * moves back), null (back at rest: everything runs on).
     */
    zoom(phase) {
      if (phase === 'in') {
        const now = performance.now();
        scheduler.hold(now);
        farfalle.hide(scena.passaggio.fadeOutMs);
        // Nothing to keep clear of while the visitor looks at the painting (the controls are gone).
        gechi.willMove(now, { ...geckoView(), occluders: [] }, Infinity);
      } else if (phase === null) {
        measure();
        farfalle.show(scena.passaggio.fadeInMs);
        scheduler.release(performance.now());
        gechi.settle();
        run();
      }
    },
    /** The cart drawer opened or closed: the animals stay (D59). */
    dialog() {
      measure();
      gechi.settle();
    },
    /** Resize, rotation, or the controls changed. */
    layout() {
      measure();
      const f = wall.frame();
      if (f.orientation !== orientation) {
        orientation = f.orientation;
        if (reducedMotion) {
          for (const k of Object.values(kinds)) k.clear();
          stillKind = null;
          showStill();
        } else if (!paused) restart();
        return;
      }
      gechi.settle();
    },
    /**
     * For the capture scripts: shows `kind` ('gechi' or 'farfalle') now, on its
     * own (the scheduler is held), or hands control back with null.
     */
    force(kind) {
      for (const k of Object.values(kinds)) k.clear();
      current = null;
      if (kind === null) {
        scheduler.reset(performance.now());
        paused = false;
        run();
        return;
      }
      clearTimeout(timer);
      scheduler.hold(performance.now());
      current = kind;
      kinds[kind].start(appearanceRng());
      note('force', { kind });
    },
    /** The wall drew a new camera: the geckos follow it. */
    draw() {
      gechi.redraw();
    },
    /** The wall moved `dxPx` on screen this frame: the butterflies follow a little. */
    nudge(dxPx) {
      farfalle.nudge(dxPx);
    },
    get state() {
      return {
        current,
        still: stillKind,
        paused,
        scheduler: scheduler.state,
        band: measured ? [...measured.env.band] : null,
        log: log.map((x) => ({ ...x })),
        farfalle: farfalle.state,
        gechi: gechi.state,
      };
    },
  };
}
