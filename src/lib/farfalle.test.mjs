import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mulberry32 } from './animali.mjs';
import {
  areaAt,
  beneathShift,
  boundedDrift,
  butterflyAt,
  butterflySpec,
  butterflySvg,
  depthPull,
  dodgeOffset,
  dodgeSpeed,
  dodgeStep,
  driftFactor,
  edgePoint,
  follow,
  holdIn,
  holdOut,
  inflate,
  innerRect,
  isDodgedKey,
  noise1,
  onTheWay,
  padded,
  pickSpot,
  pickSpotAmong,
  pushOut,
  restsBeside,
  segmentHits,
  sizeAt,
  stillSpot,
  validateFarfalle,
  vanishingPx,
  wander,
  wingOpen,
} from './farfalle.mjs';
import { validateScena, viewBox } from './corridoio-geometry.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
const c = scena.farfalle;
const clone = (v) => JSON.parse(JSON.stringify(v));

// Scenes as the page lays them out (scene px), with the keep-outs where the
// page measures them: the centre canvas, the controls with the plaque and
// "Salta a…", and "Indietro".
const SCENES = {
  orizzontale: { width: 1440, height: 744, keepOut: [{ left: 571, top: 120, right: 869, bottom: 528 }, { left: 584, top: 588, right: 856, bottom: 728 }, { left: 16, top: 16, right: 110, bottom: 60 }] },
  verticale: { width: 390, height: 688, keepOut: [{ left: 97, top: 199, right: 294, bottom: 396 }, { left: 71, top: 534, right: 319, bottom: 672 }, { left: 16, top: 16, right: 110, bottom: 60 }] },
};
function frameFor(name, extra = {}) {
  const o = scena.orientations[name];
  const s = SCENES[name];
  return { box: viewBox(o, s.width, s.height), sceneWidth: s.width, sceneHeight: s.height, vanishingPoint: o.vanishingPoint, keepOut: s.keepOut, drift: 1, ...extra };
}
const inRect = (x, y, r) => x > r.left && x < r.right && y > r.top && y < r.bottom;

/** An appearance as the client starts it: specs, spots, entries. */
function appearance(name, seed, frame = frameFor(name)) {
  const o = c.orientations[name];
  const rng = mulberry32(seed);
  const flies = [];
  for (let i = 0; i < c.count; i++) {
    const spec = butterflySpec(c, o, i, c.count, rng);
    const spot = pickSpot(c, o, frame, spec, rng);
    if (!spot) continue;
    const from = edgePoint(c, frame, spec, [(spot.left + spot.right) / 2, (spot.top + spot.bottom) / 2], rng);
    if (!from) continue;
    flies.push({ spec, m: { spot, enter: { from, at: i * 0.9, ms: c.enterMs.max } } });
  }
  return { o, flies, rng };
}

test('the shipped farfalle block is valid, and validateScena checks it', () => {
  assert.deepEqual(validateFarfalle(c), []);
  assert.deepEqual(validateScena(scena), []);
  const bad = clone(scena);
  bad.farfalle.flap.hz = 0;
  assert.ok(validateScena(bad).some((e) => e.startsWith('farfalle.flap.hz')));
  const missing = clone(scena);
  delete missing.farfalle;
  assert.ok(validateScena(missing).includes('farfalle missing'));
});

