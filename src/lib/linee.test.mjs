import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inchiostroDaPixel, misuraCampo, trovaLinee } from './linee.mjs';

const W = 120;
const H = 80;
/** A white sheet with two horizontal lines, a vertical one and a dot. */
function foglio() {
  const ink = new Float32Array(W * H);
  for (let x = 10; x < 110; x++) ink[20 * W + x] = ink[60 * W + x] = 1;
  for (let y = 5; y < 75; y++) ink[y * W + 60] = 1;
  ink[40 * W + 20] = 1;
  return ink;
}
/** The cells the strokes cover when all are drawn. */
function coperte({ linee, spessore }, w, h) {
  const out = new Uint8Array(w * h);
  const r = spessore / 2;
  for (const { punti } of linee) {
    for (let i = 0; i < punti.length; i += 2) {
      for (let y = Math.max(0, Math.ceil(punti[i + 1] - r)); y <= Math.min(h - 1, punti[i + 1] + r); y++) {
        for (let x = Math.max(0, Math.ceil(punti[i] - r)); x <= Math.min(w - 1, punti[i] + r); x++) {
          if ((x - punti[i]) ** 2 + (y - punti[i + 1]) ** 2 <= r * r) out[y * w + x] = 1;
        }
      }
    }
  }
  return out;
}

test('the same picture and seed give the same lines; another seed another order', () => {
  assert.deepEqual(trovaLinee(foglio(), W, H, { seme: 7 }), trovaLinee(foglio(), W, H, { seme: 7 }));
  assert.notDeepEqual(trovaLinee(foglio(), W, H, { seme: 7 }), trovaLinee(foglio(), W, H, { seme: 8 }));
});

test('tratto: every inked cell is drawn, the empty paper is left alone, and lines follow the drawing', () => {
  const ink = foglio();
  const trovate = trovaLinee(ink, W, H, { modo: 'tratto', seme: 3 });
  const viste = coperte(trovate, W, H);
  ink.forEach((v, i) => v > 0 && assert.ok(viste[i], `cell ${i % W},${Math.floor(i / W)}`));
  assert.ok(viste.reduce((s, v) => s + v, 0) < W * H * 0.25);
  assert.ok(Math.max(...trovate.linee.map((l) => l.punti.length / 2)) > 30);
});

test('pittura: the strokes cover the whole picture, flat areas too', () => {
  const viste = coperte(trovaLinee(foglio(), W, H, { modo: 'pittura', seme: 3 }), W, H);
  assert.ok(viste.every((v) => v === 1));
});

test('an empty sheet has no lines to follow', () => {
  assert.equal(trovaLinee(new Float32Array(W * H), W, H, { modo: 'tratto' }).linee.length, 0);
});

test('lines start in time order, end within the drawing, and do not sweep from one side', () => {
  const { linee } = trovaLinee(foglio(), W, H, { modo: 'pittura', seme: 5 });
  linee.forEach((l, i) => {
    assert.ok(l.da >= 0 && l.da < l.a && l.a <= 1 + 1e-9);
    if (i > 0) assert.ok(l.da >= linee[i - 1].da);
  });
  const mediaX = (parte) => parte.reduce((s, l) => s + l.punti[0], 0) / parte.length;
  const meta = Math.floor(linee.length / 2);
  assert.ok(Math.abs(mediaX(linee.slice(0, meta)) - mediaX(linee.slice(meta))) < W / 4);
});

test('ink is measured from the lightest tone; the small copy keeps the shape and never grows', () => {
  const ink = inchiostroDaPixel(new Uint8ClampedArray([240, 240, 240, 255, 0, 0, 0, 255]));
  assert.equal(ink[0], 0);
  assert.ok(ink[1] > 0.9);
  assert.deepEqual(misuraCampo(2100, 1050), { w: 420, h: 210 });
  assert.deepEqual(misuraCampo(100, 50), { w: 100, h: 50 });
});
