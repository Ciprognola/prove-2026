import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIAVE_RITORNO, RITORNO_MS, leggiRitorno, salvaRitorno, togliRitorno } from './ritorno.mjs';

function memoria() {
  const dati = new Map();
  const s = { getItem: (k) => dati.get(k) ?? null, setItem: (k, v) => dati.set(k, v), removeItem: (k) => dati.delete(k) };
  return { dati, storage: () => s };
}
const ORA = 1_000_000;
const RITORNO = { href: '/in-vendita/#carrello', dati: { messaggio: 'Ciao' }, email: ' Lia@Example.com ' };

test('what was typed is found again by the account with that email, for an hour', () => {
  const { storage, dati } = memoria();
  salvaRitorno(RITORNO, { storage, ora: ORA });
  assert.deepEqual(leggiRitorno('lia@example.com', { storage, ora: ORA + RITORNO_MS - 1 }), { href: RITORNO.href, dati: RITORNO.dati });
  for (const altra of ['altra@example.com', '', null]) assert.equal(leggiRitorno(altra, { storage, ora: ORA }), null);
  assert.equal(dati.size, 1, 'another account does not take it away');
  assert.equal(leggiRitorno('lia@example.com', { storage, ora: ORA + RITORNO_MS }), null);
  assert.equal(dati.size, 0, 'over: gone');
});

test('only a path of this site becomes a link', () => {
  for (const href of ['https://evil.example', '//evil.example', 'javascript:alert(1)']) {
    const { storage } = memoria();
    salvaRitorno({ ...RITORNO, href }, { storage, ora: ORA });
    assert.equal(leggiRitorno('lia@example.com', { storage, ora: ORA }), null, href);
  }
});

test('a broken or missing storage never throws', () => {
  const chiusa = { storage: () => { throw new Error('no'); } };
  salvaRitorno(RITORNO, chiusa);
  togliRitorno(chiusa);
  assert.equal(leggiRitorno('lia@example.com', chiusa), null);
  const { storage, dati } = memoria();
  dati.set(CHIAVE_RITORNO, '{');
  assert.equal(leggiRitorno('lia@example.com', { storage }), null);
});
