import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RISPOSTE_POSSIBILI, STATI_COMMISSIONE, STATI_OFFERTA, domandaAperta, offertaAperta, riservata, statoOfferta } from './offerte.mjs';

const ORA = Date.parse('2027-01-10T12:00:00Z');
const tra = (ore) => new Date(ORA + ore * 3600_000).toISOString();
const offerta = (stato, riservata_fino = null, pagabile_fino = null) => ({ stato, riservata_fino, pagabile_fino });

test('every state has its list of answers, and an answer is always a state', () => {
  assert.deepEqual(Object.keys(RISPOSTE_POSSIBILI).sort(), [...STATI_OFFERTA].sort());
  for (const risposta of Object.values(RISPOSTE_POSSIBILI).flat()) assert.ok(STATI_COMMISSIONE.includes(risposta));
});

test('within 72 hours: reserved, payable, open', () => {
  for (const stato of ['accettata', 'controproposta']) {
    const o = offerta(stato, tra(1), tra(265));
    assert.equal(riservata(o, ORA), true);
    assert.equal(statoOfferta(o, ORA), stato);
    assert.equal(offertaAperta(o, ORA), true);
  }
});

test('after 72 hours: back on sale, still payable', () => {
  const o = offerta('accettata', tra(0), tra(264));
  assert.equal(riservata(o, ORA), false);
  assert.equal(statoOfferta(o, ORA), 'accettata');
  assert.equal(offertaAperta(o, ORA), true);
});

test('after 14 days: expired and closed, with nothing written', () => {
  const o = offerta('controproposta', tra(-264), tra(0));
  assert.equal(statoOfferta(o, ORA), 'scaduta');
  assert.equal(offertaAperta(o, ORA), false);
});

test('a waiting offer is open and reserves nothing; the final states are closed', () => {
  assert.equal(offertaAperta(offerta('inviata'), ORA), true);
  assert.equal(riservata(offerta('inviata'), ORA), false);
  for (const stato of ['rifiutata', 'superata', 'scaduta', 'pagata']) assert.equal(offertaAperta(offerta(stato), ORA), false);
});

test('a question is open until it is closed', () => {
  assert.equal(domandaAperta({ domanda: null, domanda_chiusa_il: null }), false);
  assert.equal(domandaAperta({ domanda: 'Ha la cornice?', domanda_chiusa_il: null }), true);
  assert.equal(domandaAperta({ domanda: 'Ha la cornice?', domanda_chiusa_il: tra(-1) }), false);
});
