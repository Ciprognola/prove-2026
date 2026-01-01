import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { handleApiRequest } from './contact-handler.mjs';
import { handleAccount, nomeProfilo, pulisciPreferenze, riapribileFino, sintesiRichiesta, esitoRichiesta } from './account-handler.mjs';
import { utenteCollegabile, verificaAccesso } from './account-auth.mjs';
import { createMemoryRateLimiter, readBodyCapped } from './api-common.mjs';
import { ENV_EMAIL, TESTI } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const DEV_SECRET = 'sb_secret_dev_test';
const ISSUER = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/auth/v1';
const USER_ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

let jwks;
let privateKey;
let otherKey;

before(async () => {
  const pair = await generateKeyPair('ES256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'prova', alg: 'ES256' };
  jwks = createLocalJWKSet({ keys: [jwk] });
  otherKey = (await generateKeyPair('ES256')).privateKey;
});

function baseEnv(overrides = {}) {
  return { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: DEV_SECRET, ...overrides };
}

async function token(claims = {}, { key = privateKey, issuer = ISSUER, audience = 'authenticated', expires = '1h' } = {}) {
  return new SignJWT({ email: 'maria@example.com', user_metadata: { nome: 'Maria' }, ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'prova' })
    .setSubject(USER_ID)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(key);
}

function request(bearer, { path = '/api/account/profilo', method = 'GET', origin } = {}) {
  const headers = {};
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (origin) headers.Origin = origin;
  return new Request(`${ORIGIN}${path}`, { method, headers });
}

/** A fake Supabase REST endpoint: POST inserts (or ignores) the profile, GET reads it. */
function makeFetch({ stored = null, insertOk = true, readOk = true, throws = false } = {}) {
  const calls = [];
  let row = stored;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (throws) throw new Error('network down');
    if ((options.method ?? 'GET') === 'POST') {
      if (!insertOk) return new Response('{}', { status: 500 });
      const body = JSON.parse(options.body);
      row ??= { nome: body.nome, ruolo: 'utente' };
      return new Response(null, { status: 201 });
    }
    if (!readOk) return new Response('{}', { status: 500 });
    return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
  };
  return { fetchImpl, calls };
}

async function call(req, { env = baseEnv(), fetchOptions } = {}) {
  const { fetchImpl, calls } = makeFetch(fetchOptions);
  const response = await handleApiRequest(req, env, { fetchImpl, jwks });
  return { response, calls };
}