test('validateFarfalle reports each kind of bad value; count 0 is valid', () => {
  const cases = [
    [(f) => (f.count = 2.5), 'farfalle.count'],
    [(f) => (f.count = -1), 'farfalle.count'],
    [(f) => (f.flap.irregularity = 0.9), 'farfalle.flap.irregularity'],
    [(f) => (f.colours = []), 'farfalle.colours'],
    [(f) => (f.colours[1].wing = 'blue'), 'farfalle.colours[1].wing'],
    [(f) => (f.walkDrift.maxFactor = 0.5), 'farfalle.walkDrift.maxFactor'],
    [(f) => (f.keepOut.areas = ['soffitto']), 'farfalle.keepOut.areas'],
    [(f) => (f.keepOut.areas = ['controlli', 'pannello']), 'farfalle.keepOut.areas'],
    [(f) => (f.vedi.fadeOutMs = -1), 'farfalle.vedi.fadeOutMs'],
    [(f) => delete f.vedi, 'farfalle.vedi.fadeInMs'],
    [(f) => (f.dodge.followMs = 0), 'farfalle.dodge.followMs'],
    [(f) => (f.dodge.pxPerS = { near: 200 }), 'farfalle.dodge.pxPerS'],
    [(f) => (f.spot.share = { min: 0, max: 0.5 }), 'farfalle.spot.share'],
    [(f) => (f.enterMs = { min: 0, max: 10 }), 'farfalle.enterMs'],
    [(f) => (f.leaveMs = { min: 5, max: 1 }), 'farfalle.leaveMs'],
    [(f) => (f.orientations.verticale.area = [0.8, 0.2, 0.3, 0.5]), 'farfalle.orientations.verticale.area'],
    [(f) => (f.orientations.verticale.depthCm = [900, 400]), 'farfalle.orientations.verticale.depthCm'],
    [(f) => (f.orientations.orizzontale.sizePx = { near: 0, far: 2 }), 'farfalle.orientations.orizzontale.sizePx'],
    [(f) => (f.orientations.verticale.marginPx = -3), 'farfalle.orientations.verticale.marginPx'],
    [(f) => delete f.orientations.orizzontale, 'farfalle.orientations.orizzontale'],
  ];
  for (const [mutate, prefix] of cases) {
    const f = clone(c);
    mutate(f);
    const errors = validateFarfalle(f);
    assert.ok(errors.some((e) => e.startsWith(prefix)), `${prefix}: ${errors.join('; ')}`);
  }
  assert.deepEqual(validateFarfalle({ ...clone(c), count: 0 }), []);
});

test('noise is deterministic per seed, differs between seeds, and is smooth', () => {
  for (let t = 0; t < 20; t += 0.37) assert.equal(noise1(5, t), noise1(5, t));
  let differs = 0;
  for (let t = 0.5; t < 20; t += 1) if (Math.abs(noise1(5, t) - noise1(6, t)) > 1e-3) differs++;
  assert.ok(differs > 15);
  const h = 1e-3;
  for (let t = 0; t < 200; t += 0.013) {
    assert.ok(Math.abs(noise1(9, t + h) - noise1(9, t)) / h < 3);
    const w = wander(9, t);
    assert.ok(w > 0 && w < 1);
  }
});

test('depth in cm: the area is seen at the nearest depth and drawn to the vanishing point farther; sizes shrink in perspective', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = c.orientations[name];
    const frame = frameFor(name);
    const [near, far] = o.depthCm;
    assert.equal(depthPull(o, near), 1);
    assert.equal(sizeAt(o, near), o.sizePx.near);
    assert.equal(sizeAt(o, far), o.sizePx.far);
    for (let z = near; z < far; z += 10) assert.ok(sizeAt(o, z + 10) <= sizeAt(o, z));
    const a = areaAt(o, frame, near);
    assert.ok(Math.abs(a.left - (frame.box.left + o.area[0] * frame.box.width)) < 1e-9);
    const b = areaAt(o, frame, far);
    const [vx, vy] = vanishingPx(frame);
    assert.ok(Math.abs((b.right - vx) / (a.right - vx) - near / far) < 1e-9);
    assert.ok(Math.abs((b.top - vy) / (a.top - vy) - near / far) < 1e-9);
  }
});

test('appearance traits: depths spread within the range, nearer ones larger and faster, colours cycle from a random start', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = c.orientations[name];
    const rng = mulberry32(3);
    const specs = Array.from({ length: c.count }, (_, i) => butterflySpec(c, o, i, c.count, rng, 1));
    for (const [i, s] of specs.entries()) {
      assert.ok(s.depthCm >= o.depthCm[0] && s.depthCm <= o.depthCm[1]);
      if (i > 0) {
        assert.ok(s.depthCm > specs[i - 1].depthCm);
        assert.ok(s.sizePx < specs[i - 1].sizePx);
        assert.ok(s.speed < specs[i - 1].speed);
      }
      assert.deepEqual(s.colours, c.colours[(1 + i) % c.colours.length]);
    }
  }
});

