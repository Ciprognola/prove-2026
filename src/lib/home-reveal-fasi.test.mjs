import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faseDelPunto, QUOTE_FASI } from './home-reveal-fasi.mjs';

const K = 3072 / 5504;

test('the roof comes first, then the walls, the windows and the surroundings', () => {
  assert.equal(faseDelPunto(63.6, 7.4, K), 0); // the gable's peak
  assert.equal(faseDelPunto(41.4, 50, K), 1); // the front corner
  assert.equal(faseDelPunto(51.5, 50, K), 2); // the shutters
  assert.equal(faseDelPunto(50, 90, K), 3); // the gate
  assert.equal(faseDelPunto(93, 40, K), 3); // the tree on the right
});

test('the phases share the whole drawing', () => {
  assert.equal(QUOTE_FASI.length, 4);
  assert.ok(Math.abs(QUOTE_FASI.reduce((s, q) => s + q, 0) - 1) < 1e-9);
});
