import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { RUOLI_AREA_ARTISTA } from '../lib/area-artista.mjs';
import { handleArtista, risposta } from './artista-handler.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const SECRET = 'sb_secret_dev_test';
const env = (extra = {}) => ({ TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: SECRET, ...extra });

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

/** Supabase with one profile; anything after the profile read goes to `altro`. */
function supabase({ ruolo = 'artista', chiuso = null, profilo = true, guasto = false } = {}, altro = () => new Response('[]')) {
  const chiamate = [];
  return {
    chiamate,
    fetchImpl: async (url, options = {}) => {
      chiamate.push({ url: String(url), options });
      if (!String(url).includes('/rest/v1/profili?')) return altro(String(url), options);
      if (guasto) return new Response('{}', { status: 500 });
      assert.ok(String(url).includes(`id=eq.${USER_ID}`));
      return new Response(JSON.stringify(profilo ? [{ nome: 'Marina', ruolo, chiuso_il: chiuso }] : []));
    },
  };
}

async function chiama(percorso, { token = {}, method = 'GET', headers = {}, body, db = supabase(), ambiente = env(), rotte } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${await chiavi.token(token)}`;
  const req = new Request(`${ORIGIN}${percorso}`, { method, headers: h, body });
  const deps = { fetchImpl: db.fetchImpl, jwks: chiavi.jwks, ...(rotte ? { rotte } : {}) };
  const res = await (rotte ? handleArtista(req, ambiente, deps) : handleApiRequest(req, ambiente, deps));
  return { res, dati: await res.clone().json().catch(() => null), chiamate: db.chiamate };
}

test('the artist gets in', async () => {
  const { res, dati } = await chiama('/api/artista/accesso');
  assert.equal(res.status, 200);
  assert.deepEqual(dati, { nome: 'Marina', ruolo: 'artista' });
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

test('the artist and the gestore open the area, nobody else (D253)', async () => {
  assert.deepEqual(RUOLI_AREA_ARTISTA, ['artista', 'gestore']);
  assert.equal((await chiama('/api/artista/accesso', { db: supabase({ ruolo: 'gestore' }) })).res.status, 200);
});

for (const [nome, opzioni, stato, errore] of [
  ['no token', { token: null }, 401, 'accesso'],
  ['a token signed with another key', { token: { altraChiave: true } }, 401, 'accesso'],
  ['an expired token', { token: { scaduto: true } }, 401, 'accesso'],
  ['a visitor', { db: () => supabase({ ruolo: 'utente' }) }, 403, 'ruolo'],
  ['the sviluppatore', { db: () => supabase({ ruolo: 'sviluppatore' }) }, 403, 'ruolo'],
  ['an account without a profile', { db: () => supabase({ profilo: false }) }, 403, 'ruolo'],
  ['a closed artist account', { db: () => supabase({ chiuso: '2026-12-01T00:00:00Z' }) }, 403, 'chiuso'],
  ['a profile that cannot be read', { db: () => supabase({ guasto: true }) }, 502, 'servizio'],
  ['a foreign origin', { headers: { Origin: 'https://altrove.example' } }, 403, 'origine'],
]) {
  test(`refused on every path: ${nome}`, async () => {
    for (const percorso of ['/api/artista/accesso', '/api/artista/inesistente']) {
      const { res, dati, chiamate } = await chiama(percorso, { ...opzioni, db: opzioni.db?.() });
      assert.equal(res.status, stato);
      assert.deepEqual(dati, { errore });
      assert.ok(chiamate.every((c) => c.url.includes('/rest/v1/profili?')), 'nothing but the profile is read');
    }
  });
}

test('an unknown path is 404, a wrong method 405, and the coming-soon site has no area', async () => {
  assert.equal((await chiama('/api/artista/inesistente')).res.status, 404);
  assert.equal((await chiama('/api/artista/accesso', { method: 'POST' })).res.status, 405);
  const { res, chiamate } = await chiama('/api/artista/accesso', { ambiente: env({ IS_COMING_SOON: true }) });
  assert.equal(res.status, 404);
  assert.equal(chiamate.length, 0);
});

test('a route can be for some roles only (D253)', async () => {
  const rotte = [{ metodo: 'GET', percorso: '/api/artista/prova', ruoli: ['gestore'], gestisci: () => risposta(200, {}) }];
  const come = (ruolo) => chiama('/api/artista/prova', { rotte, db: supabase({ ruolo }) });
  assert.equal((await come('gestore')).res.status, 200);
  const { res, dati } = await come('artista');
  assert.deepEqual([res.status, dati], [403, { errore: 'ruolo' }]);
});

test('a JSON route checks the type, the size and the body', async () => {
  const rotte = [{ metodo: 'POST', percorso: '/api/artista/prova', max: 20, gestisci: ({ body }) => risposta(200, body) }];
  const invia = (body, tipo = 'application/json') => chiama('/api/artista/prova', { method: 'POST', body, headers: { 'Content-Type': tipo }, rotte });
  assert.deepEqual((await invia('{"a":1}')).dati, { a: 1 });
  assert.equal((await invia('{"a":1}', 'text/plain')).res.status, 415);
  assert.equal((await invia(`{"a":"${'x'.repeat(30)}"}`)).res.status, 413);
  assert.equal((await invia('[1]')).res.status, 400);
});

test('a raw route needs a declared length within its cap', async () => {
  const rotte = [{ metodo: 'PUT', percorso: '/api/artista/foto', corpo: 'grezzo', max: 10, gestisci: ({ body }) => risposta(200, { body }) }];
  const invia = (headers) => chiama('/api/artista/foto', { method: 'PUT', body: 'abc', headers, rotte });
  assert.equal((await invia({ 'Content-Length': '3' })).res.status, 200);
  assert.equal((await invia({ 'Content-Length': '11' })).res.status, 413);
  assert.equal((await invia({})).res.status, 413);
});

test('the words of the database functions become statuses; anything else is a plain 502', async () => {
  const rotte = [{ metodo: 'GET', percorso: '/api/artista/prova', gestisci: async ({ json, rest, scrivi }) => risposta(200, await json(`${rest}/rpc/prova`, { method: 'POST', headers: scrivi, body: '{}' })) }];
  const con = (corpo, status) => chiama('/api/artista/prova', { rotte, db: supabase({}, () => new Response(JSON.stringify(corpo), { status })) });
  for (const [parola, stato] of [['riservato', 409], ['venduto', 409], ['stato', 409], ['importo', 400], ['testo', 400], ['non_trovata', 404]]) {
    const { res, dati } = await con({ code: 'P0001', message: parola }, 400);
    assert.deepEqual([res.status, dati], [stato, { errore: parola }]);
  }
  assert.deepEqual((await con({ code: 'P0001', message: 'riservato', details: 'everest' }, 400)).dati, { errore: 'riservato', quadro: 'everest' });
  for (const corpo of [{ code: '23505', message: 'riservato' }, { code: 'P0001', message: 'toString' }]) {
    assert.deepEqual((await con(corpo, 409)).dati, { errore: 'servizio' });
  }
  const { dati, chiamate } = await con({ ok: true }, 200);
  assert.deepEqual(dati, { ok: true });
  assert.equal(chiamate.at(-1).options.headers.apikey, SECRET);
});
