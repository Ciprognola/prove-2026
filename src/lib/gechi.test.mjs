import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mulberry32 } from './animali.mjs';
import { cameraZFor, layoutPaintings, projectWorld, restPose, validateScena, viewBox, wallModel } from './corridoio-geometry.mjs';
import {
  JOINTS,
  addPause,
  addWalk,
  advance,
  classify,
  countRange,
  createGecko,
  drawCount,
  entryPlan,
  escapeTarget,
  exitPath,
  footprint,
  forbiddenBands,
  geckoSvg,
  hangRange,
  headingDeg,
  hiddenSpot,
  nextPlan,
  othersOf,
  paintingObstacles,
  partAngles,
  poseAt,
  rebase,
  stillSpot,
  validateGechi,
  wallFree,
} from './gechi.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
const cfg = scena.gechi;
const R = cfg.lengthCm / 2;
const clone = (v) => JSON.parse(JSON.stringify(v));

// Paintings of many sizes and shapes, as the upload Action makes them.
const PAINTINGS = [
  [50, 70], [70, 50], [40, 40, 'tondo'], [80, 100], [30, 40], [60, 80], [100, 70], [50, 50, 'tondo'], [120, 90], [45, 60],
].map(([larghezza, altezza, forma], i) => ({ numero: i + 1, larghezza, altezza, aspect: larghezza / altezza, forma: forma ?? 'rettangolare' }));

// Scenes as the page lays them out (scene px), with the centre canvas, the
// controls (plaque, "Salta a…", ← · "Vedi" · →) and "Indietro" roughly where
// the page measures them (0.3-T11, 0.3-T12 captures).
const SCENES = {
  orizzontale: {
    width: 1440,
    height: 744,
    centro: { left: 571, top: 120, right: 869, bottom: 528 },
    controls: { left: 560, top: 588, right: 880, bottom: 728 },
    indietro: { left: 16, top: 16, right: 110, bottom: 60 },
  },
  verticale: {
    width: 390,
    height: 688,
    centro: { left: 74, top: 116, right: 316, bottom: 479 },
    controls: { left: 40, top: 534, right: 350, bottom: 672 },
    indietro: { left: 16, top: 16, right: 110, bottom: 60 },
  },
};

function setup(name) {
  const o = scena.orientations[name];
  const sc = SCENES[name];
  const model = wallModel(o);
  const box = viewBox(o, sc.width, sc.height);
  const items = layoutPaintings(PAINTINGS, o);
  const picture = { left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(sc.width, box.left + box.width), bottom: Math.min(sc.height, box.top + box.height) };
  const viewAt = (camZ, occluders, pose = restPose(camZ)) => ({
    project: (z, h) => {
      const p = projectWorld(model, -model.d, h - model.eye, z, pose);
      return p ? [box.left + p[0] * box.width, box.top + p[1] * box.height, p[2]] : null;
    },
    picture,
    occluders,
    marginPx: cfg.keepOut.marginPx,
    nearCm: o.walk.nearClipCm,
  });
  const fixed = [sc.controls, sc.indietro];
  const forbidden = forbiddenBands(viewAt(0, []), fixed, R, cfg.bandCm, { marginPx: cfg.keepOut.marginPx });
  const env = { R, band: cfg.bandCm, forbidden, obstacles: paintingObstacles(items, o, cfg.wallMarginCm), zRange: hangRange(items, o), others: [], gapCm: R };
  const occludersAt = () => [
    { ...sc.centro, opaque: true },
    { ...sc.controls, opaque: false },
    { ...sc.indietro, opaque: false },
  ];
  return { o, sc, model, box, items, picture, viewAt, env, fixed, forbidden, occludersAt };
}

const overlapsRect = (a, b, m = 0) => a.right > b.left - m && a.left < b.right + m && a.bottom > b.top - m && a.top < b.bottom + m;
const distToRect = (z, h, r) => Math.hypot(Math.max(r.z0 - z, 0, z - r.z1), Math.max(r.h0 - h, 0, h - r.h1));

