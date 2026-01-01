import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mezzaCarta, regaloDelQuadro, strappo } from './regalo.mjs';

test('the tear goes from top to bottom near the middle, the same for the same seed', () => {
  const bordo = strappo(3);
  assert.deepEqual(bordo, strappo(3));
  assert.deepEqual([bordo[0][1], bordo.at(-1)[1]], [0, 100]);
  assert.ok(bordo.every(([x]) => x > 45 && x < 55));
  const punti = bordo.map(([x, y]) => `${x}% ${y}%`).join(', ');
  for (const lato of ['sinistra', 'destra']) assert.ok(mezzaCarta(lato, bordo).includes(punti));
});

test('a saved painting has a parcel only when its own commission is paid and not unwrapped', () => {
  const record = { stato: 'inviato', richiesta: 'b1', utente: 'anna' };
  const r = { id: 'k1', tipo: 'commissione', id_browser: 'b1', regalo: 'chiuso' };
  assert.equal(regaloDelQuadro(record, [{ ...r, id_browser: 'b0' }, r], 'anna'), r);
  assert.equal(regaloDelQuadro({ ...record, utente: undefined }, [r], 'anna'), r);
  for (const [rec, righe, chi] of [[null, [r], 'anna'], [{ ...record, stato: 'bozza' }, [r], 'anna'], [{ ...record, richiesta: undefined }, [{ ...r, id_browser: undefined }], 'anna'], [record, [r], 'bruno'], [record, [r], null], [record, [{ ...r, regalo: 'aperto' }], 'anna'], [record, [{ ...r, regalo: null }], 'anna'], [record, null, 'anna']]) assert.equal(regaloDelQuadro(rec, righe, chi), null);
});