test('D61 on phones: the butterflies stay between the second window from the end and the plant', () => {
  const o = c.orientations.verticale;
  // The stretch measured on A-0.1-01-corridoio-verticale.png (review page,
  // 0.3-T12): the second window counting from the plant at about 12.6 m,
  // the plant at about 23.9 m from the resting camera.
  assert.deepEqual(o.depthCm, [1260, 2390]);
  for (const seed of [1, 2, 3, 4, 5]) {
    const rng = mulberry32(seed);
    for (let i = 0; i < c.count; i++) {
      const s = butterflySpec(c, o, i, c.count, rng);
      // Whatever the walk does (drift up to maxFactor either way), never nearer.
      for (const k of [1 / c.walkDrift.maxFactor, 0.9, 1, 1.05, 1.1, c.walkDrift.maxFactor]) {
        const d = boundedDrift(o, s.depthCm, k);
        assert.ok(d.depthCm >= o.depthCm[0] - 1e-9 && d.depthCm <= o.depthCm[1] + 1e-9);
      }
    }
  }
  // Within the range the walk still drifts them: outwards forward, inwards back.
  const mid = (o.depthCm[0] + o.depthCm[1]) / 2;
  assert.ok(boundedDrift(o, mid, 1.1).k > 1);
  assert.ok(boundedDrift(o, mid, 0.9).k < 1);
  assert.equal(boundedDrift(o, o.depthCm[0], 1.2).k, 1);
});

for (const name of ['orizzontale', 'verticale']) {
  test(`${name}: random spots of their own, clear of the keep-outs; flights smooth and never crossing them`, () => {
    const frame = frameFor(name);
    let flown = 0;
    const centres = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { o, flies } = appearance(name, seed, frame);
      for (const b of flies) {
        const rects = padded(c, b.spec, frame.keepOut);
        for (const r of rects) assert.ok(!(b.m.spot.right > r.left && b.m.spot.left < r.right && b.m.spot.bottom > r.top && b.m.spot.top < r.bottom), `${name}: spot on a keep-out`);
        centres.push([(b.m.spot.left + b.m.spot.right) / 2, (b.m.spot.top + b.m.spot.bottom) / 2]);
        let prev = null;
        let maxStep = 0;
        // 5 minutes at 60 fps, the entry included.
        for (let k = 0; k < 18000; k++) {
          const t = k / 60;
          const s = butterflyAt(b.spec, c, o, frame, t, b.m);
          for (const r of rects) assert.ok(!inRect(s.x, s.y, r), `${name} #${b.spec.index} in a keep-out at ${t.toFixed(2)} s`);
          if (prev && t > b.m.enter.at + b.m.enter.ms / 1000) maxStep = Math.max(maxStep, Math.hypot(s.x - prev.x, s.y - prev.y));
          prev = s;
          assert.ok(s.open >= c.flap.closed - 1e-9 && s.open <= 1 + 1e-9);
          assert.ok(Math.abs(s.rotation) <= 75);
        }
        assert.ok(maxStep < 4.5, `${name} #${b.spec.index} step ${maxStep.toFixed(2)} px/frame`);
        flown++;
      }
    }
    assert.ok(flown >= 12, `${name}: ${flown} butterflies found room`);
    // Spots spread across the picture, not three fixed places. On a phone the
    // far stretch (D61) beside the centre canvas is a strip about 30 px wide.
    const xs = centres.map((p) => p[0]);
    const ys = centres.map((p) => p[1]);
    assert.ok(Math.max(...xs) - Math.min(...xs) > SCENES[name].width * (name === 'verticale' ? 0.02 : 0.12));
    assert.ok(Math.max(...ys) - Math.min(...ys) > SCENES[name].height * 0.03);
  });
}

