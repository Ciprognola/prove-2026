import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EASINGS } from './corridoio-geometry.mjs';
import { coverZoom, crossfadeOpacity, focalPx, insideConvex, phase, projectPoint, projectRect, turnFrame, validateTurn } from './turn.mjs';

const scena = JSON.parse(readFileSync(new URL('../data/corridoio-scena.json', import.meta.url), 'utf8'));
const uscite = JSON.parse(readFileSync(new URL('../data/ingresso-uscite.json', import.meta.url), 'utf8'));
const turn = scena.turn;
const quadri = uscite.find((u) => u.turn);

/** The turn's scene at a viewport, laid out like the hall and the corridor pages. */
function sceneAt(W, H, hintH, orientation) {
  const sceneH = H - hintH;
  let hallImage;
  if (orientation === 'orizzontale') {
    const A = 5504 / 3072;
    const w = Math.min(W, sceneH * A);
    const h = w / A;
    hallImage = { left: (W - w) / 2, top: hintH + (sceneH - h) / 2, width: w, height: h };
  } else {
    const A = 3072 / 5504;
    const h = Math.max(sceneH, W / A);
    const w = h * A;
    hallImage = { left: (W - w) / 2, top: hintH + (sceneH - h), width: w, height: h };
  }
  const viewport = { left: 0, top: 0, width: W, height: H };
  return {
    viewport,
    hallImage,
    doorway: quadri.frames[orientation],
  };
}

const VIEWPORTS = [
  [1440, 745, 38, 'orizzontale'],
  [1280, 640, 38, 'orizzontale'],
  [1920, 980, 38, 'orizzontale'],
  [390, 700, 38, 'verticale'],
  [360, 650, 38, 'verticale'],
  [768, 900, 38, 'verticale'],
];
const STEPS = Array.from({ length: 101 }, (_, i) => i / 100);
const corners = ({ left, top, width, height }) => [
  [left, top],
  [left + width, top],
  [left + width, top + height],
  [left, top + height],
];

test('the shipped turn config is valid; bad values are reported', () => {
  assert.deepEqual(validateTurn(turn), []);
  const bad = structuredClone(turn);
  bad.hall.dolly = 1.2;
  bad.hall.yaw = [0.5, 0.2];
  bad.easing = 'bounce';
  bad.crossfade.durationMs = bad.durationMs;
  const errors = validateTurn(bad);
  assert.ok(errors.some((e) => e.includes('hall.dolly')));
  assert.ok(errors.some((e) => e.includes('hall.yaw')));
  assert.ok(errors.some((e) => e.includes('easing')));
  assert.ok(errors.some((e) => e.includes('crossfade must end')));
  assert.ok(validateTurn({ ...turn, crossfade: undefined }).some((e) => e.includes('crossfade.startMs')));
});

test('D52: the crossfade is the last zoom-in segment, from the end of the rotation to the end of the turn', () => {
  const { startMs, durationMs } = turn.crossfade;
  // The rotation ends at hall.yaw[1] of the eased progress; from there on the
  // camera only steps forward. The crossfade starts there and ends with the turn.
  const pAtStart = EASINGS[turn.easing](startMs / turn.durationMs);
  assert.ok(Math.abs(pAtStart - turn.hall.yaw[1]) < 1e-3, `crossfade starts as the rotation ends (p=${pAtStart})`);
  assert.equal(startMs + durationMs, turn.durationMs);
  assert.ok(turn.hall.move[1] === 1, 'the hall is still zooming in during the crossfade');
});

test('crossfadeOpacity: 0 up to the start, linear, 1 at the end', () => {
  const { startMs, durationMs } = turn.crossfade;
  assert.equal(crossfadeOpacity(0, turn), 0);
  assert.equal(crossfadeOpacity(startMs, turn), 0);
  assert.ok(Math.abs(crossfadeOpacity(startMs + durationMs / 2, turn) - 0.5) < 1e-12);
  assert.equal(crossfadeOpacity(startMs + durationMs, turn), 1);
  assert.equal(crossfadeOpacity(turn.durationMs + 500, turn), 1);
  let last = 0;
  for (let t = 0; t <= turn.durationMs; t += 10) {
    const a = crossfadeOpacity(t, turn);
    assert.ok(a >= last, 'never goes back');
    if (t < startMs) assert.equal(a, 0, `no corridor before the crossfade (t=${t})`);
    last = a;
  }
});