for (const [label, make] of [
  ['no token', async () => null],
  ['a malformed token', async () => 'abc'],
  ['a bad signature', () => token({}, { key: otherKey })],
  ['an expired token', () => token({}, { expires: Math.floor(Date.now() / 1000) - 60 })],
  ['a wrong issuer', () => token({}, { issuer: 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co/auth/v1' })],
  ['a wrong audience', () => token({}, { audience: 'anon' })],
  ['an anonymous user', () => token({ is_anonymous: true })],
]) {
  test(`401 for ${label}`, async () => {
    const { response, calls } = await call(request(await make()));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { errore: 'accesso' });
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(calls.length, 0);
  });
}

// 0.6-T9: tokens that try to choose how they are checked.
test('401 for an unsigned token and for one signed HS256 with the public key as the secret', async () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = { sub: USER_ID, email: 'maria@example.com', iss: ISSUER, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 };
  const nessuna = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
  const pubblica = new TextEncoder().encode(JSON.stringify(jwks.jwks().keys[0]));
  const hs256 = await new SignJWT(claims).setProtectedHeader({ alg: 'HS256', kid: 'prova' }).sign(pubblica);
  for (const t of [nessuna, hs256]) {
    const { response, calls } = await call(request(t));
    assert.equal(response.status, 401);
    assert.equal(calls.length, 0);
  }
});

test('a new user: the profile is inserted, then read with ruolo utente', async () => {
  const { response, calls } = await call(request(await token()));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { nome: 'Maria', email: 'maria@example.com', ruolo: 'utente', chiuso: false, riapribile_fino: null, da_confermare: false });
  assert.equal(response.headers.get('Cache-Control'), 'no-store');

  const [insert, read] = calls;
  assert.equal(insert.url, 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/profili');
  assert.equal(insert.options.method, 'POST');
  assert.equal(insert.options.headers.apikey, DEV_SECRET);
  assert.match(insert.options.headers.Prefer, /resolution=ignore-duplicates/);
  assert.deepEqual(JSON.parse(insert.options.body), { id: USER_ID, nome: 'Maria' });
  assert.match(read.url, new RegExp(`/rest/v1/profili\\?id=eq\\.${USER_ID}&select=nome,ruolo,chiuso_il$`));
});

test('an existing user gets the stored name and role', async () => {
  const { response } = await call(request(await token()), {
    fetchOptions: { stored: { nome: 'Marina', ruolo: 'artista' } },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { nome: 'Marina', email: 'maria@example.com', ruolo: 'artista', chiuso: false, riapribile_fino: null, da_confermare: false });
});

test('the insert never sets ruolo, whatever the token claims', async () => {
  const { calls } = await call(request(await token({ ruolo: 'sviluppatore', user_metadata: { nome: 'M', ruolo: 'gestore' } })));
  assert.deepEqual(Object.keys(JSON.parse(calls[0].options.body)).sort(), ['id', 'nome']);
});

test('the email comes from the token', async () => {
  const { response } = await call(request(await token({ email: 'vero@example.com' })));
  assert.equal((await response.json()).email, 'vero@example.com');
});

test('without a name the email local part is used', async () => {
  const { calls } = await call(request(await token({ user_metadata: {} })));
  assert.equal(JSON.parse(calls[0].options.body).nome, 'maria');
});

test('nomeProfilo trims, strips control characters and cuts to 100', () => {
  assert.equal(nomeProfilo('  Ma\u0007ria\n ', 'x@y.it'), 'Maria');
  assert.equal(nomeProfilo('a'.repeat(150), 'x@y.it'), 'a'.repeat(100));
  assert.equal(nomeProfilo(' \t ', 'giulia@example.com'), 'giulia');
  assert.equal(nomeProfilo(undefined, 'giulia@example.com'), 'giulia');
});

test('403 for a foreign origin', async () => {
  const { response } = await call(request(await token(), { origin: 'https://evil.example' }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('405 for POST', async () => {
  const { response } = await call(request(await token(), { method: 'POST', origin: ORIGIN }));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('404 for an unknown path under /api/account/', async () => {
  const { response } = await call(request(await token(), { path: '/api/account/altro' }));
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('404 in coming-soon builds, before any check', async () => {
  const { response, calls } = await call(request(await token()), { env: baseEnv({ IS_COMING_SOON: true }) });
  assert.equal(response.status, 404);
  assert.equal(calls.length, 0);
});

for (const [label, fetchOptions] of [
  ['the insert fails', { insertOk: false }],
  ['the read fails', { readOk: false }],
  ['the network throws', { throws: true }],
]) {
  test(`502 when ${label}, with nothing about the cause`, async () => {
    const { response } = await call(request(await token()), { fetchOptions });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { errore: 'servizio' });
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });
}

test('502 when the secret key is missing', async () => {
  const { response } = await call(request(await token()), { env: baseEnv({ SUPABASE_SECRET_KEY_DEV: undefined }) });
  assert.equal(response.status, 502);
});

test('verificaAccesso returns the id, email and given name', async () => {
  const utente = await verificaAccesso(request(await token()), baseEnv(), { jwks });
  assert.deepEqual(utente, { id: USER_ID, email: 'maria@example.com', nomeIndicato: 'Maria' });
});

test('verificaAccesso checks the prod issuer on prod builds', async () => {
  assert.equal(await verificaAccesso(request(await token()), baseEnv({ TARGET: 'prod' }), { jwks }), null);
  const prod = await token({}, { issuer: 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co/auth/v1' });
  assert.equal((await verificaAccesso(request(prod), baseEnv({ TARGET: 'prod' }), { jwks }))?.id, USER_ID);
});

test('handleAccount works when called directly', async () => {
  const { fetchImpl } = makeFetch();
  const response = await handleAccount(request(await token()), baseEnv(), { fetchImpl, jwks });
  assert.equal(response.status, 200);
});

// ---- 0.6-T6: preferences, linking, requests, closing ----

const QUADRI = {
  maiko: { numero: 13, titolo: 'Maiko' },
  'lago-di-braies': { numero: 10, titolo: 'Lago di Braies' },
  ulivi: { numero: 2, titolo: 'Ulivi' },
};
const CATALOGO = { maiko: { numero: 13, titolo: 'Maiko', prezzo_eur: 200 }, 'lago-di-braies': { numero: 10, titolo: 'Lago di Braies', prezzo_eur: null } };
const ADESSO = Date.parse('2026-11-02T12:00:00Z');
const giorniFa = (n) => new Date(ADESSO - n * 24 * 60 * 60 * 1000).toISOString();

/** A fake Supabase (REST + the Auth admin user) with rows kept in memory. */
function supabase({ profilo = { nome: 'Maria', ruolo: 'utente', chiuso_il: null }, preferenze = null, user, tabelle = {}, guasto = null } = {}) {
  const db = {
    profilo: profilo ? { ...profilo } : null,
    preferenze,
    tabelle: { contact_messages: [], purchase_requests: [], commission_requests: [], indirizzi: [], ...structuredClone(tabelle) },
  };
  const calls = [];
  const ok = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status });
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(String(input));
    const method = options.method ?? 'GET';
    calls.push({ url: String(input), method, options, body: options.body ? JSON.parse(options.body) : undefined });
    if (guasto && guasto(url, method)) return new Response('{}', { status: 500 });
    const path = url.pathname;
    if (path === `/auth/v1/admin/users/${USER_ID}`) {
      return ok(user ?? { id: USER_ID, email: 'maria@example.com', email_confirmed_at: '2026-11-01T10:00:00Z' });
    }
    if (path === '/rest/v1/profili') {
      if (method === 'POST') {
        db.profilo ??= { nome: JSON.parse(options.body).nome, ruolo: 'utente', chiuso_il: null };
        return ok(null, 201);
      }
      if (method === 'PATCH') {
        Object.assign(db.profilo, JSON.parse(options.body));
        return options.headers.Prefer === 'return=representation' ? ok([db.profilo]) : ok(null, 204);
      }
      return ok(db.profilo ? [db.profilo] : []);
    }
    if (path === '/rest/v1/preferenze') {
      if (method === 'POST') {
        // ignore-duplicates: a missing row gets its defaults, an existing one is left alone.
        db.preferenze ??= { piace: [], carrello: [], visti: [], diario: [], aiuto_muro: false };
        return ok(null, 201);
      }
      if (method === 'PATCH') {
        if (!db.preferenze) return ok([]);
        const { aggiornato_il: _a, ...riga } = JSON.parse(options.body);
        Object.assign(db.preferenze, riga);
        return ok([db.preferenze]);
      }
      return ok(db.preferenze ? [db.preferenze] : []);
    }
    if (path === '/rest/v1/rpc/sblocca_sconti') return ok({ sconti: [{ tipo: 'quadri', percento: 5, codice: null, stato: 'bloccato', sbloccato_il: null, quadro: null }], nuovi: [] });
    const tabella = path.replace('/rest/v1/', '');
    const righe = db.tabelle[tabella];
    if (!righe) return ok({}, 404);
    const q = url.searchParams;
    if (method === 'PATCH') {
      const ids = (q.get('id') ?? '').replace(/^in\.\(|\)$/g, '').split(',');
      const toccate = righe.filter((r) => ids.includes(r.id) && r.utente_id == null);
      for (const r of toccate) r.utente_id = JSON.parse(options.body).utente_id;
      return ok(toccate.map((r) => ({ id: r.id })));
    }
    // A superset on purpose for `ilike`: every unlinked row. The Worker must re-check the email exactly.
    if (q.get('utente_id') === 'is.null') return ok(righe.filter((r) => r.utente_id == null).map(({ id, email }) => ({ id, email })));
    return ok(righe.filter((r) => r.utente_id === USER_ID).sort((a, b) => String(b.created_at).localeCompare(a.created_at)));
  };
  return { fetchImpl, calls, db };
}

function richiesta(bearer, path, { method = 'GET', body, origin, contentType = 'application/json' } = {}) {
  const headers = {};
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = contentType;
  return new Request(`${ORIGIN}/api/account/${path}`, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
}

async function chiama(req, sb = supabase(), { env = baseEnv() } = {}) {
  const response = await handleApiRequest(req, env, { fetchImpl: sb.fetchImpl, jwks, quadri: QUADRI, catalogo: CATALOGO, pagine: ['uno', 'due'], diario: [{ id: 'uno' }, { id: 'due' }, { id: 'nascosta' }], now: () => ADESSO, testi: { 'dimmi.tecnica.olio': 'Olio' } });
  return { response, json: await response.json().catch(() => null), sb };
}

const PERCORSI = [
  ['POST', 'nome'],
  ['GET', 'preferenze'],
  ['PUT', 'preferenze'],
  ['GET', 'sconti'],
  ['POST', 'collega'],
  ['GET', 'richieste'],
  ['POST', 'risposta'],
  ['GET', 'chat'],
  ['POST', 'chat'],
  ['GET', 'indirizzo'],
  ['POST', 'indirizzo'],
  ['GET', 'regalo'],
  ['POST', 'regalo'],
  ['POST', 'chiudi'],
  ['POST', 'riapri'],
];
const corpoDi = (method) => (method === 'GET' ? undefined : method === 'PUT' ? { piace: [], carrello: [], visti: [], aiuto_muro: false } : {});

for (const [method, path] of PERCORSI) {
  test(`${method} /${path}: 401 without a token, no-store, no Supabase call`, async () => {
    const { response, sb } = await chiama(richiesta(null, path, { method, body: corpoDi(method) }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(sb.calls.length, 0);
  });

  test(`${method} /${path}: 403 for a foreign origin`, async () => {
    const { response } = await chiama(richiesta(await token(), path, { method, origin: 'https://evil.example', body: corpoDi(method) }));
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });
}

test('405 for a wrong method on a known path', async () => {
  const { response } = await chiama(richiesta(await token(), 'richieste', { method: 'POST', body: {} }));
  assert.equal(response.status, 405);
});

test('POST and PUT take JSON bodies only, capped at 16 KiB (64 KiB for /preferenze)', async () => {
  const t = await token();
  assert.equal((await chiama(richiesta(t, 'chiudi', { method: 'POST', body: 'x=1', contentType: 'application/x-www-form-urlencoded' }))).response.status, 415);
  assert.equal((await chiama(richiesta(t, 'chiudi', { method: 'POST', body: '[1]' }))).response.status, 400);
  assert.equal((await chiama(richiesta(t, 'collega', { method: 'POST', body: { x: 'a'.repeat(17 * 1024) } }))).response.status, 413);
  const grande = { piace: Array.from({ length: 2500 }, () => 'ulivi'), carrello: [], visti: [], aiuto_muro: false };
  assert.ok(JSON.stringify(grande).length > 16 * 1024 && JSON.stringify(grande).length < 64 * 1024);
  assert.equal((await chiama(richiesta(t, 'preferenze', { method: 'PUT', body: grande }))).response.status, 200);
  const enorme = { ...grande, visti: Array.from({ length: 9000 }, () => 'lago-di-braies') };
  assert.equal((await chiama(richiesta(t, 'preferenze', { method: 'PUT', body: enorme }))).response.status, 413);
});

test('GET /profilo of a closed account: chiuso and the date until it can be reopened', async () => {
  const sb = supabase({ profilo: { nome: 'Maria', ruolo: 'utente', chiuso_il: '2026-11-01T08:00:00.000Z' } });
  const { json } = await chiama(richiesta(await token(), 'profilo'), sb);
  assert.deepEqual(json, { nome: 'Maria', email: 'maria@example.com', ruolo: 'utente', chiuso: true, riapribile_fino: '2026-12-01T08:00:00.000Z', da_confermare: false });
});

test('POST /nome (0.9.1-T3): only the name of the signed-in user, on one line; a missing profile is made first', async () => {
  const sb = supabase({ profilo: null });
  const { response, json } = await chiama(richiesta(await token({ user_metadata: { nome: '' } }), 'nome', { method: 'POST', body: { nome: ' Maria\nRossi ', ruolo: 'gestore' } }), sb);
  assert.deepEqual([response.status, json], [200, { nome: 'Maria Rossi' }]);
  const scritta = sb.calls.find((c) => c.method === 'PATCH');
  assert.deepEqual(scritta.body, { nome: 'Maria Rossi' });
  assert.ok(scritta.url.includes(`id=eq.${USER_ID}`));
  assert.equal(sb.db.profilo.ruolo, 'utente');
  for (const nome of [undefined, 3, '  ', 'x'.repeat(101)]) {
    const no = await chiama(richiesta(await token(), 'nome', { method: 'POST', body: { nome } }));
    assert.deepEqual([no.response.status, no.json], [400, { errore: 'nome' }]);
    assert.ok(!no.sb.calls.some((c) => c.method === 'PATCH'));
  }
});

test('GET /preferenze: empty lists without a row, the stored row otherwise', async () => {
  assert.deepEqual((await chiama(richiesta(await token(), 'preferenze'), supabase())).json, { piace: [], carrello: [], visti: [], diario: [], aiuto_muro: false });
  const sb = supabase({ preferenze: { piace: ['maiko'], carrello: [], visti: ['maiko'], diario: ['uno'], aiuto_muro: true } });
  assert.deepEqual((await chiama(richiesta(await token(), 'preferenze'), sb)).json, { piace: ['maiko'], carrello: [], visti: ['maiko'], diario: ['uno'], aiuto_muro: true });
});

test('PUT /preferenze keeps known slugs only, the cart only for paintings that can be requested, no duplicates, and answers what it stored', async () => {
  const body = { piace: ['ulivi', 'maiko', 'ulivi', 'ignoto', 7], carrello: ['maiko', 'ulivi', 'lago-di-braies'], visti: ['ulivi', 'ignoto'], aiuto_muro: true };
  const { response, json, sb } = await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(json, { piace: ['ulivi', 'maiko'], carrello: ['maiko', 'lago-di-braies'], visti: ['ulivi'], diario: [], aiuto_muro: true });
  // Exactly two writes, in this order: insert-if-missing, then update the allowed columns.
  const scritture = sb.calls.filter((c) => c.url.includes('/rest/v1/preferenze'));
  assert.deepEqual(scritture.map((c) => c.method), ['POST', 'PATCH']);
  const [insert, patch] = scritture;
  assert.equal(new URL(insert.url).search, '');
  assert.equal(insert.options.headers.Prefer, 'resolution=ignore-duplicates,return=minimal');
  assert.deepEqual(insert.body, { id: USER_ID });
  assert.equal(new URL(patch.url).searchParams.get('id'), `eq.${USER_ID}`);
  assert.equal(patch.options.headers.Prefer, 'return=representation');
  assert.deepEqual(patch.body, { piace: ['ulivi', 'maiko'], carrello: ['maiko', 'lago-di-braies'], visti: ['ulivi'], aiuto_muro: true, aggiornato_il: new Date(ADESSO).toISOString() });
  assert.ok(!sb.calls.some((c) => /resolution=merge|on_conflict/.test(`${c.url} ${c.options.headers?.Prefer ?? ''}`)));
});

test('the diary (0.9): known pages only; a page opened before 0.9 sends none and takes none away', async () => {
  const base = { piace: [], carrello: [], visti: [], aiuto_muro: false };
  const sb = supabase({ preferenze: { ...base, diario: ['due'] } });
  const { json } = await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body: base }), sb);
  assert.deepEqual(json.diario, ['due']);
  assert.deepEqual((await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body: { ...base, diario: ['uno', 'altra', 'uno', 3, 'nascosta'] } }), sb)).json.diario, ['uno', 'nascosta'], 'a hidden page stays read');
  assert.equal((await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body: { ...base, diario: 'uno' } }), sb)).response.status, 400);
});

test('GET /sconti (0.9): what the database answers and how far the visitor is', async () => {
  const sb = supabase({ preferenze: { piace: [], carrello: [], visti: ['maiko', 'tolto'], diario: ['uno'], aiuto_muro: false } });
  const { response, json } = await chiama(richiesta(await token(), 'sconti'), sb);
  assert.equal(response.status, 200);
  assert.equal(json.sconti[0].stato, 'bloccato');
  assert.deepEqual([json.nuovi, json.quadri, json.diario], [[], { fatti: 1, su: Object.keys(QUADRI).length }, { fatti: 1, su: 2 }]);
  assert.deepEqual(sb.calls.find((c) => c.url.includes('rpc/sblocca_sconti')).body, { p_utente: USER_ID, p_quadri: Object.keys(QUADRI), p_pagine: ['uno', 'due'] });
  assert.equal((await chiama(richiesta(await token(), 'sconti'), supabase({ guasto: (url) => url.pathname.includes('sblocca') }))).response.status, 502);
});

test('PUT /preferenze updates an existing row and keeps one', async () => {
  const sb = supabase({ preferenze: { piace: ['maiko'], carrello: [], visti: [], aiuto_muro: false } });
  const { response, json } = await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body: { piace: ['ulivi'], carrello: [], visti: [], aiuto_muro: false } }), sb);
  assert.equal(response.status, 200);
  assert.deepEqual(json.piace, ['ulivi']);
  assert.deepEqual(sb.db.preferenze.piace, ['ulivi']);
});

