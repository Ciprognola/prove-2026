import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TESTI } from '../worker/testi-prova.mjs';
import { chiedeIndirizzo, controllaIndirizzo, elencoPaesi, righeIndirizzo } from './indirizzo.mjs';
import { componiSpedizione } from './spedizione-email.mjs';
import { CORRIERI, paginaCorriere } from './spedizioni.mjs';

const ORA = Date.parse('2026-12-22T10:00:00Z');
const CASA = { destinatario: 'Vera Rossi', via: 'Via Roma 1', cap: '00100', citta: 'Roma', provincia: 'RM' };

test('the address is asked while something accepted or paid still has to leave by carrier', () => {
  const chiede = (cosa) => chiedeIndirizzo([cosa], ORA);
  assert.equal(chiede({ stato: 'accettata', pagabile_fino: '2026-12-23T10:00:00Z' }), true);
  assert.equal(chiede({ stato: 'accettata', pagabile_fino: '2026-12-21T10:00:00Z' }), false);
  assert.equal(chiede({ stato: 'inviata', pagabile_fino: null }), false);
  assert.equal(chiede({ stato: 'pagata', pagabile_fino: null, spedizioni: { modo: 'spedizione', stato: 'preparazione' } }), true);
  assert.equal(chiede({ stato: 'pagata', spedizioni: { modo: 'spedizione', stato: 'spedita' } }), false);
  assert.equal(chiede({ stato: 'pagata', spedizioni: { modo: 'ritiro', stato: 'pronta' } }), false);
  for (const [consegna, atteso] of [['spedizione', true], ['estero', true], ['ritiro', false], ['mano', false], ['mano-straordinaria', false]]) assert.equal(chiede({ stato: 'accettata', consegna }), atteso, consegna);
  assert.equal(chiede({ stato: 'pagata', consegna: 'ritiro', spedizioni: { modo: 'spedizione', stato: 'preparazione' } }), true);
  assert.equal(chiedeIndirizzo([], ORA), false);
});

test('the address is trimmed and checked field by field, as the database does', () => {
  const { valori, campi } = controllaIndirizzo({ ...CASA, via: ' Via Roma 1\n', telefono: '+39 06 123456', altro: 'x' });
  assert.deepEqual([valori, campi], [{ ...CASA, paese: 'IT', telefono: '+39 06 123456', note: null }, {}]);
  assert.deepEqual(controllaIndirizzo(null).campi, { destinatario: 'manca', via: 'manca', cap: 'manca', citta: 'manca', provincia: 'manca' });
  const sbaglio = (extra, opzioni) => controllaIndirizzo({ ...CASA, ...extra }, opzioni).campi;
  assert.deepEqual(sbaglio({ cap: '1234', telefono: 'boh', note: 'x'.repeat(301), provincia: 7 }), { cap: 'sbagliato', telefono: 'sbagliato', note: 'lungo', provincia: 'manca' });
  assert.deepEqual(sbaglio({ paese: 'FR' }), { paese: 'sbagliato' });
  assert.deepEqual(sbaglio({ paese: 'FR', cap: 'SW1A 1AA', provincia: '' }, { estero: true }), {});
  assert.deepEqual(sbaglio({}, { estero: true }), { paese: 'manca' });
  assert.deepEqual(sbaglio({ paese: 'IT', provincia: '' }, { estero: true }), { provincia: 'manca' });
});

test('the lines of a parcel, with the country only abroad', () => {
  assert.deepEqual(righeIndirizzo({ ...CASA, paese: 'IT' }), ['Vera Rossi', 'Via Roma 1', '00100 Roma (RM)']);
  assert.deepEqual(righeIndirizzo({ ...CASA, provincia: null, paese: 'FR' }).slice(2), ['00100 Roma', 'Francia']);
  const paesi = elencoPaesi();
  assert.ok(paesi.length > 240 && new Set(paesi.map(([codice]) => codice)).size === paesi.length);
  assert.ok(paesi.every(([codice, nome]) => /^[A-Z]{2}$/.test(codice) && nome !== codice));
});

test("the parcel's page: the known carrier's for the code, else only the https link she pasted", () => {
  for (const { id } of CORRIERI) assert.ok(paginaCorriere({ corriere: id, codice: 'AB 1/2', link: null }).endsWith('AB1%2F2'), id);
  assert.equal(paginaCorriere({ corriere: 'brt', codice: null, link: null }), null);
  assert.equal(paginaCorriere({ corriere: 'Piccione', codice: '1', link: 'https://example.com/1' }), 'https://example.com/1');
  assert.equal(paginaCorriere({ corriere: 'Piccione', codice: '1', link: 'javascript:alert(1)' }), null);
});

test('every step has its email, complete, for one painting, several and a commission', () => {
  for (const [modo, stato] of [['spedizione', 'preparazione'], ['spedizione', 'spedita'], ['ritiro', 'pronta'], ['mano', 'pronta'], ['mano', 'consegnata']]) {
    for (const titoli of [[], ['Everest'], ['Everest', 'Barca']]) {
      const spedita = stato === 'spedita';
      const { oggetto, corpo } = componiSpedizione({ modo, stato, corriere: spedita ? 'brt' : null, codice: spedita ? 'X1' : null }, { nome: 'Vera', titoli, link: 'https://sito/r' }, TESTI);
      assert.ok(oggetto && !/undefined|[{}]/.test(oggetto + corpo), corpo);
      assert.match(corpo, /^Ciao Vera,/);
      assert.equal(corpo.includes('X1'), spedita);
      for (const t of titoli) assert.ok(corpo.includes(`«${t}»`));
    }
  }
});