test('the shipped gechi block is valid, and validateScena checks it', () => {
  assert.deepEqual(validateGechi(cfg, [330, 430]), []);
  assert.deepEqual(validateScena(scena), []);
  const bad = clone(scena);
  bad.gechi.lengthCm = 2;
  assert.ok(validateScena(bad).some((e) => e.startsWith('gechi.lengthCm')));
  const missing = clone(scena);
  delete missing.gechi;
  assert.ok(validateScena(missing).includes('gechi missing'));
});

test('validateGechi reports each kind of bad value; count 0 is valid', () => {
  const cases = [
    [(g) => (g.count = { min: 2, max: 1 }), 'gechi.count'],
    [(g) => (g.count = { min: 1, max: 9 }), 'gechi.count'],
    [(g) => (g.countWeights = [1]), 'gechi.countWeights'],
    [(g) => (g.countWeights = [0, 0]), 'gechi.countWeights'],
    [(g) => (g.bandCm = [100, 110]), 'gechi.bandCm'],
    [(g) => (g.bandCm = [40, 500]), 'gechi.bandCm top'],
    [(g) => (g.keepOut.areas = ['tetto']), 'gechi.keepOut.areas'],
    [(g) => (g.speedCmS = { min: 0, max: 3 }), 'gechi.speedCmS'],
    [(g) => (g.gait.legDeg = 90), 'gechi.gait.legDeg'],
    [(g) => (g.headTurn.share = 2), 'gechi.headTurn.share'],
    [(g) => (g.spawn.maxWalkCm = 1), 'gechi.spawn.maxWalkCm'],
    [(g) => (g.colours[0].dark = 'brown'), 'gechi.colours[0].dark'],
  ];
  for (const [mutate, prefix] of cases) {
    const g = clone(cfg);
    mutate(g);
    const errors = validateGechi(g, [330, 430]);
    assert.ok(errors.some((e) => e.startsWith(prefix)), `${prefix}: ${errors.join('; ')}`);
  }
  for (const off of [0, { min: 0, max: 0 }]) {
    const g = clone(cfg);
    g.count = off;
    assert.deepEqual(validateGechi(g, [330, 430]), []);
    assert.equal(countRange(g).max, 0);
    assert.equal(drawCount(g, mulberry32(1)), 0);
  }
});

test('1 gecko per appearance, sometimes 2, by countWeights', () => {
  const rng = mulberry32(4);
  const n = { 1: 0, 2: 0 };
  for (let i = 0; i < 20000; i++) n[drawCount(cfg, rng)]++;
  const two = cfg.countWeights[1] / (cfg.countWeights[0] + cfg.countWeights[1]);
  assert.ok(Math.abs(n[2] / 20000 - two) < 0.015, `${n[2] / 20000}`);
  assert.deepEqual(countRange(cfg), { min: 1, max: 2 });
});

test('free wall: never on a painting (frame and margin), within the band, off the forbidden heights', () => {
  const { env, items, o } = setup('orizzontale');
  const it = items[3];
  assert.equal(wallFree(env, it.z, it.centreYCm), false);
  const edge = it.z + it.widthCm / 2 + o.hang.frameCm + cfg.wallMarginCm;
  assert.equal(wallFree(env, edge + R - 0.5, it.centreYCm), false);
  assert.equal(wallFree(env, edge + R + 0.5, it.centreYCm), it.z + it.widthCm / 2 + R < items[4].z - items[4].widthCm / 2);
  assert.equal(wallFree(env, (items[3].z + items[4].z) / 2, cfg.bandCm[0] + R - 1), false);
  assert.equal(wallFree(env, (items[3].z + items[4].z) / 2, cfg.bandCm[1] - R + 1), false);
  for (const [a, b] of env.forbidden) assert.equal(wallFree(env, (items[3].z + items[4].z) / 2, (a + b) / 2), false);
  // Others: two geckos never on the same spot.
  const p = { z: (items[3].z + items[4].z) / 2, h: 60 };
  assert.equal(wallFree({ ...env, others: [p] }, p.z + R, p.h), false);
  assert.equal(wallFree({ ...env, others: [p] }, p.z + R, p.h, true), wallFree(env, p.z + R, p.h));
});

