import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { crossingAt, crossingSeconds, crossingSpec, planCrossing } from './farfalle-passaggio.mjs';
import { createScheduler, mulberry32 } from './animali.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const muro = read('muro-bianco-scena.json');
const corridoio = read('corridoio-scena.json');
const c = { ...muro.passaggio, flap: corridoio.farfalle.flap, colours: corridoio.farfalle.colours };

const view = { W: 1440, H: 900 };
// The fixed controls of the page: arrows on the eye line, title, cart button, status line.
const rects = [
  { left: 28, right: 76, top: 378 - 24, bottom: 378 + 24 },
  { left: 1364, right: 1412, top: 378 - 24, bottom: 378 + 24 },
  { left: 57, right: 400, top: 22, bottom: 52 },
  { left: 1380, right: 1428, top: 12, bottom: 60 },
  { left: 0, right: 1440, top: 820, bottom: 850 },
];

test('crossingSpec: a height whose whole swept band clears every control', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const spec = crossingSpec(c, 'orizzontale', view, rects, mulberry32(seed));
    assert.ok(spec, `seed ${seed} found no height`);
    const reach = c.waveAmpPx + spec.size / 2 + c.keepOutMarginPx;
    for (const r of rects) assert.ok(!(r.bottom > spec.y0 - reach && r.top < spec.y0 + reach), `seed ${seed}: y0 ${spec.y0} meets a control`);
    assert.ok(spec.y0 >= view.H * c.heightShare[0] && spec.y0 <= view.H * c.heightShare[1]);
    assert.ok(spec.speed >= c.speedPxS.min && spec.speed <= c.speedPxS.max);
    assert.equal(spec.size, 40);
    assert.ok(spec.dir === 1 || spec.dir === -1);
  }
  assert.equal(crossingSpec(c, 'verticale', view, rects, mulberry32(1)).size, 26);
});

test('crossingSpec: both sides are drawn, and no height fitting returns null', () => {
  const dirs = new Set();
  for (let seed = 1; seed <= 40; seed++) dirs.add(crossingSpec(c, 'orizzontale', view, rects, mulberry32(seed)).dir);
  assert.deepEqual([...dirs].sort(), [-1, 1]);
  // A control spanning the whole height leaves no row.
  assert.equal(crossingSpec(c, 'orizzontale', view, [{ left: 0, right: 10, top: 0, bottom: 900 }], mulberry32(3)), null);
});

test('crossingAt: starts and ends off screen, straight across, done after (W + 2·size) / speed', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const spec = crossingSpec(c, 'orizzontale', view, rects, mulberry32(seed));
    const start = crossingAt(spec, 0, view.W);
    const seconds = crossingSeconds(spec, view.W);
    const end = crossingAt(spec, seconds, view.W);
    if (spec.dir > 0) {
      assert.ok(start.x + spec.size / 2 <= 0, 'starts left of the screen');
      assert.ok(end.x - spec.size / 2 >= view.W, 'ends right of the screen');
    } else {
      assert.ok(start.x - spec.size / 2 >= view.W);
      assert.ok(end.x + spec.size / 2 <= 0);
    }
    assert.equal(start.done, false);
    assert.equal(crossingAt(spec, seconds - 0.01, view.W).done, false);
    assert.equal(end.done, true);
    assert.equal(crossingAt(spec, seconds + 5, view.W).done, true);
    assert.ok(Math.abs(seconds - (view.W + 2 * spec.size) / spec.speed) < 1e-9);
    // Monotonic in x: it never turns back.
    let last = start.x;
    for (let t = 0; t <= seconds; t += 0.05) {
      const p = crossingAt(spec, t, view.W);
      assert.ok(spec.dir > 0 ? p.x >= last - 1e-9 : p.x <= last + 1e-9);
      last = p.x;
    }
  }
});

