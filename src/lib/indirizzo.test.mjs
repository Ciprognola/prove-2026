import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TESTI } from '../worker/testi-prova.mjs';
import { controllaIndirizzo, elencoPaesi, luogoDi, modoDi, righeIndirizzo, serveIndirizzo, testoLuogo } from './indirizzo.mjs';
import { componiSpedizione } from './spedizione-email.mjs';
import { CORRIERI, paginaCorriere } from './spedizioni.mjs';

const ORA = Date.parse('2026-12-22T10:00:00Z');
const CASA = { destinatario: 'Vera Rossi', via: 'Via Roma 1', cap: '00100', citta: 'Roma', provincia: 'RM', paese: 'IT' };

test('the address stays while she has to answer, or something has not left yet (D400)', () => {
  const serve = (cosa) => serveIndirizzo([cosa], ORA);
  assert.equal(serve({ stato: 'inviata', pagabile_fino: null }), true);
  assert.equal(serve({ stato: 'accettata', pagabile_fino: '2026-12-23T10:00:00Z' }), true);
  assert.equal(serve({ stato: 'accettata', pagabile_fino: '2026-12-21T10:00:00Z' }), false);
  assert.equal(serve({ stato: 'controproposta' }), true, 'a commission has no time limit');
  assert.equal(serve({ stato: 'pagata', pagabile_fino: null, spedizioni: { modo: 'spedizione', stato: 'preparazione' } }), true);
  assert.equal(serve({ stato: 'pagata', spedizioni: { modo: 'spedizione', stato: 'spedita' } }), false);
  for (const stato of ['rifiutata', 'superata']) assert.equal(serve({ stato }), false, stato);
  assert.equal(serveIndirizzo([], ORA), false);
});

test('how it travels: the step, else her answer, else what a commission asked for (D401)', () => {
  assert.equal(modoDi({}), 'spedizione');
  for (const [consegna, atteso] of [['spedizione', 'spedizione'], ['estero', 'spedizione'], ['ritiro', 'ritiro'], ['mano-straordinaria', 'mano']]) assert.equal(modoDi({ consegna }), atteso);
  assert.equal(modoDi({ consegna: 'ritiro', consegna_modo: 'mano' }), 'mano');
  assert.equal(modoDi({ consegna: 'ritiro', consegna_modo: 'mano', spedizioni: { modo: 'spedizione' } }), 'spedizione');
});

test('the address is trimmed and checked field by field, as the database does', () => {
  const { valori, campi } = controllaIndirizzo({ ...CASA, via: ' Via Roma 1\n', telefono: '+39 06 123456', altro: 'x' });
  assert.deepEqual([valori, campi], [{ ...CASA, telefono: '+39 06 123456', note: null }, {}]);
  assert.deepEqual(controllaIndirizzo(null).campi, { destinatario: 'manca', via: 'manca', cap: 'manca', citta: 'manca', provincia: 'manca', paese: 'manca' });
  const sbaglio = (extra) => controllaIndirizzo({ ...CASA, ...extra }).campi;
  assert.deepEqual(sbaglio({ cap: '1234', telefono: 'boh', note: 'x'.repeat(301), provincia: 7 }), { cap: 'sbagliato', telefono: 'sbagliato', note: 'lungo', provincia: 'manca' });
  assert.deepEqual(sbaglio({ paese: 'GB', cap: 'SW1A 1AA', provincia: '' }), {});
  assert.deepEqual(sbaglio({ paese: 'IE', cap: '', provincia: '' }), {}, 'abroad they may not exist');
  assert.deepEqual(sbaglio({ paese: 'IT', provincia: '' }), { provincia: 'manca' });
  for (const paese of ['US', 'RU', 'BY', 'HK', 'xx']) assert.deepEqual(sbaglio({ paese }), { paese: 'sbagliato' }, paese);
});

test('where the buyer lives, for a purchase and for a commission (D390)', () => {
  assert.deepEqual(luogoDi({ paese: 'FR', citta: 'Lione' }), { paese: 'FR', citta: 'Lione' });
  assert.deepEqual(luogoDi({ consegna: 'ritiro', comune: 'Perugia', cap: '06100', paese: null, citta: null }), { paese: 'IT', citta: 'Perugia', cap: '06100' });
  assert.deepEqual(luogoDi({ consegna: 'estero', paese: 'DE', citta: 'Bonn' }), { paese: 'DE', citta: 'Bonn' });
  for (const senza of [undefined, {}, { paese: null, citta: null }, { consegna: 'estero', comune: null }, { consegna: 'spedizione', comune: null }]) assert.equal(luogoDi(senza), null);
  assert.equal(testoLuogo({ paese: 'DE', citta: 'Bonn' }), 'Bonn, Germania');
});

test('the lines of a parcel, with the country only abroad', () => {
  assert.deepEqual(righeIndirizzo({ ...CASA, paese: 'IT' }), ['Vera Rossi', 'Via Roma 1', '00100 Roma (RM)']);
  assert.deepEqual(righeIndirizzo({ ...CASA, provincia: null, paese: 'FR' }).slice(2), ['00100 Roma', 'Francia']);
  assert.equal(righeIndirizzo({ ...CASA, cap: null, citta: 'Dublino', provincia: null, paese: 'IE' })[2], 'Dublino');
  const paesi = elencoPaesi();
  assert.ok(paesi.length > 40 && new Set(paesi.map(([codice]) => codice)).size === paesi.length);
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
      const { oggetto, corpo } = componiSpedizione({ modo, stato, corriere: spedita ? 'brt' : null, codice: spedita ? 'X1' : null }, { nome: 'Vera', numero: 'K7XQ2M', titoli, link: 'https://sito/r' }, TESTI);
      assert.ok(oggetto && !/undefined|[{}]/.test(oggetto + corpo), corpo);
      assert.match(corpo, /^Ciao Vera,/);
      // The parcel's code is on the request; only who has no account reads it here (D396).
      assert.ok(!corpo.includes('X1'));
      assert.equal(componiSpedizione({ modo, stato, corriere: spedita ? 'brt' : null, codice: spedita ? 'X1' : null }, { nome: 'Vera', numero: 'K7XQ2M', titoli }, TESTI).corpo.includes('X1'), spedita);
      assert.ok(corpo.includes("Numero d'ordine: K7XQ2M"));
      for (const t of titoli) assert.ok(corpo.includes(`«${t}»`));
    }
  }
});