for (const name of ['orizzontale', 'verticale']) {
  test(`${name}: a height off the forbidden bands never brings a gecko onto the controls or "Indietro", whatever the walk`, () => {
    const { viewAt, fixed, forbidden, picture } = setup(name);
    assert.ok(forbidden.length > 0, 'some heights are forbidden');
    const banned = (h) => forbidden.some(([a, b]) => h >= a && h <= b);
    const v0 = viewAt(0, []);
    let checked = 0;
    for (let h = cfg.bandCm[0] + R; h <= cfg.bandCm[1] - R; h += 0.5) {
      // Far finer than forbiddenBands samples: 0.3 % depth steps.
      let hit = false;
      for (let zeta = 30; zeta < 6000 && !hit; zeta *= 1.003) {
        const f = footprint(v0, zeta, h, R);
        if (!f || !overlapsRect(f, picture)) continue;
        const seen = { left: Math.max(f.left, picture.left), top: Math.max(f.top, picture.top), right: Math.min(f.right, picture.right), bottom: Math.min(f.bottom, picture.bottom) };
        for (const r of fixed) if (overlapsRect(seen, r)) hit = true;
      }
      if (!banned(h)) {
        assert.ok(!hit, `${name}: height ${h} is allowed but meets a control`);
        checked++;
      }
    }
    assert.ok(checked > 100);
  });
}

test('classify: out of the picture, hidden behind an opaque occluder, clear, or touching one', () => {
  const { viewAt, occludersAt, model } = setup('orizzontale');
  const camZ = cameraZFor(2, scena.orientations.orizzontale);
  const v = viewAt(camZ, occludersAt());
  assert.equal(classify(v, camZ + 100, 150, R), 'out');
  assert.equal(classify(v, camZ - 50, 150, R), 'out');
  assert.equal(classify(v, camZ + 400, 60, R), 'clear');
  assert.equal(classify(v, camZ + 2400, model.eye, R), 'hidden');
  // Somewhere between clear and hidden along a line it touches the canvas.
  const seen = new Set();
  for (let zeta = 300; zeta < 3000; zeta += 5) seen.add(classify(v, camZ + zeta, 150, R));
  assert.ok(seen.has('edge') && seen.has('clear') && seen.has('hidden'));
});

/**
 * A visit at rest: geckos come in and wander for `minutes`, then leave. Every
 * frame: on free wall, never touching an occluder, smooth.
 */
function restVisit(name, seed, { minutes = 10, index = 2, n = 2 } = {}) {
  const s = setup(name);
  const camZ = cameraZFor(index, s.o);
  const v = s.viewAt(camZ, s.occludersAt());
  const rng = mulberry32(seed);
  const geckos = [];
  for (let i = 0; i < n; i++) {
    const env = { ...s.env, others: othersOf(geckos, null, 0, cfg) };
    const plan = entryPlan(env, v, camZ, [60, 4000], rng, { maxCm: cfg.spawn.maxWalkCm });
    assert.ok(plan, `${name}: an entry for gecko ${i}`);
    assert.equal(classify(v, plan.start.z, plan.start.h, R), 'out', 'it starts out of the picture');
    const g = createGecko(i, plan.start, cfg.colours[i % 2], rng);
    g.mode = 'enter';
    addPause(g, 0, i * 900, cfg, rng, { headTurns: false });
    addWalk(g, 0, plan.path, 12, cfg);
    g.justWalked = true;
    geckos.push(g);
  }
  const dt = 1000 / 30;
  const stats = { frames: 0, edge: 0, onPainting: 0, banned: 0, maxStep: 0, maxTurn: 0, clearFrames: 0, minApart: Infinity, gone: 0, leaveMs: 0 };
  const prev = new Map();
  const end = minutes * 60_000;
  let leaveAt = null;
  for (let t = 0; t < end + 60_000 && geckos.length > 0; t += dt) {
    if (t >= end && leaveAt === null) {
      leaveAt = t;
      for (const g of geckos) {
        g.mode = 'exit';
        rebase(g, t, cfg);
      }
    }
    for (const g of [...geckos]) {
      advance(g, t, cfg);
      const env = { ...s.env, others: othersOf(geckos, g, t, cfg) };
      if (g.segs.length === 0 && nextPlan(g, t, v, env, cfg, rng) === 'gone') {
        geckos.splice(geckos.indexOf(g), 1);
        stats.gone++;
        stats.leaveMs = t - leaveAt;
        continue;
      }
      const p = poseAt(g, t, cfg);
      const k = classify(v, p.z, p.h, R);
      stats.frames++;
      if (k === 'edge') stats.edge++;
      if (k === 'clear') stats.clearFrames++;
      for (const r of s.env.obstacles) if (distToRect(p.z, p.h, r) < R - 1e-6) stats.onPainting++;
      if (s.env.forbidden.some(([a, b]) => p.h >= a && p.h <= b)) stats.banned++;
      const q = prev.get(g);
      if (q) {
        stats.maxStep = Math.max(stats.maxStep, Math.hypot(p.z - q.z, p.h - q.h));
        stats.maxTurn = Math.max(stats.maxTurn, Math.abs(p.heading - q.heading));
      }
      prev.set(g, p);
    }
    if (geckos.length === 2) {
      const [a, b] = geckos.map((g) => poseAt(g, t, cfg));
      stats.minApart = Math.min(stats.minApart, Math.hypot(a.z - b.z, a.h - b.h));
    }
  }
  return stats;
}

