import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { buildItems, handleRichiesta } from './richiesta-handler.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';
import { CASI_TOKEN, USER_ID, chiaviProva, conProfilo } from './account-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const DEV_SECRET = 'sb_secret_dev_test';

const CATALOGO = {
  everest: { numero: 3, titolo: 'Everest', prezzo_eur: 150 },
  maiko: { numero: 13, titolo: 'Maiko', prezzo_eur: 200.5 },
  'senza-prezzo': { numero: 20, titolo: 'Senza prezzo', prezzo_eur: null },
};

function baseEnv(overrides = {}) {
  return { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: DEV_SECRET, ...overrides };
}

function request(body, { method = 'POST', origin = ORIGIN, contentType = 'application/json', raw = false, ip } = {}) {
  const headers = { 'Content-Type': contentType };
  if (origin) headers.Origin = origin;
  if (ip) headers['CF-Connecting-IP'] = ip;
  return new Request(`${ORIGIN}/api/richiesta`, { method, headers, body: raw ? body : JSON.stringify(body) });
}

const VALID = {
  name: 'Mario',
  email: 'mario@example.com',
  message: 'Vorrei questi due quadri.',
  quadri: ['maiko', 'everest'],
  page: '/in-vendita',
  paese: 'FR',
  citta: 'Lione',
  website: '',
  started_at: Date.now() - 10_000,
};

/**
 * A fake Supabase REST endpoint: the lookup of a browser id, the offers that hold
 * a painting now, the hourly count, and `invia_richiesta`, which remembers ids.
 */
function makeFetch({ countTotal = 0, insertOk = true, throwOnCount = false, throwOnInsert = false, tenuti = [], tenutiOk = true, lookupStatus = 200, esito = {}, limite = false, conAccount = false } = {}) {
  const calls = [];
  const ids = new Set();
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    // The guest's account (0.7-T13) has its own tests: here there is no guest profile to make one for.
    if (u.includes('/rest/v1/profili_ospite?')) return new Response('[]', { status: 200 });
    calls.push({ url: u, options });
    if (u.includes('/purchase_requests?or=(id_browser.eq.')) {
      const id = u.split('id_browser.eq.')[1].split(',')[0];
      return new Response(JSON.stringify(ids.has(id) ? [{ id: 'riga' }] : []), { status: lookupStatus });
    }
    if (u.includes('/rest/v1/offerte?')) return new Response(JSON.stringify(tenuti), { status: tenutiOk ? 200 : 500 });
    if (u.includes('created_at=gte.')) {
      if (throwOnCount) throw new Error('network down');
      return new Response(null, { status: 200, headers: { 'Content-Range': `0-0/${countTotal}` } });
    }
    if (u.endsWith('/rpc/email_con_account')) return new Response(JSON.stringify(conAccount), { status: conAccount === null ? 500 : 200 });
    assert.match(u, /\/rest\/v1\/rpc\/invia_richiesta_dove$/);
    if (throwOnInsert) throw new Error('network down');
    if (limite) return new Response(JSON.stringify({ code: 'P0001', message: 'limite' }), { status: 400 });
    if (!insertOk) return new Response('{}', { status: 500 });
    const id = JSON.parse(options.body).p_id_browser;
    const gia = ids.has(id);
    ids.add(id);
    return new Response(JSON.stringify({ richiesta: 'riga', aggiornata: false, gia, ...esito }), { status: 200 });
  };
  return { fetchImpl, calls, ids };
}

/** What the handler sent to `invia_richiesta`, or null. */
const inviato = (d) => {
  const call = d.calls.find((c) => c.url.endsWith('/rpc/invia_richiesta_dove'));
  return call ? JSON.parse(call.options.body) : null;
};

function deps(overrides = {}) {
  const { fetchImpl, calls, ids } = makeFetch(overrides.fetchOptions);
  return {
    fetchImpl,
    now: () => Date.now(),
    rateLimiter: overrides.rateLimiter ?? createMemoryRateLimiter(),
    rateLimiterAccesso: createMemoryRateLimiter({ max: 2 }),
    catalogo: overrides.catalogo ?? CATALOGO,
    calls,
    ids,
  };
}