test('entries and exits: from beyond the picture\'s edge and back out, in a straight clear line, no fade', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const frame = frameFor(name);
    const { o, flies, rng } = appearance(name, 9, frame);
    assert.ok(flies.length > 0);
    const out = (s) => s.x < -s.scale * 50 || s.x > frame.sceneWidth + s.scale * 50 || s.y < -s.scale * 50 || s.y > frame.sceneHeight + s.scale * 50;
    for (const b of flies) {
      const start = butterflyAt(b.spec, c, o, frame, b.m.enter.at, b.m);
      assert.ok(out(start), `${name}: starts out of the picture`);
      const leaveAt = 60;
      const here = butterflyAt(b.spec, c, o, frame, leaveAt, b.m);
      const to = edgePoint(c, frame, b.spec, [here.x, here.y], rng);
      assert.ok(to);
      b.m.leave = { to, at: leaveAt, ms: c.leaveMs.min };
      const gone = butterflyAt(b.spec, c, o, frame, leaveAt + c.leaveMs.min / 1000, b.m);
      assert.ok(out(gone), `${name}: ends out of the picture`);
      const rects = padded(c, b.spec, frame.keepOut);
      let prev = here;
      for (let t = leaveAt; t <= leaveAt + c.leaveMs.min / 1000; t += 1 / 60) {
        const s = butterflyAt(b.spec, c, o, frame, t, b.m);
        for (const r of rects) assert.ok(!inRect(s.x, s.y, r));
        assert.ok(Math.hypot(s.x - prev.x, s.y - prev.y) < 40, `${name}: leaves smoothly`);
        prev = s;
      }
    }
  }
});

test('a keep-out that appears (the next painting’s canvas) gets a new spot, clear of it once the glide is over', () => {
  const name = 'orizzontale';
  const frame = frameFor(name);
  const { o, flies, rng } = appearance(name, 4, frame);
  const b = flies[0];
  // A panel right over the middle of its spot.
  const cx = (b.m.spot.left + b.m.spot.right) / 2;
  const cy = (b.m.spot.top + b.m.spot.bottom) / 2;
  const panel = { left: cx - 60, top: cy - 60, right: cx + 60, bottom: cy + 60 };
  const withPanel = { ...frame, keepOut: [...frame.keepOut, panel] };
  const spot = pickSpot(c, o, withPanel, b.spec, rng);
  assert.ok(spot);
  for (const r of padded(c, b.spec, withPanel.keepOut)) assert.ok(!(spot.right > r.left && spot.left < r.right && spot.bottom > r.top && spot.top < r.bottom));
  b.m.spotFrom = b.m.spot;
  b.m.spot = spot;
  b.m.spotAt = 30;
  for (let t = 30 + c.spot.glideMs / 1000; t < 90; t += 0.1) {
    const s = butterflyAt(b.spec, c, o, withPanel, t, b.m);
    for (const r of padded(c, b.spec, withPanel.keepOut)) assert.ok(!inRect(s.x, s.y, r), `in ${JSON.stringify(r)} at ${t.toFixed(1)}: ${s.x.toFixed(1)}, ${s.y.toFixed(1)}; spot ${JSON.stringify(spot)}`);
  }
});

test('no room: no spot, so that butterfly sits the appearance out', () => {
  const name = 'verticale';
  const all = { left: -1000, top: -1000, right: 3000, bottom: 3000 };
  const frame = frameFor(name, { keepOut: [all] });
  const o = c.orientations[name];
  const spec = butterflySpec(c, o, 0, 1, mulberry32(1));
  assert.equal(pickSpot(c, o, frame, spec, mulberry32(2)), null);
});

test('paths do not repeat: no period up to 10 minutes brings a butterfly back on its track', () => {
  const name = 'orizzontale';
  const frame = frameFor(name, { keepOut: [] });
  const { o, flies } = appearance(name, 2, frame);
  const b = flies[0];
  const at = (t) => butterflyAt(b.spec, c, o, frame, t, b.m);
  const samples = Array.from({ length: 120 }, (_, k) => 600 + k * 0.5);
  for (let period = 5; period <= 600; period += 0.5) {
    const mean = samples.reduce((sum, t) => {
      const a = at(t);
      const q = at(t + period);
      return sum + Math.hypot(a.x - q.x, a.y - q.y);
    }, 0) / samples.length;
    assert.ok(mean > 5, `period ${period}s: mean distance ${mean.toFixed(1)} px`);
  }
});