test('PUT /preferenze answers 502 when the insert or the update fails, or the update returns no row', async () => {
  for (const guasto of [
    (url, method) => url.pathname === '/rest/v1/preferenze' && method === 'PATCH',
    (url, method) => url.pathname === '/rest/v1/preferenze' && method === 'POST',
  ]) {
    const { response, json } = await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body: corpoDi('PUT') }), supabase({ guasto }));
    assert.equal(response.status, 502);
    assert.deepEqual(json, { errore: 'servizio' });
  }
  // An empty answer from the update (no row matched) is a failure too.
  const sb = supabase();
  const fetchImpl = async (input, options = {}) => (new URL(String(input)).pathname === '/rest/v1/preferenze' && options.method === 'PATCH' ? new Response('[]', { status: 200 }) : sb.fetchImpl(input, options));
  const response = await handleApiRequest(richiesta(await token(), 'preferenze', { method: 'PUT', body: corpoDi('PUT') }), baseEnv(), { fetchImpl, jwks, quadri: QUADRI, catalogo: CATALOGO, now: () => ADESSO });
  assert.equal(response.status, 502);
});

test('PUT /preferenze caps the lists at 500, 20 and 2000', async () => {
  const quadri = Object.fromEntries(Array.from({ length: 2100 }, (_, i) => [`q${i}`, { numero: i, titolo: `Q${i}` }]));
  const catalogo = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`q${i}`, { numero: i, titolo: `Q${i}`, prezzo_eur: 10 }]));
  const lista = (n) => Array.from({ length: n }, (_, i) => `q${i}`);
  const sb = supabase();
  const response = await handleApiRequest(
    richiesta(await token(), 'preferenze', { method: 'PUT', body: { piace: lista(600), carrello: lista(30), visti: lista(2100), aiuto_muro: false } }),
    baseEnv(),
    { fetchImpl: sb.fetchImpl, jwks, quadri, catalogo },
  );
  const json = await response.json();
  assert.deepEqual([json.piace.length, json.carrello.length, json.visti.length], [500, 20, 2000]);
});

test('PUT /preferenze refuses a body that is not the four values', async () => {
  for (const body of [{}, { piace: 'maiko', carrello: [], visti: [], aiuto_muro: false }, { piace: [], carrello: [], visti: [], aiuto_muro: 'si' }]) {
    assert.equal((await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body }))).response.status, 400);
  }
});

test('PUT /preferenze creates the profile first when it is missing', async () => {
  const sb = supabase({ profilo: null });
  const { response } = await chiama(richiesta(await token(), 'preferenze', { method: 'PUT', body: corpoDi('PUT') }), sb);
  assert.equal(response.status, 200);
  assert.equal(sb.db.profilo.nome, 'Maria');
});

