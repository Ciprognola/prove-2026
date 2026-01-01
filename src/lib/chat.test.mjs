import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attesa, daQuando, dopoValido, unisci } from './chat.mjs';

const riga = (id, minuto) => ({ id, data: `2026-12-23T10:${String(minuto).padStart(2, '0')}:00.123456+00:00` });

test('each line is there once, the oldest first, also when they come out of order', () => {
  const { righe, arrivate } = unisci([riga('a', 1), riga('c', 3)], [riga('c', 3), riga('b', 2)]);
  assert.deepEqual(righe.map((r) => r.id), ['a', 'b', 'c']);
  assert.deepEqual(arrivate.map((r) => r.id), ['b']);
  const uguali = [riga('a', 1)];
  assert.equal(unisci(uguali, [riga('a', 1)]).righe, uguali, 'nothing new changes nothing');
});

test('it asks from a little before the last line, and for everything the first time', () => {
  assert.equal(daQuando([]), null);
  assert.equal(daQuando([riga('a', 1), riga('b', 2)]), '2026-12-23T10:01:50.123Z');
  assert.ok(dopoValido(daQuando([riga('a', 1)])));
  for (const no of ['', 'ieri', '2026-12-23', "2026-12-23T10:00:00Z' or 1=1", 5, null]) assert.equal(dopoValido(no), false);
});

test('the longer nothing happens, the less it asks', () => {
  const minuto = 60_000;
  assert.deepEqual([0, 3 * minuto, 60 * minuto].map(attesa), [4000, 10_000, 30_000]);
});
