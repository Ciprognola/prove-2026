import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FERMA, freccia, momento, via } from './strisciata.mjs';

const da = { x: 70, y: 600 };
const a = { x: 55, y: 400 };

test('momento: unseen at both ends, the point always ahead of the tail', () => {
  assert.equal(momento(0).opacita, 0);
  assert.equal(momento(1).opacita, 0);
  for (let q = 0; q <= 1; q += 0.05) {
    const m = momento(q);
    assert.ok(m.punta >= m.coda, `q ${q}`);
    assert.ok(m.punta >= 0 && m.punta <= 1);
  }
  assert.equal(momento(0.75).punta, 1);
});

test('via: from the tile to the door', () => {
  const strada = via(da, a);
  assert.deepEqual([strada(0).x, strada(0).y], [70, 600]);
  assert.deepEqual([strada(1).x, strada(1).y], [55, 400]);
  assert.ok(strada(0).dy < 0);
});

test('freccia: a closed outline that points into the door, also when it has no length yet', () => {
  const strada = via(da, a);
  const f = freccia(strada, FERMA);
  assert.match(f.d, /^M[\d. L-]+Z$/);
  assert.ok(f.punta.y < f.coda.y);
  assert.doesNotMatch(freccia(strada, momento(0)).d, /NaN/);
});