const RIGHE = {
  contact_messages: [
    { id: 'c1', email: 'Maria@Example.com', utente_id: null, created_at: '2026-10-01T10:00:00Z', message: 'Ciao' },
    { id: 'c2', email: 'mariaXexample.com', utente_id: null, created_at: '2026-10-02T10:00:00Z', message: 'Non mia' },
    { id: 'c3', email: 'altra@example.com', utente_id: null, created_at: '2026-10-03T10:00:00Z', message: 'Altra' },
  ],
  purchase_requests: [{ id: 'p1', email: 'maria@example.com', utente_id: null, created_at: '2026-10-04T10:00:00Z', items: [] }],
  commission_requests: [{ id: 'k1', email: 'maria@example.com', utente_id: '99999999-0000-4000-8000-000000000000', created_at: '2026-10-05T10:00:00Z' }],
};

test('POST /collega links the unlinked requests with exactly the confirmed email, case-insensitive', async () => {
  const sb = supabase({ tabelle: RIGHE });
  const { response, json } = await chiama(richiesta(await token(), 'collega', { method: 'POST', body: {} }), sb);
  assert.equal(response.status, 200);
  assert.deepEqual(json, { collegate: 2 });
  const riga = (t, id) => sb.db.tabelle[t].find((r) => r.id === id);
  assert.equal(riga('contact_messages', 'c1').utente_id, USER_ID);
  assert.equal(riga('contact_messages', 'c2').utente_id, null);
  assert.equal(riga('contact_messages', 'c3').utente_id, null);
  assert.equal(riga('purchase_requests', 'p1').utente_id, USER_ID);
  assert.notEqual(riga('commission_requests', 'k1').utente_id, USER_ID); // already someone else's
  const admin = sb.calls.find((c) => c.url.includes('/auth/v1/admin/users/'));
  assert.equal(admin.options.headers.apikey, DEV_SECRET);
  assert.equal(admin.options.headers.Authorization, undefined);
  const cerca = sb.calls.find((c) => c.url.includes('/rest/v1/contact_messages?'));
  assert.match(cerca.url, /utente_id=is\.null/);
  assert.match(decodeURIComponent(cerca.url), /email=ilike\.maria@example\.com/);
});

test('POST /collega escapes the LIKE wildcards of the email', async () => {
  const sb = supabase({ user: { id: USER_ID, email: 'ma_ria%@example.com', email_confirmed_at: '2026-11-01T10:00:00Z' } });
  await chiama(richiesta(await token({ email: 'ma_ria%@example.com' }), 'collega', { method: 'POST', body: {} }), sb);
  const cerca = sb.calls.find((c) => c.url.includes('/rest/v1/contact_messages?'));
  assert.match(decodeURIComponent(cerca.url), /email=ilike\.ma\\_ria\\%@example\.com/);
});

test('POST /collega links nothing to an account made with a request and not confirmed (0.9.1-T11)', async () => {
  const sb = supabase({ user: { id: USER_ID, email: 'maria@example.com', email_confirmed_at: '2026-11-01T10:00:00Z', app_metadata: { email_da_confermare: '2026-12-23T10:00:00Z' } }, tabelle: RIGHE });
  const { json } = await chiama(richiesta(await token({ app_metadata: { email_da_confermare: '2026-12-23T10:00:00Z' } }), 'collega', { method: 'POST', body: {} }), sb);
  assert.deepEqual(json, { collegate: 0 });
  assert.ok(sb.calls.every((c) => c.method !== 'PATCH'));
});

for (const [label, user] of [
  ['an unconfirmed email', { id: USER_ID, email: 'maria@example.com', email_confirmed_at: null }],
  ["a confirmed email that is not the token's", { id: USER_ID, email: 'nuova@example.com', email_confirmed_at: '2026-11-01T10:00:00Z' }],
]) {
  test(`POST /collega never links on ${label}`, async () => {
    const sb = supabase({ user, tabelle: RIGHE });
    const { json } = await chiama(richiesta(await token(), 'collega', { method: 'POST', body: {} }), sb);
    assert.deepEqual(json, { collegate: 0 });
    assert.ok(sb.calls.every((c) => c.method !== 'PATCH'));
    assert.ok(Object.values(sb.db.tabelle).flat().every((r) => r.utente_id !== USER_ID));
  });
}

test('POST /collega: 502 when the Auth admin read fails, nothing linked', async () => {
  const sb = supabase({ tabelle: RIGHE, guasto: (url) => url.pathname.startsWith('/auth/') });
  const { response } = await chiama(richiesta(await token(), 'collega', { method: 'POST', body: {} }), sb);
  assert.equal(response.status, 502);
  assert.ok(sb.calls.every((c) => c.method !== 'PATCH'));
});

test('GET /richieste: newest first, kind, date, summary and state only', async () => {
  const sb = supabase({
    tabelle: {
      contact_messages: [{ id: 'c1', email: 'x', utente_id: USER_ID, created_at: '2026-10-01T10:00:00Z', message: 'a'.repeat(100), page: '/segreta' }],
      purchase_requests: [
        { id: 'p1', numero: 'K7XQ2M', email: 'x', utente_id: USER_ID, created_at: '2026-10-03T10:00:00Z', paese: 'FR', citta: 'Lione', items: [{ slug: 'maiko', titolo: 'Maiko' }, { slug: 'lago', titolo: 'Lago di Braies' }] },
      ],
      commission_requests: [
        { id: 'k1', numero: 'AB23CD', email: 'x', utente_id: USER_ID, created_at: '2026-10-02T10:00:00Z', tecnica: 'olio', tecnica_altra: null, stima: { tela: { larghezzaCm: 50, altezzaCm: 40 } }, foto_path: 'segreto.jpg' },
        { id: 'k2', numero: 'EF45GH', email: 'x', utente_id: USER_ID, created_at: '2026-09-01T10:00:00Z', tecnica: 'altra', tecnica_altra: 'tempera', stima: { tela: { larghezzaCm: 30, altezzaCm: 30 } } },
      ],
    },
  });
  const { response, json } = await chiama(richiesta(await token(), 'richieste'), sb);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const indirizzo = { serve: false, scritto: false, manca: false, luogo: null };
  const senzaRisposta = { chiusa: false, nuovo: false, stato: null, percorso: [], indirizzo, quadri: [], risposte: [], scritti: [], pagamento: null };
  const commissione = { stato: 'inviata', importo_eur: null, consegna: null, pagamento_il: null, daPagare: false, spedizione: null, regalo: null, id_browser: null, percorso: [{ tappa: 1, cosa: 'rispondi', modo: 'spedizione', metodo: null, titoli: [], importo: 0 }] };
  assert.deepEqual(json, [
    { id: 'p1', tipo: 'acquisto', data: '2026-10-03T10:00:00Z', sintesi: 'Maiko, Lago di Braies', ...senzaRisposta, numero: 'K7XQ2M', indirizzo: { ...indirizzo, luogo: { paese: 'FR', citta: 'Lione' } } },
    { id: 'k1', tipo: 'commissione', data: '2026-10-02T10:00:00Z', sintesi: 'Olio, 50×40 cm', ...senzaRisposta, ...commissione, numero: 'AB23CD' },
    { id: 'c1', tipo: 'messaggio', data: '2026-10-01T10:00:00Z', sintesi: 'a'.repeat(80), ...senzaRisposta, indirizzo: null },
    { id: 'k2', tipo: 'commissione', data: '2026-09-01T10:00:00Z', sintesi: 'Tempera, 30×30 cm', ...senzaRisposta, ...commissione, numero: 'EF45GH' },
  ]);
  const letture = sb.calls.filter((c) => /contact_messages|purchase_requests|commission_requests/.test(c.url));
  assert.equal(letture.length, 3);
  assert.ok(letture.every((c) => c.url.includes(`utente_id=eq.${USER_ID}`) && c.url.includes('limit=50') && !/select=[^&]*\bemail\b/.test(c.url)));
});

