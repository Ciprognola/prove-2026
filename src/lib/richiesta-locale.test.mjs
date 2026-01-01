import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creaRichiestaLocale } from './richiesta-locale.mjs';
import { totaleCarrello, dividiMancanti } from './carrello.mjs';

function memoria() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), size: () => m.size };
}

test('the last request belongs to whoever sent it, what was typed to its writer or to whoever signs in next', () => {
  const [locale, sessione] = [memoria(), memoria()];
  let chi = null;
  const r = creaRichiestaLocale({ utente: () => chi, locale: () => locale, sessione: () => sessione });
  assert.equal(r.ultima(), null);
  r.segnaUltima('id-1');
  r.salvaBozza({ message: 'Ha la cornice?' });
  assert.equal(r.ultima(), 'id-1');
  assert.deepEqual(r.bozza(), { message: 'Ha la cornice?' });
  chi = 'anna';
  assert.equal(r.ultima(), null);
  assert.deepEqual(r.bozza(), { message: 'Ha la cornice?' }, 'typed signed out: it follows the cart into the account');
  r.salvaBozza({ message: 'Di Anna' });
  chi = 'bruno';
  assert.deepEqual(r.bozza(), {});
  chi = 'anna';
  r.segnaUltima('id-2');
  chi = null;
  assert.equal(r.ultima(), null, 'signed out, an account request is not continued');
  assert.deepEqual(r.bozza(), {}, 'signed out, an account message is not shown');
  r.salvaBozza(null);
  assert.equal(sessione.size(), 0);
});

test('storage that throws or holds something else keeps nothing', () => {
  const rotto = () => {
    throw new Error('blocked');
  };
  const r = creaRichiestaLocale({ utente: () => null, locale: rotto, sessione: rotto });
  r.segnaUltima('x');
  r.salvaBozza({ message: 'x' });
  assert.equal(r.ultima(), null);
  assert.deepEqual(r.bozza(), {});
  const strano = memoria();
  strano.setItem('casa-di-marina.ultima-richiesta', '{nope');
  assert.equal(creaRichiestaLocale({ utente: () => null, locale: () => strano, sessione: () => strano }).ultima(), null);
});

test('the total takes the offer where there is one, also for a painting without a price', () => {
  const righe = [{ prezzo_eur: 100 }, { prezzo_eur: 50.5 }];
  assert.equal(totaleCarrello(righe), 150.5);
  assert.equal(totaleCarrello([{ ...righe[0], offerta_eur: 80 }, righe[1]]), 130.5);
  assert.equal(totaleCarrello([{ prezzo_eur: null }]), null);
  assert.equal(totaleCarrello([{ prezzo_eur: null, offerta_eur: 30 }]), 30);
});

test('dividiMancanti tells the reserved ones from the others', () => {
  const stato = (slug) => ({ a: 'riservato', b: 'venduto' })[slug] ?? null;
  assert.deepEqual(dividiMancanti(['a', 'b', 'c'], stato), { riservati: ['a'], altri: ['b', 'c'] });
});
