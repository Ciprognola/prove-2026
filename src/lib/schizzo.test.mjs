import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avanzamento, curva, macchie, preparaTratti, pressione } from './schizzo.mjs';

const POSTO = { x: 0, y: 0, width: 1000, height: 500 };
const OPZIONI = { larghezza: 1000, altezza: 500, secondi: 4, quote: [0.5, 0.2, 0.3], centro: { x: 0.5, y: 0.5 } };
const dati = (...tratti) => ({ w: 1000, h: 500, tratti });

test('curva keeps the ends and puts points close together', () => {
  const p = curva([0, 0, 100, 0, 100, 100]);
  assert.deepEqual([p[0], p[1], p.at(-2), p.at(-1)], [0, 0, 100, 100]);
  for (let i = 2; i < p.length; i += 2) assert.ok(Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) < 9);
});

test('strokes start phase after phase, and end in time', () => {
  const t = preparaTratti(dati([2, 100, 400, 300, 400], [0, 50, 50, 900, 50], [0, 50, 90, 300, 90], [2, 520, 260, 700, 260]), POSTO, OPZIONI);
  assert.deepEqual(t.map(({ punti }) => Math.round(punti[1])), [50, 90, 260, 400]); // longest first, then from the centre outwards
  assert.equal(t[0].da, 0);
  for (const { da, durata } of t) assert.ok(da + durata <= 4 + 1e-9);
});

test('with many strokes several are drawn at once', () => {
  const t = preparaTratti(dati(...Array.from({ length: 40 }, (_, i) => [0, 100, 10 * i + 20, 400, 10 * i + 20])), POSTO, OPZIONI);
  for (let i = 1; i < t.length; i++) assert.ok(t[i].da < t[i - 1].da + t[i - 1].durata);
});

test('a stroke goes from the left, or from the top when it is upright', () => {
  const [a, b] = preparaTratti(dati([0, 900, 50, 100, 60], [0, 500, 400, 510, 100]), POSTO, OPZIONI);
  assert.ok(a.punti[0] < a.punti.at(-2));
  assert.ok(b.punti[1] < b.punti.at(-1));
});

test('what is off the screen is left out, and a stroke is cut at its edge', () => {
  const t = preparaTratti(dati([0, 0, 100, 1000, 100], [0, 700, 200, 900, 200]), POSTO, { ...OPZIONI, larghezza: 400 });
  assert.equal(t.length, 1);
  assert.ok(Math.max(...t[0].punti.filter((_, i) => i % 2 === 0)) <= 412);
});

test('the pencil sets off and stops gently, and presses less at both ends', () => {
  const t = { da: 1, durata: 1 };
  assert.deepEqual([0.5, 1, 1.5, 2, 3].map((s) => avanzamento(t, s)), [0, 0, 0.5, 1, 1]);
  assert.ok(avanzamento(t, 1.1) < 0.1);
  assert.ok(pressione(0) < 0.5 && pressione(1) < 0.5 && pressione(0.5) === 1);
});

test('the colour starts near the house and is the same every time', () => {
  const m = macchie(5, 412, 839, { x: 0.5, y: 0.3 });
  assert.deepEqual(m, macchie(5, 412, 839, { x: 0.5, y: 0.3 }));
  const primo = m.reduce((a, b) => (b.da < a.da ? b : a));
  assert.ok(Math.hypot(primo.x - 0.5, primo.y - 0.3) < 0.35);
  for (const { da } of m) assert.ok(da >= 0 && da <= 0.5);
});