test("the profile shows each painting's state now and Marina's words, nothing internal (0.7-T2, D208)", () => {
  const ora = Date.parse('2026-12-22T10:00:00Z');
  const tenuta = { stato: 'accettata', importo_eur: 250, riservata_fino: '2026-12-10T10:00:00Z' };
  const riga = {
    offerte: [
      { titolo: 'Everest', ...tenuta, pagabile_fino: '2026-12-25T10:00:00Z' },
      { titolo: 'Barca', ...tenuta, pagabile_fino: '2026-12-21T10:00:00Z' },
    ],
    inviate: [
      { creato_il: '2026-12-07T10:00:00Z', tipo: 'richiesta', testo: null, autore_id: 'segreto', esiti: [{ offerta: 'x', titolo: 'Everest', testo: 'Pesa due chili.' }, { offerta: 'y', titolo: 'Barca', testo: null }] },
      { creato_il: '2026-12-08T10:00:00Z', tipo: 'superata', testo: null, esiti: [{ titolo: 'Barca' }] },
    ],
  };
  const esito = esitoRichiesta('acquisto', riga, ora);
  assert.deepEqual(esito.quadri.map((o) => o.stato), ['accettata', 'scaduta']);
  assert.deepEqual(esito.risposte, [{ data: '2026-12-07T10:00:00Z', testo: null, quadri: [{ titolo: 'Everest', testo: 'Pesa due chili.' }] }]);
  assert.deepEqual(esitoRichiesta('commissione', { numero: 'K7XQ2M', stato: 'controproposta', importo_eur: 300, consegna_modo: 'spedizione', spedizione_eur: '18.50' }, ora), { chiusa: false, nuovo: false, stato: 'controproposta', percorso: [{ tappa: 2, cosa: 'indirizzo', modo: 'spedizione', metodo: null, titoli: [], importo: 318.5 }], numero: 'K7XQ2M', importo_eur: 300, consegna: { modo: 'spedizione', spedizione_eur: 18.5, totale_eur: 318.5 }, pagamento_il: null, daPagare: true, spedizione: null, regalo: null, id_browser: null, indirizzo: { serve: true, scritto: false, manca: true, luogo: null }, quadri: [], risposte: [], scritti: [] });
  assert.deepEqual(esitoRichiesta('messaggio', { scritti: [{ id: 'segreto', creato_il: 'x', testo: 'Sì', scelta: null }] }, ora).scritti, [{ data: 'x', testo: 'Sì', scelta: null }]);
  assert.ok(!JSON.stringify(esito).includes('pagabile_fino'), 'the 14 days are not told');
  assert.deepEqual(esito.quadri.map((o) => o.daPagare), [true, false]);
  assert.deepEqual(esito.percorso, [{ tappa: 2, cosa: 'attesa', modo: 'spedizione', metodo: null, titoli: ['Everest'], importo: 250 }]);
  // Said to be paid: not over for them, even past the 14 days.
  const detto = esitoRichiesta('acquisto', { offerte: [{ titolo: 'Barca', ...tenuta, pagabile_fino: '2026-12-21T10:00:00Z', pagamento_il: '2026-12-07T10:00:00Z' }] }, ora);
  assert.deepEqual([detto.quadri[0].stato, detto.quadri[0].daPagare, detto.percorso[0].cosa], ['accettata', false, 'pagamento']);
  // A shipment's email only says what the steps say.
  assert.deepEqual(esitoRichiesta('acquisto', { inviate: [{ creato_il: 'x', tipo: 'spedizione', corpo: 'È partito' }] }, ora).risposte, []);
  const inviata = { inviate: [{ creato_il: 'x', tipo: 'richiesta', testo: 'Breve', corpo: 'Ciao Vera, tutta l\'email', esiti: [{ titolo: 'A', testo: 'b' }] }] };
  assert.deepEqual(esitoRichiesta('acquisto', inviata, ora).risposte, [{ data: 'x', testo: "Ciao Vera, tutta l'email", quadri: [] }]);
});

test('a commission that is paid and under way offers no way to give it up, also after an old "rinuncio" (D510)', () => {
  const riga = { numero: 'K7XQ2M', stato: 'pagata', importo_eur: 300, consegna: 'ritiro', scritti: [{ creato_il: '2026-12-07T10:00:00Z', testo: null, scelta: 'rinuncia' }] };
  for (const [stato, cosa] of [['pittura', 'dipingi'], ['preparazione', 'spedisci'], ['pronta', 'viaggio'], ['consegnata', 'consegnato']]) {
    const esito = esitoRichiesta('commissione', { ...riga, spedizioni: { modo: 'ritiro', stato } }, new Date('2026-12-22T10:00:00Z').getTime());
    // The page draws "rinuncio" only inside what is still to be paid.
    assert.deepEqual([esito.daPagare, esito.percorso.map((g) => g.cosa)], [false, [cosa]]);
  }
});

test('GET /richieste: at most 50', async () => {
  const molte = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, email: 'x', utente_id: USER_ID, created_at: new Date(ADESSO - i * 1000).toISOString(), message: `m${i}` }));
  const { json } = await chiama(richiesta(await token(), 'richieste'), supabase({ tabelle: { contact_messages: molte } }));
  assert.equal(json.length, 50);
  assert.equal(json[0].sintesi, 'm0');
});

test('POST /chiudi sets chiuso_il to now; then every endpoint but GET /profilo and POST /riapri answers 403 chiuso', async () => {
  const sb = supabase();
  const { json } = await chiama(richiesta(await token(), 'chiudi', { method: 'POST', body: {} }), sb);
  assert.deepEqual(json, { chiuso: true, riapribile_fino: '2026-12-02T12:00:00.000Z' });
  assert.equal(sb.db.profilo.chiuso_il, new Date(ADESSO).toISOString());
  const patch = sb.calls.find((c) => c.method === 'PATCH');
  assert.deepEqual(Object.keys(patch.body), ['chiuso_il']);

  for (const [method, path] of PERCORSI.filter(([, p]) => p !== 'riapri')) {
    const { response, json: j } = await chiama(richiesta(await token(), path, { method, body: corpoDi(method) }), sb);
    assert.equal(response.status, 403, path);
    assert.deepEqual(j, { errore: 'chiuso' });
  }
  assert.equal((await chiama(richiesta(await token(), 'profilo'), sb)).json.chiuso, true);
});

test('POST /riapri within 30 days clears chiuso_il; after 30 days it is refused', async () => {
  const sb = supabase({ profilo: { nome: 'Maria', ruolo: 'utente', chiuso_il: giorniFa(29) } });
  const { json } = await chiama(richiesta(await token(), 'riapri', { method: 'POST', body: {} }), sb);
  assert.deepEqual(json, { chiuso: false, riapribile_fino: null });
  assert.equal(sb.db.profilo.chiuso_il, null);

  const vecchio = supabase({ profilo: { nome: 'Maria', ruolo: 'utente', chiuso_il: giorniFa(31) } });
  const { response, json: j } = await chiama(richiesta(await token(), 'riapri', { method: 'POST', body: {} }), vecchio);
  assert.equal(response.status, 403);
  assert.deepEqual(j, { errore: 'scaduto' });
  assert.ok(vecchio.calls.every((c) => c.method !== 'PATCH'));
});

test('POST /riapri on an open account changes nothing', async () => {
  const sb = supabase();
  const { json } = await chiama(richiesta(await token(), 'riapri', { method: 'POST', body: {} }), sb);
  assert.deepEqual(json, { chiuso: false, riapribile_fino: null });
  assert.ok(sb.calls.every((c) => c.method !== 'PATCH'));
});

test('502 on every endpoint when the profile cannot be read', async () => {
  for (const [method, path] of PERCORSI) {
    const sb = supabase({ guasto: (url) => url.pathname === '/rest/v1/profili' });
    const { response, json } = await chiama(richiesta(await token(), path, { method, body: corpoDi(method) }), sb);
    assert.equal(response.status, 502, path);
    assert.deepEqual(json, { errore: 'servizio' });
  }
});

test('no endpoint accepts a role: bodies and claims with ruolo never reach profili', async () => {
  const sb = supabase();
  const t = await token({ ruolo: 'sviluppatore' });
  await chiama(richiesta(t, 'preferenze', { method: 'PUT', body: { ...corpoDi('PUT'), ruolo: 'gestore' } }), sb);
  await chiama(richiesta(t, 'chiudi', { method: 'POST', body: { ruolo: 'gestore' } }), sb);
  await chiama(richiesta(t, 'riapri', { method: 'POST', body: { ruolo: 'gestore' } }), sb);
  const scritture = sb.calls.filter((c) => c.method !== 'GET' && c.body);
  assert.ok(scritture.length > 0);
  assert.ok(scritture.every((c) => !('ruolo' in c.body)));
  assert.equal(sb.db.profilo.ruolo, 'utente');
});

