import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importoScontato, scontoLetto } from './sconti-prezzo.mjs';

test('the stored amounts as numbers, to the cent; no row, no discount', () => {
  const sconto = scontoLetto({ tipi: ['quadri'], percento: 5, prezzo_eur: '133.33', sconto_eur: '6.67' });
  assert.deepEqual(sconto, { tipi: ['quadri'], percento: 5, prezzo_eur: 133.33, sconto_eur: 6.67, totale_eur: 126.66 });
  assert.equal(scontoLetto(null), null);
  assert.equal(scontoLetto(undefined), null);
});

test('an amount is the discounted price or one of its own', () => {
  const sconto = scontoLetto({ tipi: ['quadri'], percento: 15, prezzo_eur: 150, sconto_eur: 22.5 });
  assert.equal(importoScontato(sconto, '127.50'), true);
  assert.equal(importoScontato(sconto, 120), false);
  assert.equal(importoScontato(sconto, null), false);
  assert.equal(importoScontato(null, 127.5), false);
});
