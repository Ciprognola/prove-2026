import assert from 'node:assert/strict';
import { test } from 'node:test';
import { etichettaPulsante, righeCarrello, titoloDaSlug, totaleCarrello } from './carrello.mjs';

const catalogo = [
  { slug: 'maiko', numero: 13, titolo: 'Maiko', prezzo_eur: 200 },
  { slug: 'everest', numero: 3, titolo: 'Everest', prezzo_eur: 150.5 },
  { slug: 'nascosto', numero: 7, titolo: 'Nascosto', prezzo_eur: null },
];

test('righeCarrello: catalogue rows in numero order, the rest as mancanti', () => {
  const { righe, mancanti } = righeCarrello(['maiko', 'venduto', 'everest', 'rimosso'], catalogo);
  assert.deepEqual(righe.map((r) => r.slug), ['everest', 'maiko']);
  assert.deepEqual(mancanti, ['venduto', 'rimosso']);
});

test('righeCarrello: duplicates count once, empty cart gives nothing', () => {
  assert.deepEqual(righeCarrello(['maiko', 'maiko'], catalogo).righe.length, 1);
  assert.deepEqual(righeCarrello([], catalogo), { righe: [], mancanti: [] });
  assert.deepEqual(righeCarrello(['x'], []), { righe: [], mancanti: ['x'] });
});

test('totaleCarrello: the sum when every price is shown, else null', () => {
  assert.equal(totaleCarrello([catalogo[0], catalogo[1]]), 350.5);
  assert.equal(totaleCarrello([catalogo[0], catalogo[2]]), null);
  assert.equal(totaleCarrello([]), null);
  assert.equal(totaleCarrello([{ prezzo_eur: 0.1 }, { prezzo_eur: 0.2 }]), 0.3);
});

test('etichettaPulsante: singular for one, plural with the count otherwise', () => {
  const testi = { uno: 'Carrello, 1 quadro', molti: 'Carrello, {n} quadri' };
  assert.equal(etichettaPulsante(1, testi), 'Carrello, 1 quadro');
  assert.equal(etichettaPulsante(2, testi), 'Carrello, 2 quadri');
  assert.equal(etichettaPulsante(12, testi), 'Carrello, 12 quadri');
});

test('titoloDaSlug', () => {
  assert.equal(titoloDaSlug('lago-di-braies'), 'Lago di braies');
  assert.equal(titoloDaSlug('maiko'), 'Maiko');
});