test('verificaAccesso with profilo: the row and chiuso; it throws when the read fails', async () => {
  const sb = supabase({ profilo: { nome: 'Maria', ruolo: 'utente', chiuso_il: giorniFa(1) } });
  const u = await verificaAccesso(request(await token()), baseEnv(), { jwks, fetchImpl: sb.fetchImpl }, { profilo: true });
  assert.equal(u.chiuso, true);
  assert.equal(u.profilo.nome, 'Maria');
  const giu = supabase({ guasto: () => true });
  await assert.rejects(verificaAccesso(request(await token()), baseEnv(), { jwks, fetchImpl: giu.fetchImpl }, { profilo: true }));
});

test('utenteCollegabile: the id for an open profile; null for no token, a bad or expired token, a closed or missing profile, or a failed read', async () => {
  const deps = (sb) => ({ jwks, fetchImpl: sb.fetchImpl });
  assert.equal(await utenteCollegabile(request(await token()), baseEnv(), deps(supabase())), USER_ID);
  assert.equal(await utenteCollegabile(request(null), baseEnv(), deps(supabase())), null);
  assert.equal(await utenteCollegabile(request(await token({}, { key: otherKey })), baseEnv(), deps(supabase())), null);
  assert.equal(await utenteCollegabile(request(await token({}, { expires: Math.floor(Date.now() / 1000) - 60 })), baseEnv(), deps(supabase())), null);
  assert.equal(await utenteCollegabile(request(await token()), baseEnv(), deps(supabase({ profilo: { nome: 'M', ruolo: 'utente', chiuso_il: giorniFa(1) } }))), null);
  assert.equal(await utenteCollegabile(request(await token()), baseEnv(), deps(supabase({ profilo: null }))), null);
  assert.equal(await utenteCollegabile(request(await token()), baseEnv(), deps(supabase({ guasto: () => true }))), null);
  assert.equal(await utenteCollegabile(request(await token()), baseEnv({ SUPABASE_SECRET_KEY_DEV: undefined }), deps(supabase())), null);
});

test('pure helpers: riapribileFino, pulisciPreferenze, sintesiRichiesta', () => {
  assert.equal(riapribileFino(null), null);
  assert.equal(riapribileFino('2026-11-01T00:00:00Z'), '2026-12-01T00:00:00.000Z');
  assert.equal(pulisciPreferenze(null), null);
  assert.equal(Array.from(sintesiRichiesta('messaggio', { message: 'é'.repeat(90) })).length, 80);
  assert.equal(sintesiRichiesta('commissione', { tecnica: 'decidi', stima: {} }, { testi: { 'dimmi.tecnica.decidi': 'Decidi tu' } }), 'Decidi tu');
});

