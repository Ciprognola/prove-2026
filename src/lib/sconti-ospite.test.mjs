import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daPrendere, fattiOspite, statoOspite } from './sconti-ospite.mjs';

const quadri = Array.from({ length: 12 }, (_, i) => `q${i}`);
const pubblicati = { quadri, pagine: ['uno', 'due'] };
const liste = { visti: quadri.slice(0, 10), diario: ['uno', 'due'] };

test('what a guest earned waits for an email, once', () => {
  const da = (campi) => daPrendere({ liste, di: null, presi: [], ...campi }, pubblicati);
  assert.deepEqual(da(), ['quadri', 'diario']);
  assert.deepEqual(da({ liste: { visti: quadri.slice(0, 9), diario: ['uno'] } }), []);
  assert.deepEqual(da({ liste: { visti: [...quadri.slice(0, 9), 'non-pubblicato'], diario: ['uno', 'due'] } }), ['diario']);
  assert.deepEqual(da({ presi: ['diario'] }), ['quadri']);
  // Left here by an account that signed out: that account has it already.
  assert.deepEqual(da({ di: { utente: 'x', ...liste } }), []);
  assert.deepEqual(da({ di: { utente: 'x', visti: [], diario: ['uno'] } }), ['quadri', 'diario']);
  assert.deepEqual(daPrendere({ liste, di: null, presi: [] }, { quadri: [], pagine: [] }), []);
});

test('the stars of a guest: what waits and what was taken, until someone signs in here', () => {
  assert.deepEqual(fattiOspite({ attesi: ['diario'], di: null, presi: ['newsletter'] }), ['newsletter', 'diario']);
  assert.deepEqual(fattiOspite({ attesi: ['diario'], di: null, presi: ['diario'] }), ['diario']);
  assert.deepEqual(fattiOspite({ attesi: ['diario'], di: { utente: 'x' }, presi: ['newsletter', 'quadri'] }), ['diario']);
});

test('an unreadable memory is an empty one', () => {
  for (const testo of [null, '', '{', 'null', '{"presi":1}']) assert.deepEqual(statoOspite(testo), { presi: [], offerti: [] });
  assert.deepEqual(statoOspite('{"presi":["diario"],"offerti":["diario"]}'), { presi: ['diario'], offerti: ['diario'] });
});