test('the wing beat is irregular but always beating forward, with glides', () => {
  const spec = butterflySpec(c, c.orientations.orizzontale, 1, 3, mulberry32(5));
  let minRate = Infinity;
  let maxRate = 0;
  let glides = 0;
  const dt = 1 / 240;
  for (let k = 0; k < 240 * 300; k++) {
    const a = wingOpen(spec, c.flap, k * dt);
    const b = wingOpen(spec, c.flap, (k + 1) * dt);
    const rate = (b.phase - a.phase) / dt / (2 * Math.PI);
    minRate = Math.min(minRate, rate);
    maxRate = Math.max(maxRate, rate);
    if (a.glide > 0.99) glides++;
  }
  assert.ok(minRate > 0.3 * c.flap.hz, `min rate ${minRate}`);
  assert.ok(maxRate / minRate > 1.3, `rate spread ${minRate.toFixed(2)}–${maxRate.toFixed(2)} Hz`);
  const share = glides / (240 * 300);
  assert.ok(share > 0.02 && share < 0.4, `glide share ${share}`);
});

test('walk drift: outwards while walking forward, inwards back, bounded, settling at rest', () => {
  const d = c.walkDrift;
  assert.equal(driftFactor(0, d), 1);
  assert.ok(driftFactor(80, d) > 1);
  assert.ok(driftFactor(-80, d) < 1);
  assert.equal(driftFactor(1e6, d), d.maxFactor);
  assert.equal(driftFactor(-1e6, d), 1 / d.maxFactor);
  let anchor = 0;
  for (let k = 0; k < 600; k++) anchor = follow(anchor, 220, 16, d.followMs);
  assert.ok(Math.abs(220 - anchor) < 0.01);
  const name = 'orizzontale';
  const frame = frameFor(name, { keepOut: [] });
  const { o, flies } = appearance(name, 6, frame);
  // The farthest butterfly has room to drift both ways.
  const b = flies[flies.length - 1];
  const [vx, vy] = vanishingPx(frame);
  const dist = (s) => Math.hypot(s.x - vx, s.y - vy);
  const still = butterflyAt(b.spec, c, o, frame, 30, b.m);
  const ahead = butterflyAt(b.spec, c, o, { ...frame, drift: 1.1 }, 30, b.m);
  const back = butterflyAt(b.spec, c, o, { ...frame, drift: 0.9 }, 30, b.m);
  assert.ok(dist(ahead) > dist(still) && dist(back) < dist(still));
});

test('reduced motion: one still spot, clear of every keep-out (and of every painting\'s canvas)', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = c.orientations[name];
    const spec = butterflySpec(c, o, 0, 1, () => 0.05);
    const frame = frameFor(name);
    const at = stillSpot(c, o, frame, spec, mulberry32(1));
    assert.ok(at, name);
    for (const r of padded(c, spec, frame.keepOut)) assert.ok(!inRect(at[0], at[1], r));
    assert.ok(at[0] > 0 && at[0] < frame.sceneWidth && at[1] > 0 && at[1] < frame.sceneHeight);
  }
});

test('pushOut and inflate', () => {
  const r = { left: 0, top: 0, right: 100, bottom: 50 };
  assert.deepEqual(pushOut(10, 25, [r]), [0, 25]);
  assert.deepEqual(pushOut(60, 45, [r]), [60, 50]);
  assert.deepEqual(pushOut(200, 25, [r]), [200, 25]);
  assert.deepEqual(inflate(r, 5), { left: -5, top: -5, right: 105, bottom: 55 });
});

test('the SVG: soft gradient wings, no outlines, unique ids, wings group for the beat', () => {
  const a = butterflySvg(0, c.colours[0]);
  const b = butterflySvg(1, c.colours[1]);
  assert.ok(!/stroke/.test(a));
  assert.match(a, /<div class="farfalla__ali" data-ali=""><svg [^>]*>.*<path.*<\/svg><\/div><svg /);
  assert.match(a, /aria-hidden="true"/);
  assert.match(a, /stop-opacity="0"/);
  assert.ok(a.includes(c.colours[0].wing) && a.includes(c.colours[0].light) && a.includes(c.colours[0].body));
  const ids = (s) => [...s.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids(a).filter((id) => ids(b).includes(id)).length, 0);
  for (const id of ids(a)) assert.ok(a.includes(`url(#${id})`));
});

