import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lunghezza, semplifica, trovaTratti } from './tratti.mjs';

const W = 300;
const H = 200;
/** White paper with a dark area below a slanted border, and a speck. */
function foglio() {
  const d = Buffer.alloc(W * H * 3, 255);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nero = y > 60 + x * 0.2 || (x > 20 && x < 24 && y > 20 && y < 24);
      if (nero) d.fill(40, (y * W + x) * 3, (y * W + x) * 3 + 3);
    }
  }
  return d;
}

test('a border becomes one long stroke, along it; a speck is dropped', () => {
  const t = trovaTratti(foglio(), W, H, () => 3);
  assert.equal(t.length, 1);
  assert.ok(lunghezza(t[0].punti) > 270);
  for (let i = 0; i < t[0].punti.length; i += 2) assert.ok(Math.abs(t[0].punti[i + 1] - (60 + t[0].punti[i] * 0.2)) < 3);
});

test('the same picture gives the same strokes, each with its phase', () => {
  assert.deepEqual(trovaTratti(foglio(), W, H, () => 2), trovaTratti(foglio(), W, H, () => 2));
  assert.equal(trovaTratti(foglio(), W, H, () => 2)[0].fase, 2);
});

test('semplifica keeps the ends and the corners', () => {
  const p = [];
  for (let i = 0; i <= 50; i++) p.push(i, 0);
  for (let i = 1; i <= 50; i++) p.push(50, i);
  assert.deepEqual(semplifica(p), [0, 0, 50, 0, 50, 50]);
});
