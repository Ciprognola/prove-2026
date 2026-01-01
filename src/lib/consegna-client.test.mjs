import test from 'node:test';
import assert from 'node:assert/strict';
import { capValido, opzioniConsegna, verificaCap } from './consegna-client.mjs';

const risposta = (status, body) => ({ status, json: async () => body });
const conRisposta = (status, body) => async () => risposta(status, body);

test('a CAP is exactly five digits', () => {
  for (const ok of ['06100', '00100', '98100']) assert.equal(capValido(ok), true, ok);
  for (const no of ['', '0610', '061000', '06 100', 'abcde', '0610a', null, undefined, 6100]) assert.equal(capValido(no), false, String(no));
});

test('a CAP that does not look right is not even sent', async () => {
  let calls = 0;
  const esito = await verificaCap('0610', { fetch: async () => (calls++, risposta(200, {})) });
  assert.deepEqual(esito, { stato: 'sconosciuto' });
  assert.equal(calls, 0);
});

test('the check posts the CAP as JSON to /api/consegna', async () => {
  let visto;
  await verificaCap('06100', {
    fetch: async (url, init) => {
      visto = { url, init };
      return risposta(200, { ok: true, comune: 'Perugia', entro: true });
    },
  });
  assert.equal(visto.url, '/api/consegna');
  assert.equal(visto.init.method, 'POST');
  assert.deepEqual(JSON.parse(visto.init.body), { cap: '06100' });
});

test('within the limit: comune and entro true', async () => {
  const esito = await verificaCap('06100', { fetch: conRisposta(200, { ok: true, comune: 'Perugia', entro: true }) });
  assert.deepEqual(esito, { stato: 'ok', comune: 'Perugia', entro: true });
});

test('beyond the limit: comune and entro false', async () => {
  const esito = await verificaCap('20100', { fetch: conRisposta(200, { ok: true, comune: 'Milano', entro: false }) });
  assert.deepEqual(esito, { stato: 'ok', comune: 'Milano', entro: false });
});

test('an unknown CAP (400 cap) is "sconosciuto"', async () => {
  const esito = await verificaCap('99999', { fetch: conRisposta(400, { ok: false, errore: 'cap' }) });
  assert.deepEqual(esito, { stato: 'sconosciuto' });
});

test('404 (no endpoint yet) means the check is unavailable', async () => {
  const esito = await verificaCap('06100', { fetch: async () => ({ status: 404, json: async () => { throw new Error('not json'); } }) });
  assert.deepEqual(esito, { stato: 'nondisponibile' });
});

test('other failures and odd replies mean unavailable', async () => {
  assert.deepEqual(await verificaCap('06100', { fetch: conRisposta(500, { ok: false }) }), { stato: 'nondisponibile' });
  assert.deepEqual(await verificaCap('06100', { fetch: conRisposta(400, { ok: false, errore: 'altro' }) }), { stato: 'nondisponibile' });
  assert.deepEqual(await verificaCap('06100', { fetch: conRisposta(200, { ok: true, comune: 'Perugia' }) }), { stato: 'nondisponibile' });
});

test('a network error means unavailable', async () => {
  const esito = await verificaCap('06100', {
    fetch: async () => {
      throw new TypeError('network down');
    },
  });
  assert.deepEqual(esito, { stato: 'nondisponibile' });
});

test('a reply that never comes is cut off by the timeout', async () => {
  const inizio = Date.now();
  const esito = await verificaCap('06100', {
    timeoutMs: 40,
    fetch: (url, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  });
  assert.deepEqual(esito, { stato: 'nondisponibile' });
  assert.ok(Date.now() - inizio < 1000);
});

const valori = (r) => r.opzioni.map((o) => o.valore);

test('within the limit: shipping, pick-up and hand delivery', () => {
  const r = opzioniConsegna({ stato: 'ok', comune: 'Perugia', entro: true }, false);
  assert.deepEqual(valori(r), ['spedizione', 'ritiro', 'mano']);
  assert.deepEqual(r.opzioni[2], { valore: 'mano', etichetta: 'dimmi.q8.mano', riga: 'dimmi.q8.mano.entro' });
});

test('beyond the limit: hand delivery can still be asked for', () => {
  const r = opzioniConsegna({ stato: 'ok', comune: 'Milano', entro: false }, false);
  assert.deepEqual(valori(r), ['spedizione', 'ritiro', 'mano-straordinaria']);
  assert.equal(r.opzioni[2].etichetta, 'dimmi.q8.mano.chiedi');
  assert.equal(r.opzioni[2].riga, 'dimmi.q8.mano.oltre');
});

test('check unavailable: the "ask" option with its own line', () => {
  const r = opzioniConsegna({ stato: 'nondisponibile' }, false);
  assert.deepEqual(valori(r), ['spedizione', 'ritiro', 'mano-straordinaria']);
  assert.equal(r.opzioni[2].etichetta, 'dimmi.q8.mano.chiedi2');
  assert.equal(r.opzioni[2].riga, 'dimmi.q8.mano.nondisp');
});

test('abroad: no options, the abroad line', () => {
  const r = opzioniConsegna({ stato: 'ok', comune: 'Perugia', entro: true }, true);
  assert.deepEqual(r, { opzioni: [], riga: 'dimmi.q8.estero.testo' });
});

test('before a check, or with an unknown CAP: nothing is offered', () => {
  assert.deepEqual(opzioniConsegna(null, false), { opzioni: [] });
  assert.deepEqual(opzioniConsegna({ stato: 'sconosciuto' }, false), { opzioni: [] });
});