// 0.3-T12b (D63): a dodged keep-out never moves the butterflies' flight
// areas; they dodge it on their own paths. Since 0.3-T12c that is the
// "Salta a…" dialog ("Vedi" hides them, D65).
test('the dodged keep-out is the "Salta a…" dialog only', () => {
  assert.ok(isDodgedKey('menu'));
  for (const k of ['pannello', 'pannello:quadro', 'centro', 'centro:next', 'controlli', 'indietro', undefined]) assert.ok(!isDodgedKey(k), String(k));
});

test('segmentHits: through the inside only (along or touching an edge is not crossing)', () => {
  const r = { left: 0, top: 0, right: 10, bottom: 10 };
  assert.ok(segmentHits([-5, 5], [15, 5], r));
  assert.ok(segmentHits([5, 5], [6, 6], r));
  assert.ok(!segmentHits([-5, 0], [15, 0], r));
  assert.ok(!segmentHits([-5, -1], [15, -1], r));
  assert.ok(!segmentHits([11, 0], [20, 10], r));
  assert.ok(!segmentHits([0, 0], [-10, -10], r));
});

test('dodgeOffset: none when clear; the nearest clear edge on its own lines; held while it lands clear; null with no room', () => {
  const scene = { width: 1000, height: 600 };
  const panel = { left: 600, top: 100, right: 900, bottom: 500 };
  const r = 10;
  const seen = [inflate(panel, -20)];
  // Clear and reached: no shift.
  assert.deepEqual(dodgeOffset([300, 300], [300, 300], null, [panel], [], seen, scene, r), { x: 0, y: 0 });
  // Inside, nearer the left edge: to it, along its own line.
  const d = dodgeOffset([650, 300], [650, 300], null, [panel], [], seen, scene, r);
  assert.deepEqual(d, { x: -50, y: 0 });
  // Held while its own point moved a little (still lands clear).
  assert.deepEqual(dodgeOffset([640, 310], [600, 300], d, [panel], [], seen, scene, r), d);
  // Its own point deeper in: a new shift, still the left edge (nearest to where it is shown).
  assert.deepEqual(dodgeOffset([760, 320], [600, 310], d, [panel], [], seen, scene, r), { x: -160, y: 0 });
  // Never through another "Vedi" rectangle: with the painting to the left, the top edge.
  const painting = { left: 100, top: 100, right: 610, bottom: 500 };
  const both = dodgeOffset([650, 300], [650, 300], null, [panel, painting], [], [inflate(panel, -20), inflate(painting, -20)], scene, r);
  assert.deepEqual(both, { x: 0, y: -200 });
  // Its own point clear again, but beyond the panel from where it is shown: not straight across.
  const across = dodgeOffset([950, 300], [600, 300], { x: -50, y: 0 }, [panel], [], seen, scene, r);
  assert.ok(across.x !== 0 || across.y !== 0, JSON.stringify(across));
  // A hard keep-out blocks a place too.
  const hard = [{ left: 500, top: 0, right: 620, bottom: 600 }];
  const h = dodgeOffset([650, 300], [650, 300], null, [panel], hard, seen, scene, r);
  assert.ok(!(h.x === -50 && h.y === 0), JSON.stringify(h));
  // Nothing clear on screen: null (the client holds it at the edge it is at).
  const all = { left: -10, top: -10, right: 1010, bottom: 610 };
  assert.equal(dodgeOffset([650, 300], [650, 300], null, [all], [], [all], scene, r), null);
  // With nothing to dodge: no shift.
  assert.deepEqual(dodgeOffset([650, 300], [650, 300], null, [], [], [], scene, r), { x: 0, y: 0 });
});

