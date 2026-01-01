import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWalkController, crossfadeWeight, stepsWalkState, walkState } from './corridoio-walk.mjs';
import { applyHomography, quadMatrix3d, squareToQuad } from './homography.mjs';

function manualRunner() {
  const pending = [];
  return {
    run: (from, to, done) => pending.push({ from, to, done }),
    finish: () => pending.shift().done(),
    pending,
  };
}

test('controller: → from painting 1, no ← on painting 1, no → on the last', () => {
  const r = manualRunner();
  const c = createWalkController({ count: 3, run: r.run });
  assert.equal(c.hasPrevious, false);
  assert.equal(c.go(-1), false);
  assert.equal(c.go(1), true);
  r.finish();
  assert.equal(c.go(1), true);
  r.finish();
  assert.equal(c.index, 2);
  assert.equal(c.hasNext, false);
  assert.equal(c.go(1), false);
  assert.equal(r.pending.length, 0);
});

test('controller: presses during a walk are ignored, not queued', () => {
  const r = manualRunner();
  const changes = [];
  const c = createWalkController({ count: 8, index: 2, run: r.run, onChange: (s) => changes.push(s) });
  assert.equal(c.go(1), true);
  assert.equal(c.busy, true);
  for (let i = 0; i < 5; i++) {
    assert.equal(c.go(1), false);
    assert.equal(c.go(-1), false);
  }
  assert.equal(r.pending.length, 1);
  r.finish();
  assert.equal(c.index, 3);
  assert.equal(c.busy, false);
  assert.equal(r.pending.length, 0); // nothing queued
  assert.deepEqual(changes, [{ index: 2, busy: true }, { index: 3, busy: false }]);
});

test('controller: done() called twice only lands once; bad directions refused', () => {
  const r = manualRunner();
  const c = createWalkController({ count: 4, run: r.run });
  c.go(1);
  const { done } = r.pending[0];
  done();
  done();
  assert.equal(c.index, 1);
  assert.equal(c.go(2), false);
  assert.equal(c.go(0), false);
});

test('walkState: starts at the old resting view and ends exactly at the new one', () => {
  const start = walkState(0, -330, -110, 0.3, 0.75);
  assert.deepEqual(start, { cameraZ: -330, camA: 0, camB: -220, mix: 0 });
  const end = walkState(1, -330, -110, 0.3, 0.75);
  assert.deepEqual(end, { cameraZ: -110, camA: 220, camB: 0, mix: 1 });
  const back = walkState(1, -110, -330, 0.3, 0.75);
  assert.ok(back.camB === 0);
  assert.equal(back.mix, 1);
  // Both background layers always move with the camera.
  for (const p of [0.1, 0.5, 0.9]) {
    const s = walkState(p, 0, 220, 0.3, 0.75);
    assert.equal(s.camA - s.camB, 220);
  }
});

test('crossfadeWeight is a smoothstep between start and end', () => {
  assert.equal(crossfadeWeight(0.2, 0.3, 0.7), 0);
  assert.ok(Math.abs(crossfadeWeight(0.5, 0.3, 0.7) - 0.5) < 1e-12);
  assert.equal(crossfadeWeight(0.8, 0.3, 0.7), 1);
});

test('homography maps the square corners onto the quad', () => {
  const quad = [[10, 20], [200, 40], [190, 160], [15, 230]];
  const m = squareToQuad(quad);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => applyHomography(m, u, v));
  corners.forEach(([x, y], i) => {
    assert.ok(Math.abs(x - quad[i][0]) < 1e-9 && Math.abs(y - quad[i][1]) < 1e-9);
  });
  // Affine quad (parallelogram) has no perspective terms.
  const affine = squareToQuad([[0, 0], [10, 0], [12, 5], [2, 5]]);
  assert.equal(affine.g, 0);
  assert.equal(affine.h, 0);
});

test('quadMatrix3d scales by the element size', () => {
  assert.equal(quadMatrix3d(100, 50, [[0, 0], [100, 0], [100, 50], [0, 50]]), 'matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)');
});

test('a walk over 2 positions (0.3-T9): continuous camera, the one-step background twice, never further', () => {
  const step = 220;
  const [a, b] = [0.4, 0.85];
  // One position is exactly the ← / → walk.
  for (const p of [0, 0.3, 0.5, 0.9, 1]) assert.deepEqual(stepsWalkState(p, 0, step, 1, a, b), walkState(p, 0, step, a, b));
  let prevZ = 0;
  let maxShift = 0;
  for (let i = 0; i <= 1000; i++) {
    const p = i / 1000;
    const s = stepsWalkState(p, 0, -2 * step, 2, a, b);
    assert.ok(Math.abs(s.cameraZ - p * -2 * step) < 1e-9, 'the camera moves continuously over both positions');
    assert.ok(Math.abs(s.cameraZ - prevZ) <= 2 * step / 1000 + 1e-9);
    prevZ = s.cameraZ;
    // Each layer is never shifted further than in a single step's walk.
    maxShift = Math.max(maxShift, Math.abs(s.camA) * (1 - s.mix), Math.abs(s.camB) * s.mix);
  }
  const single = Math.max(...Array.from({ length: 1001 }, (_, i) => {
    const s = walkState(i / 1000, 0, -step, a, b);
    return Math.max(Math.abs(s.camA) * (1 - s.mix), Math.abs(s.camB) * s.mix);
  }));
  assert.ok(maxShift <= single + 1e-9);
  // At the half-way point both descriptions are the untouched frame.
  const before = stepsWalkState(0.5 - 1e-12, 0, -2 * step, 2, a, b);
  const after = stepsWalkState(0.5, 0, -2 * step, 2, a, b);
  assert.ok(before.mix > 0.999 && Math.abs(before.camB) < 1e-6);
  assert.ok(after.mix === 0 && Math.abs(after.camA) < 1e-9);
  assert.equal(stepsWalkState(1, 0, -2 * step, 2, a, b).mix, 1);
  assert.equal(Math.abs(stepsWalkState(1, 0, -2 * step, 2, a, b).camB), 0);
});