test('an oversized body is refused without being read to the end (0.6-T9)', async () => {
  let letti = 0;
  const pezzo = new Uint8Array(8 * 1024).fill(32);
  const body = new ReadableStream({
    pull(controller) {
      letti += 1;
      if (letti > 1000) controller.close();
      else controller.enqueue(pezzo);
    },
  });
  const req = new Request(`${ORIGIN}/api/account/chiudi`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' });
  assert.equal(await readBodyCapped(req, 16 * 1024), null);
  assert.ok(letti < 10, `${letti} chunks read`);
  const dichiarato = new Request(`${ORIGIN}/api/contact`, { method: 'POST', headers: { 'Content-Length': '99999999' }, body: 'x' });
  assert.equal(await readBodyCapped(dichiarato), null);
  const accenti = new Request(`${ORIGIN}/api/contact`, { method: 'POST', body: 'è'.repeat(100) });
  assert.equal(await readBodyCapped(accenti, 200), 'è'.repeat(100));
});

test('no Worker file uses a merge-duplicates upsert (0.6-T6b, ADR-014)', () => {
  const cartella = new URL('./', import.meta.url);
  for (const file of readdirSync(cartella).filter((f) => /\.m?js$/.test(f) && !f.endsWith('.test.mjs'))) {
    const codice = readFileSync(new URL(file, cartella), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
    assert.ok(!codice.includes('merge-duplicates'), file);
  }
});

// ---- Everything the customer has to say, in one send (0.9.1-T4, D389) ----

const RICHIESTA_ID = '22222222-2222-4222-8222-222222222222';
const OFFERTA_ID = '33333333-3333-4333-8333-333333333333';
const INVIO_ID = '44444444-4444-4444-8444-444444444444';
const CASA = { destinatario: ' Vera Rossi ', via: 'Via Roma 1', cap: '00100', citta: 'Roma', provincia: 'RM', paese: 'IT', telefono: '', note: '' };
const NIENTE_DI_NUOVO = { gia: true, nome: 'Vera', email: 'delivered@resend.dev', pagato: false, importo_eur: null, quadri: [], indirizzo: false, scritto: false };
const PAGATO = { gia: false, pagato: true, importo_eur: 150, quadri: ['Maiko'] };

/** The one route, over a database function that answers `rpc`. `chiamate`: the function, then the email. */
async function risponde(body, { rpc = {}, stato = 200, offerte = [], limiteRisposte = createMemoryRateLimiter({ max: 99 }) } = {}) {
  const chiamate = [];
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/profili?')) return new Response(JSON.stringify([{ nome: 'Vera', ruolo: 'utente', chiuso_il: null }]));
    if (u.includes('_requests?')) return new Response(JSON.stringify([{ numero: 'K7XQ2M', offerte }]));
    chiamate.push({ url: u, body: JSON.parse(options.body) });
    return new Response(JSON.stringify(u.includes('/rpc/') ? { ...NIENTE_DI_NUOVO, ...rpc } : {}), { status: u.includes('/rpc/') ? stato : 200 });
  };
  const response = await handleApiRequest(richiesta(await token(), 'risposta', { method: 'POST', body: { id: INVIO_ID, tipo: 'acquisto', richiesta: RICHIESTA_ID, ...body } }), baseEnv(ENV_EMAIL), { fetchImpl, jwks, testi: TESTI, limiteRisposte });
  return { stato: response.status, dati: await response.json(), chiamate };
}

test('POST /risposta: payment and words go to the database together, and Marina gets one email', async () => {
  const { stato, dati, chiamate } = await risponde(
    { metodo: 'iban', offerte: [OFFERTA_ID], testo: '  Grazie!\u0000\nQuando parte? ', iban: 'IT60X0542811101000000123456', p_utente: 'altro' },
    { rpc: { ...PAGATO, scritto: true } },
  );
  assert.deepEqual([stato, dati], [200, { gia: false }]);
  assert.match(chiamate[0].url, /rpc\/rispondi_da_cliente$/);
  assert.deepEqual(chiamate[0].body, { p_id: INVIO_ID, p_utente: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA_ID, p_metodo: 'iban', p_offerte: [OFFERTA_ID], p_testo: 'Grazie!\nQuando parte?', p_scelta: null });
  assert.equal(chiamate.length, 2);
  const { to, reply_to, subject, text, html } = chiamate[1].body;
  assert.deepEqual([to, reply_to, subject], [[ENV_EMAIL.EMAIL_ARTISTA], 'delivered@resend.dev', 'Vera dice di aver pagato']);
  assert.match(text, /Maiko[^]*150 €[^]*bonifico[^]*Quando parte\?/);
  assert.ok(text.includes(`/area-artista/posta/#acquisto/${RICHIESTA_ID}`));
  assert.doesNotMatch(text, /IT60|undefined|\{/);
  assert.ok(text.includes('K7XQ2M') && html.includes('K7XQ2M'), 'the order number');
});

test('POST /risposta: each part can go alone, and the email says only what is new', async () => {
  const oggetto = async (body, rpc) => {
    const { stato, chiamate } = await risponde(body, { rpc: { gia: false, ...rpc } });
    assert.deepEqual([stato, chiamate.length], [200, 2]);
    assert.doesNotMatch(chiamate[1].body.text, /undefined|null|\{/);
    return chiamate[1].body;
  };
  assert.equal((await oggetto({ metodo: 'paypal', offerte: [OFFERTA_ID] }, PAGATO)).subject, 'Vera dice di aver pagato');
  assert.equal((await oggetto({ tipo: 'commissione', metodo: 'paypal' }, { ...PAGATO, quadri: [] })).subject, 'Vera dice di aver pagato');
  const si = await oggetto({ scelta: 'accetta' }, { scritto: true });
  assert.equal(si.subject, 'Vera ti ha scritto dal sito');
  assert.match(si.text, /vuole andare avanti/);
  // The payment was already known: only the words are news.
  const parole = await oggetto({ metodo: 'iban', offerte: [OFFERTA_ID], testo: 'Ecco' }, { scritto: true });
  assert.equal(parole.subject, 'Vera ti ha scritto dal sito');
  assert.doesNotMatch(parole.text, /bonifico/);
});

test('POST /risposta: a "rinuncio" tells Marina which paintings are free, and that nothing is left to do (D486)', async () => {
  const offerte = [{ titolo: 'Maiko', stato: 'rinunciata' }, { titolo: 'Everest', stato: 'accettata' }];
  const { subject, text } = (await risponde({ scelta: 'rinuncia' }, { rpc: { gia: false, scritto: true }, offerte })).chiamate[1].body;
  assert.equal(subject, 'Vera ha rinunciato');
  assert.match(text, /Quadri: Maiko\n[^]*Non devi fare niente/);
  assert.doesNotMatch(text, /Everest|undefined|\{/);
  // A commission is still hers to close.
  const lavoro = (await risponde({ tipo: 'commissione', scelta: 'rinuncia' }, { rpc: { gia: false, scritto: true }, offerte: undefined })).chiamate[1].body;
  assert.equal(lavoro.subject, 'Vera ti ha scritto dal sito');
  assert.match(lavoro.text, /Ha cambiato idea: rinuncia\./);
});

test('POST /risposta: sent twice makes no second email; refusals keep their meaning', async () => {
  const gia = await risponde({ testo: 'Ciao' });
  assert.deepEqual([gia.dati, gia.chiamate.length], [{ gia: true }, 1]);
  for (const [message, atteso] of [['stato', 409], ['non_trovata', 404], ['risposta', 400], ['limite', 429], ['altro', 502]]) assert.equal((await risponde({ testo: 'x' }, { rpc: { code: 'P0001', message }, stato: 400 })).stato, atteso, message);
});

test('POST /risposta: a wrong body never reaches the database', async () => {
  const paga = { metodo: 'iban', offerte: [OFFERTA_ID] };
  for (const storto of [
    {},
    { testo: ' \n ' },
    { testo: 'a'.repeat(2001) },
    { scelta: 'pagata' },
    { testo: 'x', tipo: 'altro' },
    { testo: 'x', richiesta: 'x' },
    { testo: 'x', id: 'x' },
    { testo: 'x', offerte: [OFFERTA_ID] },
    { ...paga, metodo: 'carta' },
    { metodo: 'iban' },
    { ...paga, offerte: [] },
    { ...paga, offerte: ['x'] },
    { ...paga, offerte: [OFFERTA_ID, OFFERTA_ID] },
    { ...paga, tipo: 'commissione' },
    { tipo: 'messaggio', metodo: 'iban' },
    // The address came with the offer (D400).
    { testo: 'x', indirizzo: CASA },
    { indirizzo: CASA },
    { ...paga, scelta: 'accetta' },
  ]) {
    const { stato, chiamate } = await risponde(storto);
    assert.deepEqual([stato, chiamate.length], [400, 0], JSON.stringify(storto));
  }
});

test('POST /risposta: an account cannot fill her mailbox', async () => {
  const limiteRisposte = createMemoryRateLimiter({ max: 2 });
  const stati = [];
  for (let i = 0; i < 3; i++) stati.push((await risponde({ scelta: 'accetta' }, { limiteRisposte })).stato);
  assert.deepEqual(stati, [200, 200, 429]);
});

// ---- The delivery address and the shipment (0.8-T2, D307, D343) ----

/** The address route: `righe` answers the reads, `rpc` the database function. */
async function indirizzo({ body, query = '', righe = [], rpc = [204, null] } = {}) {
  const chiamate = [];
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/profili?')) return new Response(JSON.stringify([{ nome: 'Vera', ruolo: 'utente', chiuso_il: null }]));
    chiamate.push({ url: u, body: options.body ? JSON.parse(options.body) : null });
    if (u.includes('/rpc/')) return new Response(rpc[1] && JSON.stringify(rpc[1]), { status: rpc[0] });
    return new Response(JSON.stringify(righe));
  };
  const response = await handleApiRequest(richiesta(await token(), `indirizzo${query}`, { method: body ? 'POST' : 'GET', body }), baseEnv(), { fetchImpl, jwks, testi: TESTI });
  return { stato: response.status, dati: await response.json(), chiamate, cache: response.headers.get('Cache-Control') };
}

test('GET /indirizzo: only the signed-in owner of the request can match a row, and it is never cached', async () => {
  const { dati, chiamate, cache } = await indirizzo({ query: `?tipo=acquisto&id=${RICHIESTA_ID}`, righe: [{ via: 'Via Roma 1' }] });
  assert.deepEqual([dati, cache], [{ indirizzo: { via: 'Via Roma 1' } }, 'no-store']);
  assert.ok(chiamate[0].url.includes(`richiesta_id=eq.${RICHIESTA_ID}&utente_id=eq.${USER_ID}&select=destinatario,`));
  assert.equal((await indirizzo({ query: `?tipo=commissione&id=${RICHIESTA_ID}` })).dati.indirizzo, null);
  for (const query of ['', '?tipo=messaggio&id=' + RICHIESTA_ID, '?tipo=acquisto&id=x', '?tipo=toString&id=' + RICHIESTA_ID]) {
    const no = await indirizzo({ query });
    assert.deepEqual([no.stato, no.chiamate.length], [400, 0], query);
  }
});

test('POST /indirizzo: takes the address away, or writes the one that did not come with the offer (D447)', async () => {
  const body = { tipo: 'acquisto', id: RICHIESTA_ID, dati: null };
  const via = await indirizzo({ body });
  assert.deepEqual([via.stato, via.dati], [200, { indirizzo: null }]);
  assert.deepEqual(via.chiamate.at(-1).body, { p_utente: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA_ID, p_dati: null });
  for (const [message, atteso] of [['non_trovata', 404], ['stato', 409], ['paese', 409], ['altro', 502]]) assert.equal((await indirizzo({ body, rpc: [400, { code: 'P0001', message }] })).stato, atteso, message);
  const scritto = await indirizzo({ body: { ...body, dati: CASA } });
  assert.equal(scritto.stato, 200);
  assert.deepEqual(scritto.chiamate.at(-1).body.p_dati, scritto.dati.indirizzo);
  for (const storto of [{ tipo: 'acquisto', id: RICHIESTA_ID }, { ...body, dati: 'casa' }, { ...body, dati: { ...CASA, via: '' } }, { ...body, dati: { ...CASA, paese: 'US' } }]) {
    const no = await indirizzo({ body: storto });
    assert.deepEqual([no.stato, no.chiamate.length], [400, 0]);
  }
});

test("GET /luogo: the last address the account wrote, else country and town of its last request (D390, D400)", async () => {
  const chiede = async (tabelle) => {
    const { json, sb } = await chiama(richiesta(await token(), 'luogo'), supabase({ tabelle }));
    const letture = sb.calls.filter((c) => /_requests|indirizzi/.test(c.url));
    assert.ok(letture.length === (tabelle.indirizzi ? 1 : 3) && letture.every((c) => c.url.includes(`utente_id=eq.${USER_ID}`) && c.url.includes('limit=1')));
    return json;
  };
  const acquisto = { id: 'p', utente_id: USER_ID, created_at: '2026-10-03T10:00:00Z', paese: 'FR', citta: 'Lione' };
  const commissione = { id: 'k', utente_id: USER_ID, created_at: '2026-10-04T10:00:00Z', consegna: 'spedizione', comune: 'Perugia', paese: null, citta: null };
  assert.deepEqual(await chiede({ purchase_requests: [acquisto], commission_requests: [] }), { luogo: { paese: 'FR', citta: 'Lione' } });
  assert.deepEqual(await chiede({ purchase_requests: [acquisto], commission_requests: [commissione] }), { luogo: { paese: 'IT', citta: 'Perugia' } });
  assert.deepEqual(await chiede({ purchase_requests: [], commission_requests: [] }), { luogo: null });
  const casa = { via: 'Via Roma 1', cap: '00100', citta: 'Roma', provincia: 'RM', paese: 'IT', telefono: null, note: null };
  assert.deepEqual(await chiede({ indirizzi: [{ ...casa, utente_id: USER_ID }], purchase_requests: [acquisto] }).then(({ luogo: { utente_id, ...luogo } }) => luogo), casa);
});

test('GET /richieste: the steps of the shipment, whether an address is there, never the address', async () => {
  const spedizioni = { id: 'segreto', modo: 'spedizione', stato: 'spedita', corriere: 'brt', codice: 'X1', link: null, eventi: [{ stato: 'spedita', creato_il: '2026-10-05T10:00:00Z', autore_id: 'segreto' }, { stato: 'preparazione', creato_il: '2026-10-04T10:00:00Z' }] };
  const tabelle = { purchase_requests: [{ id: 'p1', utente_id: USER_ID, created_at: '2026-10-03T10:00:00Z', items: [], indirizzi: { id: 'segreto' }, offerte: [{ id: 'o', titolo: 'Maiko', stato: 'pagata', spedizioni }] }] };
  const { json, sb } = await chiama(richiesta(await token(), 'richieste'), supabase({ tabelle }));
  assert.deepEqual(json[0].indirizzo, { serve: false, scritto: true, manca: false, luogo: null });
  assert.deepEqual(json[0].quadri[0].spedizione.eventi.map((e) => e.stato), ['preparazione', 'spedita']);
  assert.ok(!JSON.stringify(json).includes('segreto'));
  assert.ok(sb.calls.filter((c) => c.url.includes('indirizzi')).every((c) => c.url.includes('indirizzi(id)')));
});

// ---- The gift-wrap (0.8-T3, D308) ----

async function regalo({ body, id = RICHIESTA_ID, righe = [], aperto = true } = {}) {
  const chiamate = [];
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/profili?')) return new Response(JSON.stringify([{ nome: 'Vera', ruolo: 'utente', chiuso_il: null }]));
    chiamate.push({ url: u, body: options.body ? JSON.parse(options.body) : null });
    if (u.includes('/storage/')) return new Response(JSON.stringify({ signedURL: '/object/sign/x.jpg?token=T' }));
    return new Response(JSON.stringify(u.includes('/rpc/aggiorna') ? { gia: false } : u.includes('/rpc/') ? aperto : righe));
  };
  const response = await handleApiRequest(richiesta(await token(), body ? 'regalo' : `regalo?id=${id}`, { method: body ? 'POST' : 'GET', body }), baseEnv(), { fetchImpl, jwks, testi: TESTI });
  return { stato: response.status, dati: await response.json(), chiamate };
}

test('POST /regalo: opened for the signed-in user; a wrong body never reaches the database', async () => {
  const giusto = { tipo: 'acquisto', id: RICHIESTA_ID, offerte: [OFFERTA_ID] };
  const consegnata = { stato: 'pagata', spedizioni: { modo: 'spedizione', stato: 'consegnata' } };
  const si = await regalo({ body: { ...giusto, p_utente: 'altro' }, righe: [{ offerte: [{ id: OFFERTA_ID, ...consegnata }] }] });
  assert.ok(si.chiamate[0].url.includes(`id=eq.${RICHIESTA_ID}&utente_id=eq.${USER_ID}`));
  assert.deepEqual([si.stato, si.dati, si.chiamate.length, si.chiamate[1].body], [200, { aperto: true }, 2, { p_utente: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA_ID, p_offerte: [OFFERTA_ID] }]);
  assert.deepEqual((await regalo({ body: { tipo: 'commissione', id: RICHIESTA_ID }, righe: [consegnata], aperto: false })).dati, { aperto: false });
  for (const storto of [{ id: 'x' }, { offerte: [] }, { offerte: null }, { tipo: 'commissione' }, { tipo: 'messaggio' }]) {
    const no = await regalo({ body: { ...giusto, ...storto } });
    assert.deepEqual([no.stato, no.chiamate.length], [400, 0]);
  }
});

test('POST /regalo on its way: the buyer says it arrived, with the shipment as Marina wrote it (D461)', async () => {
  const spedizioni = { modo: 'spedizione', stato: 'spedita', corriere: 'brt', codice: 'X1', link: null };
  const { stato, chiamate } = await regalo({ body: { tipo: 'acquisto', id: RICHIESTA_ID, offerte: [OFFERTA_ID] }, righe: [{ offerte: [{ id: 'altra', stato: 'pagata' }, { id: OFFERTA_ID, stato: 'pagata', spedizioni }] }] });
  const { p_id, ...arrivo } = chiamate[1].body;
  assert.equal(stato, 200);
  assert.match(p_id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(arrivo, { p_autore: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA_ID, p_offerte: [OFFERTA_ID], p_modo: 'spedizione', p_stato: 'consegnata', p_corriere: 'brt', p_codice: 'X1', p_link: null });
  assert.ok(chiamate[2].url.endsWith('/rpc/apri_regalo'));
  const pronta = await regalo({ body: { tipo: 'commissione', id: RICHIESTA_ID }, righe: [{ stato: 'pagata', spedizioni: { modo: 'mano', stato: 'pronta' } }] });
  assert.deepEqual([pronta.chiamate[1].body.p_offerte, pronta.chiamate[1].body.p_modo], [null, 'mano']);
});

test("POST /regalo: nothing is written before it leaves, nor for someone else's", async () => {
  const body = { tipo: 'commissione', id: RICHIESTA_ID };
  for (const [righe, stato] of [[[], 404], [[{ stato: 'pagata', spedizioni: null }], 409], [[{ stato: 'pagata', spedizioni: { modo: 'mano', stato: 'preparazione' } }], 409], [[{ stato: 'accettata' }], 409]]) {
    const no = await regalo({ body, righe });
    assert.deepEqual([no.stato, no.chiamate.length], [stato, 1]);
  }
  assert.equal((await regalo({ body: { tipo: 'acquisto', id: RICHIESTA_ID, offerte: [OFFERTA_ID] }, righe: [{ offerte: [] }] })).stato, 404);
});

test("GET /regalo: the preview of one's own paid commission only", async () => {
  const si = await regalo({ righe: [{ anteprima_path: '2026-12/a-anteprima.jpg', stima: { tela: { forma: 'tondo' } } }] });
  assert.match(si.dati.anteprima, /token=T/);
  assert.equal(si.dati.tondo, true);
  assert.ok(si.chiamate[0].url.includes(`utente_id=eq.${USER_ID}&stato=eq.pagata`));
  assert.deepEqual((await regalo({ righe: [{ anteprima_path: null, stima: {} }] })).dati, { anteprima: null, tondo: false });
  assert.equal((await regalo()).stato, 404);
  assert.equal((await regalo({ id: 'x' })).stato, 400);
});

test('the profile says whether a gift box waits, from when it leaves (D460)', () => {
  const con = (stato, regalo_aperto_il = null) => ({ stato: 'pagata', regalo_aperto_il, spedizioni: { modo: 'spedizione', stato } });
  const offerte = [{ stato: 'accettata' }, { stato: 'pagata' }, con('spedita'), con('consegnata'), con('consegnata', '2026-12-22T10:00:00Z')];
  assert.deepEqual(esitoRichiesta('acquisto', { offerte }, Date.now()).quadri.map((o) => o.regalo), [null, null, 'viaggio', 'chiuso', 'aperto']);
});

test("the profile shows the discount on a painting, from the stored amounts (0.9-T3)", () => {
  const offerte = [{ stato: 'accettata', importo_eur: 127.5, sconti_offerta: { tipi: ['quadri'], percento: 15, prezzo_eur: 150, sconto_eur: 22.5 } }, { stato: 'inviata', sconti_offerta: null }];
  assert.deepEqual(esitoRichiesta('acquisto', { offerte }, Date.now()).quadri.map((o) => o.sconto), [{ tipi: ['quadri'], percento: 15, regalo: 0, prezzo_eur: 150, sconto_eur: 22.5, totale_eur: 127.5 }, null]);
});