test('dodgeStep: starts gently, never faster than its cap, settles on the target', () => {
  const cap = 240;
  let d = { x: 0, y: 0, vx: 0, vy: 0 };
  const to = { x: -300, y: 120 };
  for (let i = 0; i < 400; i++) {
    const n = dodgeStep(d, to, 16, 350, cap);
    const step = Math.hypot(n.x - d.x, n.y - d.y);
    assert.ok(step <= (cap * 16) / 1000 + 1e-9, `step ${step}`);
    d = n;
  }
  assert.ok(Math.hypot(d.x - to.x, d.y - to.y) < 0.5, JSON.stringify(d));
  // The first frame moves little (no jump from rest).
  const first = dodgeStep({ x: 0, y: 0, vx: 0, vy: 0 }, to, 16, 350, cap);
  assert.ok(Math.hypot(first.x, first.y) < 0.5, JSON.stringify(first));
  // A long frame (a slow phone) stays capped.
  const long = dodgeStep({ x: 0, y: 0, vx: 0, vy: 0 }, to, 100, 350, cap);
  assert.ok(Math.hypot(long.x, long.y) <= cap * 0.1 + 1e-9);
  // dt 0: unchanged.
  assert.deepEqual(dodgeStep(d, to, 0, 350, cap), d);
});

test('holdOut: on the side it came from, never across', () => {
  const k = { left: 0, top: 0, right: 100, bottom: 100 };
  assert.deepEqual(holdOut([5, 50], k, [-1, 50]), [0, 50]);
  // Even deep in, back to its own side (not the nearest one).
  assert.deepEqual(holdOut([95, 50], k, [-1, 50]), [0, 50]);
  assert.deepEqual(holdOut([50, 5], k, [50, -2]), [50, 0]);
  assert.deepEqual(holdOut([50, 95], k, [50, 101]), [50, 100]);
  assert.deepEqual(holdOut([120, 50], k, [-1, 50]), [120, 50]);
});

test('beneath a dialog that opened over it (0.3-T12c): kept wholly inside, never jumping', () => {
  const menu = { left: 16, top: 140, right: 374, bottom: 700 };
  const r = 7;
  const inner = innerRect(menu, r + 1);
  assert.deepEqual(inner, { left: 24, top: 148, right: 366, bottom: 692 });
  // Too small for it: nothing left.
  assert.equal(innerRect({ left: 0, top: 0, right: 10, bottom: 100 }, 6), null);
  // Its own point inside: no shift; near or over an edge: to the nearest place inside.
  assert.deepEqual(beneathShift([200, 400], inner), { x: 0, y: 0 });
  assert.deepEqual(beneathShift([370, 400], inner), { x: -4, y: 0 });
  assert.deepEqual(beneathShift([200, 720], inner), { x: 0, y: -28 });
  assert.deepEqual(beneathShift([10, 100], inner), { x: 14, y: 48 });
  // The hold: inside stays, outside comes back to the edge it crossed.
  assert.deepEqual(holdIn([200, 400], inner), [200, 400]);
  assert.deepEqual(holdIn([367, 400], inner), [366, 400]);
  assert.deepEqual(holdIn([200, 147.5], inner), [200, 148]);
});

test('dodge speed: from near to far over the depth range', () => {
  for (const name of ['orizzontale', 'verticale']) {
    const o = c.orientations[name];
    assert.equal(dodgeSpeed(c, o, { depthCm: o.depthCm[0] }), c.dodge.pxPerS.near);
    assert.equal(dodgeSpeed(c, o, { depthCm: o.depthCm[1] }), c.dodge.pxPerS.far);
  }
});

