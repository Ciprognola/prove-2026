import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentoLibero, progressi, scontoPrevisto } from './sconti.mjs';

const sconti = (...stati) => stati.map((stato, i) => ({ tipo: ['quadri', 'newsletter', 'diario'][i], percento: 5, stato }));

test('progress: published things only, once each, never past the end', () => {
  const quadri = Array.from({ length: 12 }, (_, i) => `q${i}`);
  const liste = { visti: [...quadri, 'q0', 'tolto'], diario: ['uno', 'uno', 'tolta'] };
  assert.deepEqual(progressi(liste, { quadri, pagine: ['uno', 'due'] }), { quadri: { fatti: 10, su: 10 }, diario: { fatti: 1, su: 2 } });
  assert.deepEqual(progressi(null, { quadri: ['a'], pagine: [] }), { quadri: { fatti: 0, su: 1 }, diario: { fatti: 0, su: 0 } });
});

test('only the free ones count, on the most expensive painting', () => {
  assert.equal(percentoLibero(sconti('libero', 'usato', 'libero')), 10);
  const carrello = [{ slug: 'a', prezzo_eur: 130 }, { slug: 'b', prezzo_eur: 130 }, { slug: 'c', prezzo_eur: null }];
  assert.deepEqual(scontoPrevisto(carrello, sconti('libero', 'libero', 'libero')), { slug: 'a', percento: 15, sconto_eur: 19.5, totale_eur: 110.5 });
  assert.equal(scontoPrevisto(carrello, sconti('bloccato', 'impegnato', 'usato')), null);
  assert.equal(scontoPrevisto([{ slug: 'c', prezzo_eur: null }], sconti('libero')), null);
});