test('201 and the exact insert body, built from the catalogue in numero order', async () => {
  const d = deps();
  const res = await handleRichiesta(request(VALID), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(d.calls.length, 4, 'the paintings held now, the count, the account, the function');
  assert.match(d.calls[0].url, /\/offerte\?select=quadro,stato,riservata_fino&or=/);
  assert.match(d.calls[1].url, /\/purchase_requests\?select=id&created_at=gte\./);
  assert.equal(d.calls[1].options.headers.Prefer, 'count=exact');
  assert.deepEqual([d.calls[2].url.split('/').at(-1), JSON.parse(d.calls[2].options.body)], ['email_con_account', { p_email: 'mario@example.com' }]);
  const invio = d.calls[3];
  assert.equal(invio.url, 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/rpc/invia_richiesta_dove');
  assert.equal(invio.options.method, 'POST');
  assert.deepEqual(invio.options.headers, { apikey: DEV_SECRET, 'Content-Type': 'application/json' });
  const { p_id_browser, ...resto } = JSON.parse(invio.options.body);
  assert.match(p_id_browser, /^[0-9a-f-]{36}$/, 'made here when the browser sent none');
  assert.deepEqual(resto, {
    p_nome: 'Mario',
    p_email: 'mario@example.com',
    p_messaggio: 'Vorrei questi due quadri.',
    p_items: [
      { slug: 'everest', numero: 3, titolo: 'Everest', prezzo_eur: 150 },
      { slug: 'maiko', numero: 13, titolo: 'Maiko', prezzo_eur: 200.5 },
    ],
    p_pagina: '/in-vendita',
    p_utente: null,
    p_precedente: null,
    p_connessione: null,
    p_usa: true,
    p_luogo: { paese: 'FR', citta: 'Lione', indirizzo: null },
  });
});

test('the message is optional and stored as null', async () => {
  const d = deps();
  const res = await handleRichiesta(request({ ...VALID, message: '' }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(inviato(d).p_messaggio, null);
});

test('a painting without a price is sent without one', async () => {
  const d = deps();
  const res = await handleRichiesta(request({ ...VALID, quadri: ['everest', 'senza-prezzo'] }), baseEnv(), d);
  assert.equal(res.status, 201);
  const sent = inviato(d);
  assert.deepEqual(sent.p_items[1], { slug: 'senza-prezzo', numero: 20, titolo: 'Senza prezzo', prezzo_eur: null });
});

test('prices and titles in the body are ignored (D90)', async () => {
  const d = deps();
  const res = await handleRichiesta(
    request({ ...VALID, quadri: ['everest'], prezzo_eur: 1, total_eur: 1, items: [{ slug: 'everest', titolo: 'Falso', prezzo_eur: 1 }] }),
    baseEnv(),
    d,
  );
  assert.equal(res.status, 201);
  const sent = inviato(d);
  assert.deepEqual(sent.p_items, [{ slug: 'everest', numero: 3, titolo: 'Everest', prezzo_eur: 150 }]);
});

test('duplicate slugs are collapsed', async () => {
  const d = deps();
  const res = await handleRichiesta(request({ ...VALID, quadri: ['everest', 'everest', 'everest'] }), baseEnv(), d);
  assert.equal(res.status, 201);
  const sent = inviato(d);
  assert.equal(sent.p_items.length, 1);
});

test('409 lists the slugs not in the catalogue and stores nothing', async () => {
  const d = deps();
  const res = await handleRichiesta(request({ ...VALID, quadri: ['everest', 'venduto', 'constructor'] }), baseEnv(), d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: 'non_disponibili', slugs: ['venduto', 'constructor'] });
  assert.equal(d.calls.length, 0);
});

test('an empty catalogue makes every request 409', async () => {
  const d = deps({ catalogo: {} });
  const res = await handleRichiesta(request(VALID), baseEnv(), d);
  assert.equal(res.status, 409);
});

const validationCases = [
  ['21 slugs', { quadri: Array.from({ length: 21 }, (_, i) => `quadro-${i}`) }, 'quadri', 'too_many'],
  ['no slugs', { quadri: [] }, 'quadri', 'required'],
  ['a bad slug', { quadri: ['Everest!'] }, 'quadri', 'invalid'],
  ['missing name', { name: '' }, 'name', 'required'],
  ['malformed email', { email: 'nope' }, 'email', 'email_invalid'],
  ['no town', { citta: '' }, 'citta', 'manca'],
  ['no country', { paese: undefined, citta: undefined }, 'paese', 'manca'],
  ['message too long', { message: 'x'.repeat(4001) }, 'message', 'too_long'],
];
for (const [label, override, field, code] of validationCases) {
  test(`400: ${label}`, async () => {
    const d = deps();
    const res = await handleRichiesta(request({ ...VALID, ...override }), baseEnv(), d);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).errors[field], code);
    assert.equal(d.calls.length, 0);
  });
}

test('honeypot filled: 201, nothing stored', async () => {
  const d = deps();
  const res = await handleRichiesta(request({ ...VALID, website: 'http://spam.example' }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(d.calls.length, 0);
});

test('submitted too fast or without started_at: 201, nothing stored', async () => {
  for (const started_at of [Date.now() - 500, undefined, 'abc']) {
    const d = deps();
    const res = await handleRichiesta(request({ ...VALID, started_at }), baseEnv(), d);
    assert.equal(res.status, 201);
    assert.equal(d.calls.length, 0);
  }
});

test('per-IP limit: the sixth request in the window is 429', async () => {
  const d = deps();
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await handleRichiesta(request(VALID, { ip: '1.2.3.4' }), baseEnv(), d)).status, 201);
  }
  const res = await handleRichiesta(request(VALID, { ip: '1.2.3.4' }), baseEnv(), d);
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { ok: false, error: 'rate_limited' });
  assert.equal((await handleRichiesta(request(VALID, { ip: '5.6.7.8' }), baseEnv(), d)).status, 201);
});