test('projectPoint: identity at rest; a yaw is the rotation homography', () => {
  const k = { cx: 500, cy: 300, f: 800 };
  assert.deepEqual(projectPoint(k, [123, 456]), [123, 456]);
  // A point straight ahead of a camera turned left by θ appears at f·tan(θ) to the right.
  const theta = 0.3;
  const [x, y] = projectPoint(k, [500, 300], { yaw: theta });
  assert.ok(Math.abs(x - (500 + 800 * Math.tan(theta))) < 1e-9);
  assert.ok(Math.abs(y - 300) < 1e-9);
  // Turning left, then back right by the same angle, is the identity.
  const turned = projectPoint(k, [200, 100], { yaw: theta });
  const back = projectPoint({ ...k, cx: k.cx, cy: k.cy }, turned, { yaw: -theta });
  assert.ok(Math.abs(back[0] - 200) < 1e-6 && Math.abs(back[1] - 100) < 1e-6);
  // Behind the camera.
  assert.equal(projectPoint(k, [-5000, 300], { yaw: -1.4 }), null);
});

test('coverZoom covers the rect', () => {
  const quad = [[100, 100], [300, 100], [300, 300], [100, 300]];
  const z = coverZoom(quad, [200, 200], { left: 0, top: 0, width: 400, height: 400 });
  assert.ok(Math.abs(z - 2) < 1e-9);
  assert.equal(coverZoom(quad, [200, 200], { left: 150, top: 150, width: 100, height: 100 }), 1);
});

test('phase is clamped and eased', () => {
  assert.equal(phase(0.1, [0.2, 0.6]), 0);
  assert.equal(phase(0.7, [0.2, 0.6]), 1);
  assert.ok(Math.abs(phase(0.4, [0.2, 0.6]) - 0.5) < 1e-12);
});

test('the turn starts on the hall exactly; the labels fade early', () => {
  for (const [W, H, hint, orientation] of VIEWPORTS) {
    const scene = sceneAt(W, H, hint, orientation);
    const start = turnFrame(0, turn, scene);
    projectRect(start.hall.intrinsics, scene.viewport, start.hall.pose).forEach((c, i) => {
      assert.ok(Math.hypot(c[0] - corners(scene.viewport)[i][0], c[1] - corners(scene.viewport)[i][1]) < 1e-9);
    });
    assert.equal(start.hall.labels, 1);
    assert.equal(turnFrame(turn.hall.labels[1], turn, scene).hall.labels, 0);
  }
});

test('the hall turns left (content moves right) towards the doorway and steps into it', () => {
  for (const [W, H, hint, orientation] of VIEWPORTS) {
    const scene = sceneAt(W, H, hint, orientation);
    let lastYaw = 0;
    let lastZoom = 1;
    for (const p of STEPS) {
      const { hall } = turnFrame(p, turn, scene);
      assert.ok(hall.pose.yaw >= lastYaw - 1e-12, 'the turn never goes back');
      assert.ok(hall.pose.zoom >= lastZoom - 1e-9, `the step never goes back (${W}×${H} p=${p})`);
      lastYaw = hall.pose.yaw;
      lastZoom = hall.pose.zoom;
    }
    assert.ok(lastYaw > 0.1, 'it really turns left');
  }
});

test('the hall covers the screen in every frame, crossfade included', () => {
  for (const [W, H, hint, orientation] of VIEWPORTS) {
    const scene = sceneAt(W, H, hint, orientation);
    for (const p of STEPS) {
      const fr = turnFrame(p, turn, scene);
      const hall = projectRect(fr.hall.intrinsics, scene.viewport, fr.hall.pose);
      assert.ok(hall, `${W}×${H} p=${p}: hall drawable`);
      assert.ok(corners(scene.viewport).every((c) => insideConvex(hall, c)), `${W}×${H} p=${p}: hall covers the screen`);
    }
  }
});

test('focalPx matches the horizontal field of view', () => {
  assert.ok(Math.abs(focalPx(1000, 90) - 500) < 1e-9);
});