for (const name of ['orizzontale', 'verticale']) {
  test(`${name}: geckos walk in, wander on bare wall around the paintings and leave off the picture, never touching an occluder`, () => {
    for (const seed of [1, 2, 3]) {
      const st = restVisit(name, seed);
      assert.equal(st.onPainting, 0, `${name} #${seed}: on a painting`);
      assert.equal(st.banned, 0, `${name} #${seed}: on a forbidden height`);
      assert.equal(st.edge, 0, `${name} #${seed}: touching an occluder`);
      assert.ok(st.clearFrames > st.frames * 0.5, `${name} #${seed}: seen most of the time (${st.clearFrames}/${st.frames})`);
      // Smooth: at most the exit speed per frame, turns at the turn rate.
      assert.ok(st.maxStep <= (cfg.exitSpeedCmS / 30) * 1.6 + 1e-6, `${name} #${seed}: step ${st.maxStep.toFixed(2)} cm`);
      assert.ok(st.maxTurn <= ((cfg.turnDegPerS / 30) * Math.PI) / 180 * 1.6 + 1e-6, `${name} #${seed}: turn ${st.maxTurn}`);
      assert.equal(st.gone, 2, `${name} #${seed}: both left`);
      assert.ok(st.leaveMs < 30_000, `${name} #${seed}: left in ${st.leaveMs} ms`);
      assert.ok(st.minApart >= R, `${name} #${seed}: two geckos ${st.minApart.toFixed(1)} cm apart`);
    }
  });
}

test('exit paths end out of the picture and never cross an occluder; entries the other way', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const s = setup(name);
    const camZ = cameraZFor(3, s.o);
    const v = s.viewAt(camZ, s.occludersAt());
    const rng = mulberry32(8);
    let paths = 0;
    for (let i = 0; i < 40; i++) {
      const plan = entryPlan(s.env, v, camZ, [60, 4000], rng, { maxCm: cfg.spawn.maxWalkCm });
      if (!plan) continue;
      const to = plan.path[plan.path.length - 1];
      const out = exitPath(s.env, v, to, rng);
      assert.ok(out, `${name}: an exit`);
      const end = out[out.length - 1];
      assert.equal(classify(v, end.z, end.h, R), 'out');
      let from = to;
      for (const q of out) {
        for (let k = 0; k <= 40; k++) {
          const z = from.z + ((q.z - from.z) * k) / 40;
          const h = from.h + ((q.h - from.h) * k) / 40;
          const c = classify(v, z, h, R);
          assert.ok(c === 'clear' || c === 'out', `${name}: ${c} on the way out`);
        }
        from = q;
      }
      paths++;
    }
    assert.ok(paths > 30);
  }
});