test('global cap: 50 requests in the last hour is 429, nothing inserted', async () => {
  const d = deps({ fetchOptions: { countTotal: 50 } });
  const res = await handleRichiesta(request(VALID), baseEnv(), d);
  assert.equal(res.status, 429);
  assert.equal(inviato(d), null, 'nothing sent');
});

test('missing secret: 503, no upstream call', async () => {
  const d = deps();
  const res = await handleRichiesta(request(VALID), baseEnv({ SUPABASE_SECRET_KEY_DEV: undefined }), d);
  assert.equal(res.status, 503);
  assert.equal(d.calls.length, 0);
});

test('prod target uses the prod project and the prod secret', async () => {
  const d = deps();
  const res = await handleRichiesta(request(VALID), baseEnv({ TARGET: 'prod', SUPABASE_SECRET_KEY_PROD: 'sb_secret_prod' }), d);
  assert.equal(res.status, 201);
  assert.match(d.calls[1].url, /^https:\/\/bbbbbbbbbbbbbbbbbbbb\.supabase\.co\//);
  assert.equal(d.calls[1].options.headers.apikey, 'sb_secret_prod');
});

test('upstream insert error: 502', async () => {
  const res = await handleRichiesta(request(VALID), baseEnv(), deps({ fetchOptions: { insertOk: false } }));
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { ok: false, error: 'upstream_error' });
});

test('network failure: 502', async () => {
  assert.equal((await handleRichiesta(request(VALID), baseEnv(), deps({ fetchOptions: { throwOnCount: true } }))).status, 502);
  assert.equal((await handleRichiesta(request(VALID), baseEnv(), deps({ fetchOptions: { throwOnInsert: true } }))).status, 502);
});

test('non-JSON content type: 400', async () => {
  const d = deps();
  const res = await handleRichiesta(request('name=Mario', { contentType: 'application/x-www-form-urlencoded', raw: true }), baseEnv(), d);
  assert.equal(res.status, 400);
  assert.equal(d.calls.length, 0);
});

test('malformed or non-object JSON: 400', async () => {
  for (const raw of ['{nope', '[]', 'null']) {
    const res = await handleRichiesta(request(raw, { raw: true }), baseEnv(), deps());
    assert.equal(res.status, 400, raw);
  }
});

