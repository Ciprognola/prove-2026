import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importoScontato, prezzoScontato, regaloPossibile, scontoLetto } from './sconti-prezzo.mjs';

test('the stored amounts as numbers, to the cent; no row, no discount', () => {
  const sconto = scontoLetto({ tipi: ['quadri'], percento: 5, prezzo_eur: '133.33', sconto_eur: '6.67' });
  assert.deepEqual(sconto, { tipi: ['quadri'], percento: 5, regalo: 0, prezzo_eur: 133.33, sconto_eur: 6.67, totale_eur: 126.66 });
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

test('up to 15% she can add to one painting: the one with the discount, else the dearest (D402)', () => {
  const o = (id, prezzo, extra) => ({ id, quadro: id, stato: 'inviata', prezzo_eur: prezzo, offerta_eur: prezzo, sconto: null, ...extra });
  const con = (percento) => o('b', 100, { offerta_eur: prezzoScontato(100, percento), sconto: scontoLetto({ tipi: ['quadri'], percento, prezzo_eur: 100, sconto_eur: percento }) });
  assert.deepEqual(regaloPossibile([o('a', 100), o('c', 300), o('d', 300)]), { offerta: 'c', percenti: [5, 10, 15] });
  assert.deepEqual(regaloPossibile([o('a', 900), con(5)]), { offerta: 'b', percenti: [10, 15] });
  assert.deepEqual(regaloPossibile([con(10)]).percenti, [15]);
  assert.equal(regaloPossibile([o('a', 900), con(15)]), null, 'never more than 15');
  assert.equal(regaloPossibile([{ ...con(5), stato: 'accettata' }]), null, 'only while answering');
  assert.equal(regaloPossibile([o('a', 900, { offerta_eur: 500 })]), null, 'their own amount is not the price');
  assert.equal(regaloPossibile([]), null);
  assert.equal(prezzoScontato(133.33, 15), 113.33);
});