test('a walk: geckos stream past on the wall; one that would touch the next view\'s canvas moves off in time', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const s = setup(name);
    const rng = mulberry32(13);
    let needed = 0;
    let solved = 0;
    let clearOfMargin = 0;
    for (let i = 0; i < 3000; i++) {
      const from = 1 + Math.floor(rng() * 6);
      const to = from + (rng() < 0.5 ? 1 : -1);
      const dest = s.viewAt(cameraZFor(to, s.o), s.occludersAt());
      const p = { z: s.env.zRange[0] + rng() * (s.env.zRange[1] - s.env.zRange[0]), h: cfg.bandCm[0] + R + rng() * (cfg.bandCm[1] - cfg.bandCm[0] - 2 * R) };
      if (!wallFree(s.env, p.z, p.h) || classify(dest, p.z, p.h, R) !== 'edge') continue;
      needed++;
      const reach = (cfg.exitSpeedCmS * s.o.walk.durationMs) / 1000 * 0.8;
      const q = escapeTarget(s.env, dest, p, reach, rng);
      if (!q) continue;
      assert.ok(Math.hypot(q.z - p.z, q.h - p.h) <= reach + 1e-6);
      // Never overlapping an occluder there; clear of its margin too, unless
      // far down the wall where the margin spans metres.
      assert.notEqual(classify({ ...dest, marginPx: 0 }, q.z, q.h, R), 'edge');
      if (classify(dest, q.z, q.h, R) !== 'edge') clearOfMargin++;
      assert.ok(wallFree(s.env, q.z, q.h));
      solved++;
    }
    assert.ok(needed > 5, `${name}: cases ${needed}`);
    assert.equal(solved, needed, `${name}: ${solved}/${needed}`);
    assert.ok(clearOfMargin / needed > 0.75, `${name}: clear of the margin ${clearOfMargin}/${needed}`);
  }
});

test('out of view when the appearance starts: anywhere along the hang, from painting 1 to N', () => {
  const s = setup('orizzontale');
  const camZ = cameraZFor(4, s.o);
  const v = s.viewAt(camZ, s.occludersAt());
  const rng = mulberry32(3);
  const zs = [];
  for (let i = 0; i < 300; i++) {
    const p = hiddenSpot(s.env, v, rng);
    assert.ok(p);
    assert.ok(['out', 'hidden'].includes(classify(v, p.z, p.h, R)));
    assert.ok(wallFree(s.env, p.z, p.h));
    zs.push(p.z);
  }
  // Behind the visitor and far ahead.
  assert.ok(Math.min(...zs) < s.items[1].z && Math.max(...zs) > s.items[s.items.length - 2].z);
});

test('gait: diagonal pairs swing together, the legs settle in a pause, and the pose never jumps between segments', () => {
  const a = partAngles({ phase: Math.PI / 2, amp: 1, head: 0 }, cfg);
  assert.equal(a.frontLeft, cfg.gait.legDeg);
  assert.equal(a.hindRight, -cfg.gait.legDeg);
  assert.equal(a.frontRight, a.frontLeft);
  assert.equal(a.hindLeft, a.hindRight);
  const still = partAngles({ phase: 1.3, amp: 0, head: 12 }, cfg);
  for (const k of ['frontLeft', 'frontRight', 'hindLeft', 'hindRight', 'body', 'tail', 'tip']) assert.equal(Math.abs(still[k]), 0);
  assert.equal(still.head, 12);
  assert.equal(headingDeg(Math.PI / 2), 0);
  assert.equal(headingDeg(0), 90);

  const rng = mulberry32(2);
  const g = createGecko(0, { z: 100, h: 100, heading: 0 }, cfg.colours[0], rng);
  addWalk(g, 0, [{ z: 140, h: 100 }, { z: 140, h: 150 }, { z: 110, h: 120 }], 15, cfg);
  addPause(g, 0, 2500, cfg, rng);
  addWalk(g, 0, [{ z: 90, h: 90 }], 20, cfg);
  const end = g.segs[g.segs.length - 1].t1;
  let prev = poseAt(g, 0, cfg);
  for (let t = 1; t <= end + 100; t += 1) {
    const p = poseAt(g, t, cfg);
    assert.ok(Math.hypot(p.z - prev.z, p.h - prev.h) < 0.06, `position jumps at ${t}`);
    assert.ok(Math.abs(p.heading - prev.heading) < 0.03, `heading jumps at ${t}`);
    assert.ok(Math.abs(p.amp - prev.amp) < 0.02, `legs jump at ${t}`);
    assert.ok(Math.abs(p.phase - prev.phase) < 0.1, `gait jumps at ${t}`);
    assert.ok(Math.abs(p.head - prev.head) < 0.5, `head jumps at ${t}`);
    prev = p;
  }
  const last = poseAt(g, end, cfg);
  assert.ok(Math.hypot(last.z - 90, last.h - 90) < 1e-6);
  // A pause has head turns now and then, within maxDeg.
  const pauses = g.segs.filter((x) => x.type === 'pause');
  for (const s of pauses) for (const h of s.heads) assert.ok(Math.abs(h.to) <= cfg.headTurn.maxDeg);
  // Cutting the plan keeps the pose.
  const at = poseAt(g, 1234, cfg);
  rebase(g, 1234, cfg);
  assert.equal(g.segs.length, 0);
  assert.deepEqual(poseAt(g, 1234, cfg), at);
});