test('a body over 64 KiB: 413', async () => {
  const res = await handleRichiesta(request({ ...VALID, message: 'x'.repeat(65 * 1024) }), baseEnv(), deps());
  assert.equal(res.status, 413);
});

test('foreign Origin: 403; GET: 405', async () => {
  const d = deps();
  assert.equal((await handleRichiesta(request(VALID, { origin: 'https://evil.example' }), baseEnv(), d)).status, 403);
  assert.equal((await handleRichiesta(new Request(`${ORIGIN}/api/richiesta`), baseEnv(), d)).status, 405);
  assert.equal(d.calls.length, 0);
});

test('routing: /api/richiesta is served, and 404 when coming soon', async () => {
  const ok = await handleApiRequest(request(VALID), baseEnv(), deps());
  assert.equal(ok.status, 201);
  const soon = await handleApiRequest(request(VALID), baseEnv({ IS_COMING_SOON: true }), deps());
  assert.equal(soon.status, 404);
  const other = await handleApiRequest(new Request(`${ORIGIN}/api/altro`, { method: 'POST' }), baseEnv(), deps());
  assert.equal(other.status, 404);
});

test('buildItems: numero order, cents rounded', () => {
  const catalogo = { a: { numero: 2, titolo: 'A', prezzo_eur: 0.1 }, b: { numero: 1, titolo: 'B', prezzo_eur: 0.2 } };
  const { items, total } = buildItems([{ slug: 'a' }, { slug: 'b' }], catalogo);
  assert.deepEqual(items.map((i) => i.slug), ['b', 'a']);
  assert.equal(total, 0.3);
});

// ---------------------------------------------------------------------------
// Request email to the artist (0.5-T7, D154)
// ---------------------------------------------------------------------------

function emailDeps(fetchOptions, resendOptions) {
  const base = deps({ fetchOptions });
  const layer = conEmail(base.fetchImpl, resendOptions);
  const w = makeWaitUntil();
  return { d: { ...base, fetchImpl: layer.fetchImpl, waitUntil: w.waitUntil, testi: TESTI }, layer, w };
}
const emailEnv = (extra = {}) => baseEnv({ ...ENV_EMAIL, ...extra });

test('a stored request sends one email listing the paintings in order, reply to the visitor', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleRichiesta(request(VALID), emailEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  await w.settle();
  assert.equal(layer.emails.length, 1);
  const { body } = layer.emails[0];
  assert.deepEqual(body.to, ['info@marinaesempio.com']);
  assert.equal(body.reply_to, 'mario@example.com');
  assert.equal(body.subject, "Richiesta d'acquisto da Mario");
  assert.match(body.text, /n\. 3 · Everest · 150 €\nn\. 13 · Maiko · 201 €\n/);
  assert.match(body.text, /Totale: 351 €/);
});

test('a painting without a price is "prezzo su richiesta" and there is no total', async () => {
  const { d, layer, w } = emailDeps();
  await handleRichiesta(request({ ...VALID, quadri: ['senza-prezzo'] }), emailEnv(), d);
  await w.settle();
  assert.match(layer.emails[0].body.text, /n\. 20 · Senza prezzo · prezzo su richiesta/);
  assert.ok(!layer.emails[0].body.text.includes('Totale'));
});