test('a dodge across "Vedi", frame by frame: its own step plus at most its dodge speed, out of the panel once it gets there', () => {
  const name = 'orizzontale';
  const frame = frameFor(name);
  const { o, flies } = appearance(name, 4, frame);
  const b = flies[0];
  b.m.enter = null;
  const at0 = butterflyAt(b.spec, c, o, frame, 40, b.m);
  // The panel right over where it is.
  const panel = { left: at0.x - 150, top: at0.y - 120, right: at0.x + 200, bottom: at0.y + 160 };
  const pad = b.spec.sizePx / 2 + b.spec.marginPx;
  const r = b.spec.sizePx / 2;
  const scene = { width: frame.sceneWidth, height: frame.sceneHeight };
  const cap = dodgeSpeed(c, o, b.spec);
  let held = null;
  let e = null;
  let at = null;
  let prevOwn = null;
  let goalPrev = null;
  let clearAt = null;
  for (let i = 0; i <= 300; i++) {
    const s = butterflyAt(b.spec, c, o, frame, 40 + i / 60, b.m);
    const own = [s.x, s.y];
    at ??= own;
    const want = dodgeOffset(own, at, held, [inflate(panel, pad)], frame.keepOut.map((q) => inflate(q, pad)), [inflate(panel, r)], scene, r);
    held = want && (want.x || want.y) ? want : null;
    const goal = [own[0] + (want?.x ?? 0), own[1] + (want?.y ?? 0)];
    e ??= { x: at[0] - goal[0], y: at[1] - goal[1], vx: 0, vy: 0 };
    // As the client: measured afresh only when the point jumps elsewhere.
    if (goalPrev && Math.hypot(goal[0] - goalPrev[0], goal[1] - goalPrev[1]) > Math.hypot(own[0] - prevOwn[0], own[1] - prevOwn[1]) + 1) e = { ...e, x: at[0] - goal[0], y: at[1] - goal[1] };
    e = dodgeStep(e, { x: 0, y: 0 }, 1000 / 60, c.dodge.followMs, cap);
    const q = [goal[0] + e.x, goal[1] + e.y];
    if (prevOwn) {
      const shown = Math.hypot(q[0] - at[0], q[1] - at[1]);
      const ownStep = Math.hypot(own[0] - prevOwn[0], own[1] - prevOwn[1]);
      assert.ok(shown <= ownStep + cap / 60 + 1e-6, `frame ${i}: ${shown.toFixed(2)} > ${ownStep.toFixed(2)} + ${(cap / 60).toFixed(2)}`);
    }
    const outside = !inRect(q[0], q[1], inflate(panel, r));
    if (outside && clearAt === null) clearAt = i;
    if (clearAt !== null) assert.ok(outside, `back under the panel at frame ${i}`);
    at = q;
    prevOwn = own;
    goalPrev = goal;
  }
  assert.ok(clearAt !== null && clearAt < 150, `clear after ${clearAt} frames`);
});

test('D70: on phones a far butterfly may cross the centre canvas on its way, and nothing else; its spot stays beside it', () => {
  const canvas = { left: 97, top: 199, right: 294, bottom: 396 };
  const next = { left: 80, top: 180, right: 310, bottom: 420 };
  const controls = { left: 71, top: 534, right: 319, bottom: 672 };
  const entries = [['centro', canvas], ['centro:next', next], ['controlli', controls]];
  const phone = butterflySpec(c, c.orientations.verticale, 0, 3, mulberry32(1));
  const desktop = butterflySpec(c, c.orientations.orizzontale, 2, 3, mulberry32(1));
  assert.equal(phone.behind, true);
  assert.equal(desktop.behind, false);
  assert.deepEqual(onTheWay(phone, entries), [controls]);
  assert.deepEqual(onTheWay(desktop, entries), [canvas, next, controls]);
  const frame = frameFor('verticale');
  const o = c.orientations.verticale;
  const wide = { left: 10, top: 150, right: 380, bottom: 400 };
  let beside = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rng = mulberry32(seed);
    const spec = butterflySpec(c, o, seed % 3, 3, rng);
    const spot = pickSpotAmong(c, o, frame, spec, rng, [['centro', canvas], ['controlli', controls]]);
    assert.ok(spot);
    for (const r of padded(c, spec, [controls])) assert.ok(!(spot.right > r.left && spot.left < r.right && spot.bottom > r.top && spot.top < r.bottom));
    if (restsBeside(spec, spot, [canvas])) beside++;
    // A canvas as wide as the screen: it flies behind it.
    assert.ok(pickSpotAmong(c, o, frame, spec, rng, [['centro', wide]]));
  }
  assert.ok(beside >= 15, String(beside));
  const bad = clone(c);
  bad.orientations.verticale.behindCentroFromCm = 0;
  assert.equal(validateFarfalle(bad).length, 1);
});
