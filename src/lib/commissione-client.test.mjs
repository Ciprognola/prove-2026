import test from 'node:test';
import assert from 'node:assert/strict';
import { INVIO_TIMEOUT_MS, MAX_ANTEPRIMA_BYTES, TESTO_DELLO_STATO, costruisciModulo, inviaCommissione } from './commissione-client.mjs';

const risposta = (status, body) => ({ status, json: async () => body });
const conRisposta = (status, body) => async () => risposta(status, body);

const foto = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });
const campi = (extra = {}) => ({
  name: 'Maria Rossi',
  email: 'maria@example.com',
  risposte: { forma: 'orizzontale', misura: 'media' },
  startedAt: 1_700_000_000_000,
  foto,
  ...extra,
});

test('the form holds "dati" as JSON and the photo as a file', async () => {
  const modulo = costruisciModulo(campi());
  assert.deepEqual(JSON.parse(modulo.get('dati')), {
    name: 'Maria Rossi',
    email: 'maria@example.com',
    risposte: { forma: 'orizzontale', misura: 'media' },
    website: '',
    started_at: 1_700_000_000_000,
  });
  const file = modulo.get('foto');
  assert.ok(file instanceof Blob);
  assert.equal(file.name, 'foto.jpg');
  assert.equal(file.size, 4);
  assert.equal(file.type, 'image/jpeg');
  assert.deepEqual([...modulo.keys()].sort(), ['dati', 'foto']);
});

test('the preview travels as the "anteprima" part when there is one (D164)', () => {
  const anteprima = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });
  const modulo = costruisciModulo(campi({ anteprima }));
  const file = modulo.get('anteprima');
  assert.ok(file instanceof Blob);
  assert.equal(file.name, 'anteprima.jpg');
  assert.deepEqual([...modulo.keys()].sort(), ['anteprima', 'dati', 'foto']);
});

test('without a preview, or with an empty one, the request goes without the part', () => {
  assert.equal(costruisciModulo(campi()).has('anteprima'), false);
  assert.equal(costruisciModulo(campi({ anteprima: null })).has('anteprima'), false);
  assert.equal(costruisciModulo(campi({ anteprima: new Blob([]) })).has('anteprima'), false);
});

test('a preview over 1 MiB is left out; exactly 1 MiB goes', () => {
  assert.equal(MAX_ANTEPRIMA_BYTES, 1_048_576);
  assert.equal(costruisciModulo(campi({ anteprima: new Blob([new Uint8Array(MAX_ANTEPRIMA_BYTES + 1)]) })).has('anteprima'), false);
  assert.equal(costruisciModulo(campi({ anteprima: new Blob([new Uint8Array(MAX_ANTEPRIMA_BYTES)]) })).has('anteprima'), true);
});

test('no price and no delivery verdict travel with the request', () => {
  const dati = JSON.parse(costruisciModulo(campi()).get('dati'));
  assert.deepEqual(Object.keys(dati).sort(), ['email', 'name', 'risposte', 'started_at', 'website']);
});

test('a filled honeypot is carried as it is', () => {
  assert.equal(JSON.parse(costruisciModulo(campi({ website: 'x' })).get('dati')).website, 'x');
});

test('the request is a multipart POST to /api/commissione, without a hand-set content type', async () => {
  let visto;
  await inviaCommissione(campi(), {
    fetch: async (url, init) => {
      visto = { url, init };
      return risposta(201, { ok: true });
    },
  });
  assert.equal(visto.url, '/api/commissione');
  assert.equal(visto.init.method, 'POST');
  assert.ok(visto.init.body instanceof FormData, 'the browser sets the boundary itself');
  assert.equal(visto.init.headers, undefined);
  assert.ok(visto.init.signal instanceof AbortSignal);
});

test('0.6-T7: the id made in the browser travels in "dati"; without one the part is as before', () => {
  const idBrowser = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
  assert.equal(JSON.parse(costruisciModulo(campi({ idBrowser })).get('dati')).id_browser, idBrowser);
  assert.equal('id_browser' in JSON.parse(costruisciModulo(campi()).get('dati')), false);
});

test('201 → ok', async () => {
  assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(201, { ok: true }) }), { stato: 'ok' });
});