test('no email for a honeypot, a too-fast, an invalid, a 409, a cap hit or a failed insert', async () => {
  const cases = [
    [{ ...VALID, website: 'http://spam' }, undefined],
    [{ ...VALID, started_at: Date.now() - 100 }, undefined],
    [{ ...VALID, email: 'non-una-email' }, undefined],
    [{ ...VALID, quadri: ['venduto'] }, undefined],
    [VALID, { countTotal: 50 }],
    [VALID, { insertOk: false }],
    [VALID, { throwOnInsert: true }],
  ];
  for (const [body, fetchOptions] of cases) {
    const { d, layer, w } = emailDeps(fetchOptions);
    await handleRichiesta(request(body), emailEnv(), d);
    await w.settle();
    assert.equal(layer.emails.length, 0);
    assert.equal(w.tasks.length, 0);
  }
  const { d, layer, w } = emailDeps();
  d.rateLimiter = createMemoryRateLimiter({ max: 0 });
  assert.equal((await handleRichiesta(request(VALID), emailEnv(), d)).status, 429);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('no email while coming-soon', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleApiRequest(request(VALID), emailEnv({ IS_COMING_SOON: true }), d);
  assert.equal(res.status, 404);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('without the Resend secrets the request still succeeds and nothing is sent', async () => {
  const { d, layer, w } = emailDeps();
  const orig = console.error;
  console.error = () => {};
  try {
    const res = await handleRichiesta(request(VALID), baseEnv(), d);
    assert.equal(res.status, 201);
    await w.settle();
  } finally {
    console.error = orig;
  }
  assert.equal(layer.emails.length, 0);
});

test('a Resend error or throw does not change the answer', async () => {
  for (const resendOptions of [{ resendStatus: 500 }, { resendThrows: true }]) {
    const { d, w } = emailDeps({}, resendOptions);
    const orig = console.error;
    console.error = () => {};
    try {
      const res = await handleRichiesta(request(VALID), emailEnv(), d);
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { ok: true });
      await w.settle();
    } finally {
      console.error = orig;
    }
  }
});

// ---- 0.6-T6 (D210): an optional token links the request to the account ----

const prova = await chiaviProva();
for (const [label, opzioniToken, opzioniProfilo, collegata] of CASI_TOKEN) {
  test(`${label}: 201, stored ${collegata ? 'with' : 'without'} utente_id`, async () => {
    const d = deps();
    const req = request(VALID);
    if (opzioniToken) req.headers.set('Authorization', `Bearer ${await prova.token(opzioniToken)}`);
    const res = await handleRichiesta(req, baseEnv(), { ...d, jwks: prova.jwks, fetchImpl: conProfilo(d.fetchImpl, opzioniProfilo) });
    assert.equal(res.status, 201);
    const sent = inviato(d);
    if (collegata) assert.equal(sent.p_utente, USER_ID);
    else assert.equal(sent.p_utente, null);
    // 0.9-T8: an account buys with its own email, never with the one in the body.
    assert.equal(sent.p_email, collegata ? 'maria@example.com' : VALID.email);
  });

  test(`${label}, sent at once: 201, ${collegata ? 'stored' : 'dropped'}`, async () => {
    const d = deps();
    const req = request({ ...VALID, started_at: Date.now() - 500 });
    if (opzioniToken) req.headers.set('Authorization', `Bearer ${await prova.token(opzioniToken)}`);
    const res = await handleRichiesta(req, baseEnv(), { ...d, jwks: prova.jwks, fetchImpl: conProfilo(d.fetchImpl, opzioniProfilo) });
    assert.equal(res.status, 201);
    assert.equal(inviato(d)?.p_utente ?? null, collegata ? USER_ID : null);
  });
}

// ---------------------------------------------------------------------------
// 0.6-T7 (D211): the id made in the browser
// ---------------------------------------------------------------------------

const ID = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
const MALFORMATI = [ID.toUpperCase(), 'abc', '', 42, null, `${ID} `, `${ID}&select=*`];

const inviaId = (campi, d) => handleRichiesta(request(campi), emailEnv(), d);

function depsConId(opzioni, extra = {}) {
  const tabella = makeFetch(opzioni);
  const layer = conEmail(tabella.fetchImpl);
  const w = makeWaitUntil();
  return { d: { fetchImpl: layer.fetchImpl, now: () => Date.now(), rateLimiter: createMemoryRateLimiter({ max: 1000 }), waitUntil: w.waitUntil, testi: TESTI, catalogo: CATALOGO, calls: tabella.calls, ...extra }, tabella, layer, w };
}
const zitto = async (fn) => {
  const errore = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = errore;
  }
};
const ALTRO_ID = '6a1f9b63-8d2c-4e1f-8b40-3c7d5e9f2a01';

test('a first send with an id stores and emails; the same id again is a 201 with nothing sent and no second email', async () => {
  const { d, tabella, layer, w } = depsConId();
  assert.equal((await inviaId({ ...VALID, id_browser: ID }, d)).status, 201);
  assert.equal(tabella.calls.length, 5, 'lookup, paintings held, count, account, function');
  assert.ok(tabella.calls[0].url.endsWith(`/purchase_requests?or=(id_browser.eq.${ID},id_browser_uniti.cs.{${ID}})&select=id&limit=1`), 'also among the sends joined to a request');
  assert.equal(inviato(d).p_id_browser, ID);

  const seconda = await inviaId({ ...VALID, id_browser: ID }, d);
  assert.equal(seconda.status, 201);
  assert.deepEqual(await seconda.json(), { ok: true });
  assert.equal(tabella.calls.length, 6, 'the retry only looks the id up');
  await w.settle();
  assert.equal(layer.emails.length, 1);
});

test('a stored id is answered even when the hourly cap is full or a painting is taken; a new one is not', async () => {
  const pieno = depsConId({ countTotal: 1000 });
  pieno.tabella.ids.add(ID);
  assert.equal((await inviaId({ ...VALID, id_browser: ID }, pieno.d)).status, 201);
  assert.equal((await inviaId({ ...VALID, id_browser: ALTRO_ID }, pieno.d)).status, 429);
  assert.equal(inviato(pieno.d), null);

  const preso = depsConId({ tenuti: [{ quadro: 'everest', stato: 'pagata', riservata_fino: null }] });
  preso.tabella.ids.add(ID);
  assert.equal((await inviaId({ ...VALID, id_browser: ID }, preso.d)).status, 201);
  assert.equal((await inviaId({ ...VALID, id_browser: ALTRO_ID }, preso.d)).status, 409);

  const tolto = depsConId({}, { catalogo: {} });
  tolto.tabella.ids.add(ID);
  assert.equal((await inviaId({ ...VALID, id_browser: ID }, tolto.d)).status, 201);
  assert.equal((await inviaId({ ...VALID, id_browser: ALTRO_ID }, tolto.d)).status, 409);
});

test('two retries arriving together: the one the function already knows answers 201 and sends no email', async () => {
  const { d, layer, w } = depsConId({ esito: { gia: true } });
  assert.equal((await inviaId({ ...VALID, id_browser: ID }, d)).status, 201);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('a lookup that fails is a 502, so the browser keeps the request and tries again', async () => {
  const { d, tabella } = depsConId({ lookupStatus: 400 });
  assert.equal((await zitto(() => inviaId({ ...VALID, id_browser: ID }, d))).status, 502);
  assert.equal(tabella.calls.length, 1);
});

test('a malformed id is treated as absent, never refused', async () => {
  for (const male of MALFORMATI) {
    const { d, tabella } = depsConId();
    assert.equal((await inviaId({ ...VALID, id_browser: male, precedente: male }, d)).status, 201, String(male));
    assert.equal(tabella.calls.length, 4, String(male));
    assert.match(inviato(d).p_id_browser, /^[0-9a-f-]{36}$/);
    assert.equal(inviato(d).p_precedente, null);
  }
});

// ---------------------------------------------------------------------------
// 0.7-T3: offers, questions, updates and paintings held by someone (ADR-015)
// ---------------------------------------------------------------------------

test('the offer and the question go with their painting; title and price still come from the catalogue', async () => {
  const { d, layer, w } = depsConId();
  const quadri = [{ slug: 'maiko', offerta_eur: 180, domanda: ' È incorniciato? ', prezzo_eur: 1, titolo: 'Falso' }, 'everest'];
  assert.equal((await inviaId({ ...VALID, quadri }, d)).status, 201);
  assert.deepEqual(inviato(d).p_items, [
    { slug: 'everest', numero: 3, titolo: 'Everest', prezzo_eur: 150 },
    { slug: 'maiko', numero: 13, titolo: 'Maiko', prezzo_eur: 200.5, offerta_eur: 180, domanda: 'È incorniciato?' },
  ]);
  await w.settle();
  assert.match(layer.emails[0].body.text, /n\. 13 · Maiko · 201 € · offre 180 €\n {3}Domanda su questo quadro: È incorniciato\?/);
  assert.match(layer.emails[0].body.text, /Totale: 351 €\n\nTotale con la sua offerta: 330 €/);
});

test('an offer that is not an amount, or a question too long, is a 400 that names the painting', async () => {
  for (const [voce, codice] of [
    [{ offerta_eur: -5 }, { offerta: 'invalid' }],
    [{ offerta_eur: 0 }, { offerta: 'invalid' }],
    [{ offerta_eur: '100' }, { offerta: 'invalid' }],
    [{ offerta_eur: 1e12 }, { offerta: 'invalid' }],
    [{ domanda: 'x'.repeat(1001) }, { domanda: 'too_long' }],
  ]) {
    const d = deps();
    const res = await handleRichiesta(request({ ...VALID, quadri: [{ slug: 'maiko', ...voce }] }), baseEnv(), d);
    assert.equal(res.status, 400);
    assert.deepEqual((await res.json()).errors, { dettagli: { maiko: codice } });
    assert.equal(d.calls.length, 0);
  }
});

test('an update of a request not yet opened says so to the visitor and to Marina', async () => {
  const { d, layer, w } = depsConId({ esito: { aggiornata: true } });
  const res = await inviaId({ ...VALID, id_browser: ID, precedente: ALTRO_ID }, d);
  assert.deepEqual(await res.json(), { ok: true, aggiornata: true });
  assert.equal(inviato(d).p_precedente, ALTRO_ID);
  await w.settle();
  assert.equal(layer.emails[0].body.subject, "Mario ha aggiornato la richiesta d'acquisto");
  assert.match(layer.emails[0].body.text, /^Ha aggiunto o cambiato qualcosa/);
});

test('a request updated too many times is a 429', async () => {
  const { d, layer, w } = depsConId({ limite: true });
  assert.equal((await inviaId(VALID, d)).status, 429);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('a painting reserved or sold right now is refused by name; a reservation that has passed is not', async () => {
  const ora = Date.now();
  const tra = (ms) => new Date(ora + ms).toISOString();
  const { d } = depsConId({ tenuti: [{ quadro: 'everest', stato: 'accettata', riservata_fino: tra(60_000) }, { quadro: 'maiko', stato: 'pagata', riservata_fino: tra(-1) }] }, { now: () => ora });
  const res = await inviaId(VALID, d);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: 'non_disponibili', slugs: ['maiko', 'everest'], stati: { everest: 'riservato', maiko: 'venduto' } });
  assert.equal(inviato(d), null);

  const libero = depsConId({ tenuti: [{ quadro: 'everest', stato: 'controproposta', riservata_fino: tra(-1) }] }, { now: () => ora });
  assert.equal((await inviaId(VALID, libero.d)).status, 201);
});

test('when the reservations cannot be read, nothing is stored: 502, and the browser tries again', async () => {
  const { d } = depsConId({ tenutiOk: false });
  assert.equal((await zitto(() => inviaId(VALID, d))).status, 502);
  assert.equal(inviato(d), null);
});

// ---- 0.7-T14 (D301): an email that has an account signs in first ----

test('signed out with an email that has an account: 409 `accesso`, nothing stored, no email', async () => {
  const d = deps({ fetchOptions: { conAccount: true } });
  const w = makeWaitUntil();
  const res = await handleRichiesta(request(VALID), baseEnv(ENV_EMAIL), { ...d, testi: TESTI, waitUntil: w.waitUntil });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: 'accesso' });
  assert.equal(inviato(d), null);
  assert.equal(w.tasks.length, 0);
});

test('a send with nobody at the form is stored, and its answer does not say the email is known', async () => {
  const risposte = [];
  for (const conAccount of [true, false]) {
    const d = deps({ fetchOptions: { conAccount } });
    const res = await handleRichiesta(request({ ...VALID, differita: true }), baseEnv(), d);
    risposte.push([res.status, await res.text()]);
    assert.ok(inviato(d));
    assert.ok(!d.calls.some((c) => c.url.endsWith('email_con_account')));
  }
  assert.deepEqual(risposte[0], risposte[1]);
});

test('an address is told only a few times that an email has an account', async () => {
  const d = deps({ fetchOptions: { conAccount: true } });
  const stati = [];
  for (let i = 0; i < 3; i++) stati.push((await handleRichiesta(request(VALID, { ip: '1.2.3.4' }), baseEnv(), d)).status);
  assert.deepEqual(stati, [409, 409, 429]);
});

test('when the account cannot be looked up nothing is stored: 502, and the browser tries again', async () => {
  const d = deps({ fetchOptions: { conAccount: null } });
  assert.equal((await handleRichiesta(request(VALID), baseEnv(), d)).status, 502);
  assert.equal(inviato(d), null);
});

// ---- 0.9-T3: the discounts (D360, D244) ----

const SCONTO = { offerta: 'o1', quadro: 'maiko', titolo: 'Maiko', tipi: ['quadri', 'diario'], percento: 10, prezzo_eur: 200.5, sconto_eur: 20.05, totale_eur: 180.45 };

async function conSconto(corpo, { conToken = true, esito = { sconto: SCONTO }, ip = '203.0.113.7' } = {}) {
  const d = deps({ fetchOptions: { esito } });
  const attesa = makeWaitUntil();
  const posta = conEmail(conProfilo(d.fetchImpl, {}));
  const req = request({ ...VALID, ...corpo }, { ip });
  if (conToken) req.headers.set('Authorization', `Bearer ${await prova.token()}`);
  const res = await handleRichiesta(req, baseEnv(ENV_EMAIL), { ...d, jwks: prova.jwks, fetchImpl: posta.fetchImpl, testi: TESTI, waitUntil: attesa.waitUntil });
  await attesa.settle();
  return { res, body: await res.json(), mandato: inviato(d), emails: posta.emails };
}

test('signed in: the database applies the discounts, the answer and the email say so', async () => {
  const { res, body, mandato, emails } = await conSconto({ prezzo_eur: 1, sconto: 99, percento: 99 });
  assert.equal(res.status, 201);
  assert.deepEqual(body.sconto, { titolo: 'Maiko', percento: 10, prezzo_eur: 200.5, sconto_eur: 20.05, totale_eur: 180.45 });
  assert.equal(mandato.p_usa, true);
  assert.match(mandato.p_connessione, /^[0-9a-f]{64}$/);
  assert.deepEqual(mandato.p_items.map((i) => i.prezzo_eur), [150, 200.5], 'the catalogue prices, nothing of the body');
  const testo = emails[0].body.text;
  assert.match(testo, /sconto del 10% su «Maiko»: 180,45 € invece di 200,50 €/);
  assert.match(testo, /Totale con lo sconto: 330,45 €/);
});

test('the buyer keeps them for later; only `false` says so', async () => {
  const { body, mandato, emails } = await conSconto({ usa_sconti: false }, { esito: { sconto: null } });
  assert.equal(mandato.p_usa, false);
  assert.equal(body.sconto, null);
  assert.doesNotMatch(emails[0].body.text, /sconto/i);
  assert.equal((await conSconto({ usa_sconti: 'no' })).mandato.p_usa, true);
});

test('signed out: no discount asked for the connection, nothing said', async () => {
  const { body, mandato } = await conSconto({}, { conToken: false, esito: { sconto: null } });
  assert.equal(mandato.p_utente, null);
  assert.equal(mandato.p_connessione, null);
  assert.ok(!('sconto' in body));
});

test('an updated request: a discount on an earlier painting is told without a total', async () => {
  const { emails, body } = await conSconto({ quadri: ['everest', 'senza-prezzo'] }, { esito: { aggiornata: true, sconto: SCONTO } });
  assert.equal(body.aggiornata, true);
  assert.match(emails[0].body.text, /su «Maiko»/);
  assert.doesNotMatch(emails[0].body.text, /Totale con lo sconto/);
});

test('a request a browser kept from before has no place and is stored all the same (D390)', async () => {
  const d = deps();
  const res = await handleRichiesta(request({ ...VALID, paese: undefined, citta: undefined, differita: true }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(inviato(d).p_luogo, null);
});

test('where the buyer lives is never in the email to Marina: she reads it on the site (D390)', async () => {
  const { d, layer, w } = emailDeps();
  await handleRichiesta(request({ ...VALID, via: 'Rue Segreta 1' }), emailEnv(), d);
  await w.settle();
  assert.equal(layer.emails.length, 1);
  assert.ok(!/Lione|Francia|Segreta/.test(JSON.stringify(layer.emails)));
});