test('reduced motion: one still spot, clear for every painting that could hang there', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const s = setup(name);
    const fr = s.o.hang.frameCm + cfg.wallMarginCm;
    const w = Math.max(...s.items.map((it) => it.widthCm)) / 2 + fr;
    const h0 = Math.min(...s.items.map((it) => it.centreYCm - it.heightCm / 2)) - fr;
    const h1 = Math.max(...s.items.map((it) => it.centreYCm + it.heightCm / 2)) + fr;
    const obstacles = [];
    for (let k = -3; k <= 14; k++) {
      const z = s.o.hang.focusDistanceCm + k * s.o.hang.spacingCm;
      obstacles.push({ z0: z - w, z1: z + w, h0, h1 });
    }
    const env = { ...s.env, obstacles, zRange: [-1e9, 1e9] };
    const v = s.viewAt(0, s.occludersAt());
    const spot = stillSpot(env, v, [60, 3000], mulberry32(6));
    assert.ok(spot, name);
    assert.equal(classify(v, spot.zeta, spot.h, R), 'clear');
    // At every painting's resting view the same spot (relative to the camera) is on bare wall.
    for (let i = 0; i < s.items.length; i++) {
      const camZ = cameraZFor(i, s.o);
      for (const r of paintingObstacles(s.items, s.o, cfg.wallMarginCm)) assert.ok(distToRect(camZ + spot.zeta, spot.h, r) >= R - 1e-6, `${name}: painting ${i}`);
    }
  }
});

test('the SVG: soft fills, no outlines, a part for every joint, unique ids', () => {
  const a = geckoSvg(0, cfg.colours[0]);
  const b = geckoSvg(1, cfg.colours[1]);
  // The only strokes are the limbs, in the body colour (no dark outline).
  for (const m of a.matchAll(/stroke="([^"]+)"/g)) assert.equal(m[1], cfg.colours[0].body);
  assert.match(a, /stop-opacity="0"/);
  for (const name of Object.keys(JOINTS)) assert.match(a, new RegExp(`data-p="${name}"`));
  assert.match(a, /^<div class="geco__corpo" data-corpo="">/);
  const ids = (s) => [...s.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids(a).filter((id) => ids(b).includes(id)).length, 0);
  for (const id of ids(a)) assert.ok(a.includes(`url(#${id})`));
  for (const col of Object.values(cfg.colours[0])) assert.ok(a.includes(col));
});

test('0.8-T8: every drawing holds the gradient it uses, with a plain colour behind it', () => {
  const colours = cfg.colours[0];
  for (const svg of geckoSvg(0, colours).split('<svg').slice(1)) {
    for (const [, id, fallback] of svg.matchAll(/url\(#([^)]+)\)([^"]*)"/g)) {
      assert.ok(svg.includes(`id="${id}"`), id);
      assert.equal(fallback.trim(), colours.body);
    }
  }
});