test('crossingAt: the path, sampled every 10 ms, never meets a control', () => {
  for (let seed = 1; seed <= 80; seed++) {
    const spec = crossingSpec(c, 'orizzontale', view, rects, mulberry32(seed));
    const half = spec.size / 2;
    const seconds = crossingSeconds(spec, view.W);
    for (let t = 0; t <= seconds; t += 0.01) {
      const p = crossingAt(spec, t, view.W);
      for (const r of rects) {
        const meets = p.x + half > r.left && p.x - half < r.right && p.y + half > r.top && p.y - half < r.bottom;
        assert.ok(!meets, `seed ${seed}, t ${t.toFixed(2)}: the butterfly is on a control`);
      }
    }
  }
});

test('crossingAt: rotation is ±90° across, tilted by the wave; the wings beat; same seed, same path', () => {
  const spec = crossingSpec(c, 'orizzontale', view, rects, mulberry32(11));
  const flat = crossingAt({ ...spec, amp: 0 }, 1, view.W);
  assert.ok(Math.abs(flat.rotation - spec.dir * 90) < 1e-9);
  for (let t = 0; t < 8; t += 0.1) {
    const p = crossingAt(spec, t, view.W);
    assert.ok(Math.abs(p.rotation - spec.dir * 90) < 40, 'a gentle tilt');
    assert.ok(p.open >= c.flap.closed - 1e-9 && p.open <= 1 + 1e-9);
    assert.ok(Math.abs(p.y - spec.y0) <= c.waveAmpPx + 1e-9);
  }
  const opens = new Set();
  for (let t = 0; t < 1; t += 0.02) opens.add(crossingAt(spec, t, view.W).open.toFixed(3));
  assert.ok(opens.size > 10, 'the wings open and close');
  const again = crossingSpec(c, 'orizzontale', view, rects, mulberry32(11));
  assert.deepEqual(again, spec);
  for (const t of [0, 0.7, 3.3, 9]) assert.deepEqual(crossingAt(again, t, view.W), crossingAt(spec, t, view.W));
  assert.notDeepEqual(crossingSpec(c, 'orizzontale', view, rects, mulberry32(12)), spec);
});

test('planCrossing: one or two butterflies, the second after the stagger', () => {
  const counts = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const plan = planCrossing(c, 'orizzontale', view, rects, mulberry32(seed));
    counts.add(plan.length);
    assert.equal(plan[0].delayMs, 0);
    if (plan[1]) assert.ok(plan[1].delayMs >= c.staggerMs.min && plan[1].delayMs <= c.staggerMs.max);
  }
  assert.deepEqual([...counts].sort(), [1, 2]);
  assert.deepEqual(planCrossing(c, 'orizzontale', view, [{ left: 0, right: 1, top: 0, bottom: 900 }], mulberry32(1)), []);
});

test('the scheduler never starts butterflies while geckos are on the wall (D95)', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rng = mulberry32(seed);
    const s = createScheduler(muro.animali, { counts: { farfalle: 1, gechi: 2 }, rng, now: 0 });
    let active = null;
    let leavingSince = null;
    const kinds = new Set();
    for (let t = 0; t < 40 * 60_000; t += 250) {
      for (const a of s.update(t)) {
        if (a.type === 'start') {
          assert.equal(active, null, `seed ${seed}: ${a.kind} started at ${t} while ${active} was still on the wall`);
          active = a.kind;
          kinds.add(a.kind);
        } else if (a.type === 'leave') {
          assert.equal(a.kind, active);
          leavingSince = t;
        }
      }
      // The client reports "gone" a moment after the leave, as the gecko walks off.
      if (leavingSince !== null && t >= leavingSince + 1500) {
        active = null;
        leavingSince = null;
        s.gone(t);
      }
    }
    assert.ok(kinds.has('farfalle') && kinds.has('gechi'), `seed ${seed}: both kinds should show in 40 minutes`);
  }
});

test('the scheduler held while zoomed starts nothing and keeps the phase\'s remaining time', () => {
  const s = createScheduler(muro.animali, { counts: { farfalle: 1, gechi: 2 }, rng: mulberry32(5), now: 0 });
  s.hold(1000);
  assert.deepEqual(s.update(60_000), []);
  assert.equal(s.nextAt, Infinity);
  s.release(31_000);
  assert.ok(Number.isFinite(s.nextAt));
  assert.ok(s.nextAt >= 2500 + 30_000);
});
