import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';

const ORIGIN = 'https://sito.example';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto' };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)';
const quadri = { everest: { numero: 1, titolo: 'Everest' } };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

async function conta(corpo, { headers = {}, env = ENV, method = 'POST', stato = 204, limiteVisite = createMemoryRateLimiter() } = {}) {
  const chiamate = [];
  const attese = [];
  const fetchImpl = async (url, options) => {
    chiamate.push({ url: String(url), options });
    return new Response(null, { status: stato });
  };
  const req = new Request(`${ORIGIN}/api/visita`, {
    method,
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'CF-Connecting-IP': '203.0.113.7', Origin: ORIGIN, ...headers },
    body: method === 'GET' ? undefined : typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  });
  const res = await handleApiRequest(req, env, { fetchImpl, quadri, limiteVisite, waitUntil: (p) => attese.push(p) });
  await Promise.all(attese);
  return { res, chiamate };
}

test('a page and its source reach the totals, and nothing about the visitor does', async () => {
  const { res, chiamate } = await conta({ pagina: 'home', visita: true, da: 'facebook.com', id: 'anna' });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Set-Cookie'), null);
  assert.equal(chiamate.length, 1);
  assert.match(chiamate[0].url, /\/rest\/v1\/rpc\/conta$/);
  assert.deepEqual(JSON.parse(chiamate[0].options.body), { p_voci: [{ tipo: 'pagina', chiave: 'home' }, { tipo: 'provenienza', chiave: 'facebook.com' }] });
  assert.doesNotMatch(JSON.stringify(chiamate), /203\.0|iPhone|anna/);
});

test('bots, unknown keys and nonsense count nothing, and are not told', async () => {
  for (const [corpo, opzioni] of [
    [{ pagina: 'home' }, { headers: { 'User-Agent': 'Googlebot/2.1' } }],
    [{ pagina: 'wp-admin', quadro: 'non-pubblicato' }, {}],
    ['[1]', {}],
    ['{', {}],
    [{ pagina: 'home' }, { env: { ...ENV, SUPABASE_SECRET_KEY_DEV: undefined } }],
  ]) {
    const { res, chiamate } = await conta(corpo, opzioni);
    assert.equal(res.status, 204);
    assert.equal(chiamate.length, 0);
  }
});

test('what is refused', async () => {
  assert.equal((await conta({}, { method: 'GET' })).res.status, 405);
  assert.equal((await conta({ pagina: 'home' }, { headers: { Origin: 'https://altro.example' } })).res.status, 403);
  assert.equal((await conta('pagina=home', { headers: { 'Content-Type': 'text/plain' } })).res.status, 415);
  assert.equal((await conta({ pagina: 'x'.repeat(3000) })).res.status, 413);
  assert.equal((await conta({ pagina: 'home' }, { env: { ...ENV, IS_COMING_SOON: true } })).res.status, 404);
});

test('one connection cannot add without end', async () => {
  const limiteVisite = createMemoryRateLimiter({ max: 2 });
  const fatte = [];
  for (let i = 0; i < 4; i++) fatte.push((await conta({ pagina: 'home' }, { limiteVisite })).chiamate.length);
  assert.deepEqual(fatte, [1, 1, 0, 0]);
});

test('a database that fails is only a fixed line in the log', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  assert.equal((await conta({ pagina: 'home' }, { stato: 500 })).res.status, 204);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['visit count failed upstream']]);
});

async function leggi(query, ruolo = 'gestore', giaContava = true) {
  const chiamate = [];
  const fetchImpl = async (url, options = {}) => {
    if (String(url).includes('/profili?')) {
      assert.ok(String(url).includes(USER_ID));
      return Response.json([{ nome: 'Prova', ruolo, chiuso_il: null }]);
    }
    chiamate.push({ url: String(url), body: options.body });
    // The third reading is the month that ends where the days before begin.
    if (chiamate.length === 3) return Response.json({ totali: [], giorni: giaContava ? [{ giorno: '2026-12-01', tipo: 'pagina', n: 1 }] : [] });
    return Response.json({ totali: [{ tipo: 'quadro', chiave: 'everest', n: 2 }, { tipo: 'quadro', chiave: 'tolto', n: 1 }], giorni: [] });
  };
  const req = new Request(`${ORIGIN}/api/artista/visite${query}`, { headers: { Authorization: `Bearer ${await chiavi.token({})}` } });
  const res = await handleApiRequest(req, ENV, { fetchImpl, jwks: chiavi.jwks, quadri });
  return { res, dati: await res.json(), chiamate };
}

test('the gestore reads a period, with the titles still published', async () => {
  const { res, dati, chiamate } = await leggi('?da=2027-01-01&a=2027-01-31');
  assert.equal(res.status, 200);
  assert.deepEqual(dati.titoli, { everest: 'Everest' });
  assert.match(chiamate[0].url, /\/rpc\/leggi_conteggi$/);
  assert.deepEqual(chiamate.map((c) => JSON.parse(c.body)), [
    { p_da: '2027-01-01', p_a: '2027-01-31' },
    { p_da: '2026-12-01', p_a: '2026-12-31' },
    { p_da: '2026-11-01', p_a: '2026-12-01' },
  ]);
  assert.deepEqual(dati.prima, { visite: 0, guardati: 3, inviate: 0 });
  assert.equal((await leggi('?da=2027-01-01&a=2027-01-31', 'gestore', false)).dati.prima, null, 'the site was not counting yet');
  for (const no of ['', '?da=2027-01-31&a=2027-01-01', '?da=2020-01-01&a=2027-01-01']) {
    const r = await leggi(no);
    assert.equal(r.res.status, 400);
    assert.equal(r.chiamate.length, 0);
  }
});

test('Marina reads them too (0.9.5-T1); everyone else gets 403, and the counts are not even read', async () => {
  assert.equal((await leggi('?da=2027-01-01&a=2027-01-31', 'artista')).res.status, 200);
  for (const ruolo of ['utente', 'sviluppatore']) {
    const { res, dati, chiamate } = await leggi('?da=2027-01-01&a=2027-01-31', ruolo);
    assert.equal(res.status, 403);
    assert.equal(dati.errore, 'ruolo');
    assert.equal(chiamate.length, 0);
  }
});
