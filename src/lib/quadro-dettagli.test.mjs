import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProporzioni, misureMostrate } from './quadro-dettagli.mjs';

// The nine paintings of the PM's table (D105): stated L × A cm, photo px.
const NINE = [
  ['02 battito', { larghezza: 15, altezza: 20 }, 1080, 807],
  ['06 cagnolino', { larghezza: 20, altezza: 15 }, 1440, 1920],
  ['09 quiete', { larghezza: 70, altezza: 60 }, 1671, 1970],
  ['13 maiko', { larghezza: 70, altezza: 60 }, 1730, 2018],
  ['14 neve', { larghezza: 40, altezza: 50 }, 2048, 1656],
  ['08 musa', { larghezza: 80, altezza: 60 }, 1440, 974],
  ['11 danzatrici', { larghezza: 100, altezza: 80 }, 1440, 1003],
  ['16 parigi', { larghezza: 32, altezza: 38 }, 1637, 2048],
  ['19 strada', { larghezza: 50, altezza: 70 }, 1612, 2015],
];

test('misureMostrate: the photo sets the shape, the stated long side the scale', () => {
  for (const [name, d, w, h] of NINE) {
    const m = misureMostrate(d, w / h);
    assert.ok(Math.abs(m.w / m.h - w / h) < 1e-9, `${name}: shown in the photo's proportions`);
    assert.ok(Math.abs(Math.max(m.w, m.h) - Math.max(d.larghezza, d.altezza)) < 1e-9, `${name}: stated long side`);
    assert.equal(m.w >= m.h, w >= h, `${name}: the photo's orientation`);
  }
  const m = misureMostrate({ larghezza: 15, altezza: 20 }, 1080 / 807);
  assert.ok(Math.abs(m.w - 20) < 1e-9 && Math.abs(m.h - (20 * 807) / 1080) < 1e-9);
});

test('misureMostrate: tondo, missing size, square photo', () => {
  assert.deepEqual(misureMostrate({ larghezza: 50, altezza: 50 }, 1, 'tondo'), { w: 50, h: 50 });
  assert.deepEqual(misureMostrate(undefined, 1.3, 'tondo'), { w: 60, h: 60 });
  assert.deepEqual(misureMostrate(undefined, 2), { w: 60, h: 30 });
  assert.deepEqual(misureMostrate(undefined, 0.5), { w: 30, h: 60 });
  assert.deepEqual(misureMostrate({ larghezza: 40, altezza: 30 }, 1), { w: 40, h: 40 });
  assert.deepEqual(misureMostrate(undefined, 0), { w: 60, h: 60 });
});

test('checkProporzioni: ok, invertite, diverse, tondo', () => {
  assert.deepEqual(checkProporzioni({ larghezza: 20, altezza: 15 }, 1080, 807), { kind: 'ok' });
  assert.deepEqual(checkProporzioni({ larghezza: 15, altezza: 20 }, 1080, 807), { kind: 'invertite', dimensioni_cm: { larghezza: 20, altezza: 15 } });
  const d = checkProporzioni({ larghezza: 80, altezza: 60 }, 1440, 974);
  assert.equal(d.kind, 'diverse');
  assert.ok(Math.abs(d.fotoAspect - 1440 / 974) < 1e-9 && Math.abs(d.misureAspect - 80 / 60) < 1e-9);
  assert.equal(checkProporzioni({ larghezza: 50, altezza: 20 }, 100, 100, 0.03, 'tondo').kind, 'ok');
  assert.equal(checkProporzioni(undefined, 100, 100).kind, 'ok');
  // exactly the five swapped and the four others of the table
  const kinds = NINE.map(([, dd, w, h]) => checkProporzioni(dd, w, h).kind);
  assert.deepEqual(kinds, ['invertite', 'invertite', 'invertite', 'invertite', 'invertite', 'diverse', 'diverse', 'diverse', 'diverse']);
  // a square-ish stated size on a square photo is silent
  assert.equal(checkProporzioni({ larghezza: 30, altezza: 30 }, 500, 500).kind, 'ok');
});