test('a 201 without ok is not a success: it is tried again', async () => {
  assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(201, {}) }), { stato: 'riprova' });
});

test('400 "dati" → dati, with the names of the wrong fields', async () => {
  const esito = await inviaCommissione(campi(), { fetch: conRisposta(400, { ok: false, errore: 'dati', campi: ['email', 'cap'] }) });
  assert.deepEqual(esito, { stato: 'dati', campi: ['email', 'cap'] });
});

test('400 "dati" with a malformed list still maps to dati', async () => {
  const esito = await inviaCommissione(campi(), { fetch: conRisposta(400, { ok: false, errore: 'dati', campi: 'email' }) });
  assert.deepEqual(esito, { stato: 'dati', campi: [] });
});

test('400 "foto" and 413 → rifiutata: the photo was refused in Q2 if it was going to be, so the visitor is never sent back to it (D161)', async () => {
  assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(400, { ok: false, errore: 'foto' }) }), { stato: 'rifiutata' });
  assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(413, { ok: false, errore: 'richiesta' }) }), { stato: 'rifiutata' });
});

test('429 → limite', async () => {
  assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(429, { ok: false, errore: 'troppi' }) }), { stato: 'limite' });
});

test('403, 404, 405 and 409 → rifiutata (D211)', async () => {
  for (const status of [403, 404, 405, 409]) {
    assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(status, { ok: false }) }), { stato: 'rifiutata' }, String(status));
  }
});

test('any 5xx, also with a body that is not JSON → riprova', async () => {
  for (const status of [500, 502, 503, 504]) {
    assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(status, { ok: false, errore: 'nondisponibile' }) }), { stato: 'riprova' }, String(status));
  }
  const rotto = async () => ({ status: 503, json: async () => { throw new Error('not json'); } });
  assert.deepEqual(await inviaCommissione(campi(), { fetch: rotto }), { stato: 'riprova' });
});

test('a network error → riprova', async () => {
  const esito = await inviaCommissione(campi(), {
    fetch: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.deepEqual(esito, { stato: 'riprova' });
});

test('a request that takes too long is aborted → riprova', async () => {
  let aborted = false;
  const esito = await inviaCommissione(campi(), {
    timeoutMs: 20,
    fetch: (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      }),
  });
  assert.equal(aborted, true);
  assert.deepEqual(esito, { stato: 'riprova' });
});

test('the timeout is 60 seconds', () => {
  assert.equal(INVIO_TIMEOUT_MS, 60_000);
});

test('each state has its copy key', () => {
  assert.deepEqual(TESTO_DELLO_STATO, {
    ok: 'dimmi.invio.ok',
    dati: 'dimmi.invio.errore',
    riprova: 'dimmi.invio.errore',
    limite: 'dimmi.invio.troppi',
    rifiutata: 'dimmi.invio.errore',
  });
});

test('0.6-T6: signed in, the token travels as Authorization: Bearer; without one there is no header', async () => {
  let visto;
  const fetch = async (url, init) => {
    visto = init;
    return risposta(201, { ok: true });
  };
  await inviaCommissione(campi(), { fetch, token: async () => 'tok' });
  assert.deepEqual(visto.headers, { Authorization: 'Bearer tok' });
  await inviaCommissione(campi(), { fetch, token: async () => null });
  assert.equal(visto.headers, undefined);
  await inviaCommissione(campi(), { fetch, token: async () => Promise.reject(new Error('x')) });
  assert.equal(visto.headers, undefined);
  await inviaCommissione(campi(), { fetch, token: () => new Promise(() => {}), attesaTokenMs: 10 });
  assert.equal(visto.headers, undefined, 'a token that never comes does not hold the request');
});

test('an email that has an account: `accesso` (D373); any other 409 is refused for good', async () => {
  assert.deepEqual(await inviaCommissione(campi(), { fetch: conRisposta(409, { ok: false, errore: 'accesso' }), token: async () => null }), { stato: 'accesso' });
  assert.equal((await inviaCommissione(campi(), { fetch: conRisposta(409, {}), token: async () => null })).stato, 'rifiutata');
});

test('a send from the outbox says that nobody is at the form', () => {
  assert.equal(JSON.parse(costruisciModulo(campi({ differita: true })).get('dati')).differita, true);
});
