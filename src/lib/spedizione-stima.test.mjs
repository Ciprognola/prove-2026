import { test } from 'node:test';
import assert from 'node:assert/strict';
import tabella from '../data/spedizione-costi.json' with { type: 'json' };
import { PAESI } from './indirizzo.mjs';
import { stimaSpedizione } from './spedizione-stima.mjs';

const stima = (paese, larghezzaCm, altezzaCm) => stimaSpedizione({ paese, larghezzaCm, altezzaCm }, tabella);

test('the price follows the size, the weight it makes and the country', () => {
  assert.deepEqual(stima('IT', 15, 15), { costo_eur: 12, kg: 2, lati: [25, 25, 10] });
  assert.deepEqual(stima('IT', 70, 50), { costo_eur: 19, kg: 10, lati: [80, 60, 10] });
  assert.deepEqual(stima('DE', 100, 80), { costo_eur: 50, kg: 20, lati: [110, 90, 10] });
  assert.ok(stima('CH', 100, 80).costo_eur > stima('DE', 100, 80).costo_eur);
  // Over the last weight each kg more is paid.
  assert.deepEqual(stima('IT', 190, 90), { costo_eur: 50, kg: 40, lati: [200, 100, 10] });
});

test('without a size or outside Europe there is no estimate', () => {
  for (const senza of [stima('US', 50, 50), stima(null, 50, 50), stima('IT', undefined, 50), stima('IT', 0, 50)]) assert.equal(senza, null);
});

test('every country she ships to is in one zone, with a price for each weight that never goes down', () => {
  const zone = Object.values(tabella.zone);
  assert.deepEqual(zone.flatMap((z) => z.paesi).sort(), [...PAESI].sort());
  for (const { prezzi } of zone) {
    assert.equal(prezzi.length, tabella.fasceKg.length);
    assert.deepEqual(prezzi, [...prezzi].sort((a, b) => a - b));
  }
});
