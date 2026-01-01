import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest, handleContact, createMemoryRateLimiter, parseContentRangeTotal } from './contact-handler.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';
import { CASI_TOKEN, USER_ID, chiaviProva, conProfilo } from './account-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const DEV_SECRET = 'sb_secret_dev_test';
const PROD_SECRET = 'sb_secret_prod_test';

function baseEnv(overrides = {}) {
  return { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: DEV_SECRET, ...overrides };
}

function jsonRequest(body, { method = 'POST', origin = ORIGIN, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (origin) h.Origin = origin;
  return new Request(`${ORIGIN}/api/contact`, { method, headers: h, body: JSON.stringify(body) });
}

function formRequest(fields, { method = 'POST', origin = ORIGIN, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/x-www-form-urlencoded', ...headers };
  if (origin) h.Origin = origin;
  return new Request(`${ORIGIN}/api/contact`, { method, headers: h, body: new URLSearchParams(fields).toString() });
}

const VALID_FIELDS = {
  name: 'Mario',
  email: 'mario@example.com',
  message: 'Ciao, mi piacerebbe un ritratto.',
  page: '/contatti',
  website: '',
  started_at: String(Date.now() - 5000),
};

/** A fake Supabase REST endpoint. Distinguishes the count query (has
 * `select=id`) from the insert (plain POST to the table) by URL. Records
 * every call so tests can assert what was or wasn't sent. */
function makeFetch({ countTotal = 0, insertOk = true, throwOnCount = false, throwOnInsert = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const isCount = String(url).includes('select=id');
    if (isCount) {
      if (throwOnCount) throw new Error('network down');
      return new Response(null, { status: 200, headers: { 'Content-Range': `0-0/${countTotal}` } });
    }
    if (throwOnInsert) throw new Error('network down');
    return new Response(null, { status: insertOk ? 201 : 500 });
  };
  return { fetchImpl, calls };
}

function deps(overrides = {}) {
  const { fetchImpl, calls } = makeFetch(overrides.fetchOptions);
  return {
    fetchImpl: overrides.fetchImpl ?? fetchImpl,
    now: overrides.now ?? (() => Date.now()),
    rateLimiter: overrides.rateLimiter ?? createMemoryRateLimiter(),
    calls,
  };
}

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

test('valid JSON submission inserts and returns 201', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.deepEqual(body, { ok: true });
  assert.equal(d.calls.length, 2, 'expected a count query then an insert');
  const insertCall = d.calls[1];
  assert.equal(insertCall.options.headers.apikey, DEV_SECRET);
  const sent = JSON.parse(insertCall.options.body);
  assert.deepEqual(sent, { name: 'Mario', email: 'mario@example.com', message: VALID_FIELDS.message, page: '/contatti' });
});

test('valid form submission inserts and 303-redirects to ?inviato=1', async () => {
  const d = deps();
  const res = await handleContact(formRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Location'), `${ORIGIN}/contatti?inviato=1`);
});

test('values are trimmed before being sent upstream', async () => {
  const d = deps();
  const res = await handleContact(
    jsonRequest({ ...VALID_FIELDS, name: '  Mario  ', message: '  Ciao!  ' }),
    baseEnv(),
    d,
  );
  assert.equal(res.status, 201);
  const sent = JSON.parse(d.calls[1].options.body);
  assert.equal(sent.name, 'Mario');
  assert.equal(sent.message, 'Ciao!');
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const validationCases = [
  ['missing name', { name: '' }, 'name', 'required'],
  ['missing email', { email: '' }, 'email', 'required'],
  ['missing message', { message: '' }, 'message', 'required'],
  ['malformed email', { email: 'not-an-email' }, 'email', 'email_invalid'],
  ['name too long', { name: 'x'.repeat(101) }, 'name', 'too_long'],
  ['message too long', { message: 'x'.repeat(4001) }, 'message', 'too_long'],
  ['page too long', { page: 'x'.repeat(201) }, 'page', 'too_long'],
];

for (const [description, override, field, code] of validationCases) {
  test(`validation: ${description}`, async () => {
    const d = deps();
    const res = await handleContact(jsonRequest({ ...VALID_FIELDS, ...override }), baseEnv(), d);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.errors[field], code);
    assert.equal(d.calls.length, 0, 'an invalid submission must never reach Supabase');
  });
}

test('form-path validation error redirects with an error flag, no insert', async () => {
  const d = deps();
  const res = await handleContact(formRequest({ ...VALID_FIELDS, email: 'nope' }), baseEnv(), d);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Location'), `${ORIGIN}/contatti?errore=1`);
  assert.equal(d.calls.length, 0);
});

// ---------------------------------------------------------------------------
// Spam checks
// ---------------------------------------------------------------------------

test('honeypot filled: success-shaped response, nothing stored', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest({ ...VALID_FIELDS, website: 'http://spam.example' }), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(d.calls.length, 0);
});

test('submitted too fast: success-shaped response, nothing stored', async () => {
  const d = deps();
  const res = await handleContact(
    jsonRequest({ ...VALID_FIELDS, started_at: String(Date.now() - 500) }),
    baseEnv(),
    d,
  );
  assert.equal(res.status, 201);
  assert.equal(d.calls.length, 0);
});

test('missing started_at is treated as too fast (fails open to "too fast")', async () => {
  const d = deps();
  const { started_at, ...withoutTimestamp } = VALID_FIELDS;
  const res = await handleContact(jsonRequest(withoutTimestamp), baseEnv(), d);
  assert.equal(res.status, 201);
  assert.equal(d.calls.length, 0);
});

// ---------------------------------------------------------------------------
// Rate limiting and the global cap
// ---------------------------------------------------------------------------

// The "too fast" check compares the fields' `started_at` against the deps'
// `now()` — both must share the same clock, so a fixed fake `now()` needs a
// `started_at` computed from that same fake `t`, not the real wall clock.
function fieldsAt(t) {
  return { ...VALID_FIELDS, started_at: String(t - 5000) };
}

test('per-IP rate limit: 6th request within 10 minutes is blocked', async () => {
  const rateLimiter = createMemoryRateLimiter();
  let t = 1_000_000;
  for (let i = 0; i < 5; i += 1) {
    const d = deps({ rateLimiter, now: () => t });
    const res = await handleContact(
      jsonRequest(fieldsAt(t), { headers: { 'CF-Connecting-IP': '203.0.113.5' } }),
      baseEnv(),
      d,
    );
    assert.equal(res.status, 201, `request ${i + 1} should succeed`);
    t += 1000;
  }
  const d6 = deps({ rateLimiter, now: () => t });
  const res6 = await handleContact(
    jsonRequest(fieldsAt(t), { headers: { 'CF-Connecting-IP': '203.0.113.5' } }),
    baseEnv(),
    d6,
  );
  assert.equal(res6.status, 429);
  const body = await res6.json();
  assert.equal(body.error, 'rate_limited');
  assert.equal(d6.calls.length, 0);
});

test('per-IP rate limit does not affect a different IP', async () => {
  const rateLimiter = createMemoryRateLimiter();
  let t = 1_000_000;
  for (let i = 0; i < 5; i += 1) {
    const d = deps({ rateLimiter, now: () => t });
    await handleContact(
      jsonRequest(fieldsAt(t), { headers: { 'CF-Connecting-IP': '203.0.113.5' } }),
      baseEnv(),
      d,
    );
    t += 1000;
  }
  const d = deps({ rateLimiter, now: () => t });
  const res = await handleContact(
    jsonRequest(fieldsAt(t), { headers: { 'CF-Connecting-IP': '203.0.113.9' } }),
    baseEnv(),
    d,
  );
  assert.equal(res.status, 201);
});

test('global cap: 429 when the last hour already has 50 messages', async () => {
  const d = deps({ fetchOptions: { countTotal: 50 } });
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.error, 'rate_limited');
  assert.equal(d.calls.length, 1, 'must not insert once the global cap is hit');
});

test('global cap: just under the limit still succeeds', async () => {
  const d = deps({ fetchOptions: { countTotal: 49 } });
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 201);
});

// ---------------------------------------------------------------------------
// Origin, method, content type, body size
// ---------------------------------------------------------------------------

test('mismatched Origin is rejected with 403', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest(VALID_FIELDS, { origin: 'https://evil.example' }), baseEnv(), d);
  assert.equal(res.status, 403);
  assert.equal(d.calls.length, 0);
});

test('matching Origin is allowed', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest(VALID_FIELDS, { origin: ORIGIN }), baseEnv(), d);
  assert.equal(res.status, 201);
});

test('missing Origin header is allowed (no cross-site signal to check)', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest(VALID_FIELDS, { origin: null }), baseEnv(), d);
  assert.equal(res.status, 201);
});

test('GET is rejected with 405', async () => {
  const d = deps();
  const req = new Request(`${ORIGIN}/api/contact`, { method: 'GET', headers: { Origin: ORIGIN } });
  const res = await handleContact(req, baseEnv(), d);
  assert.equal(res.status, 405);
  assert.equal(d.calls.length, 0);
});

test('unsupported content type is rejected with 400', async () => {
  const d = deps();
  const req = new Request(`${ORIGIN}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', Origin: ORIGIN },
    body: 'hello',
  });
  const res = await handleContact(req, baseEnv(), d);
  assert.equal(res.status, 400);
});

test('malformed JSON body is rejected with 400', async () => {
  const d = deps();
  const req = new Request(`${ORIGIN}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: '{not json',
  });
  const res = await handleContact(req, baseEnv(), d);
  assert.equal(res.status, 400);
});

test('oversize body is rejected with 413', async () => {
  const d = deps();
  const req = new Request(`${ORIGIN}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ ...VALID_FIELDS, message: 'x'.repeat(20_000) }),
  });
  const res = await handleContact(req, baseEnv(), d);
  assert.equal(res.status, 413);
  assert.equal(d.calls.length, 0);
});

// ---------------------------------------------------------------------------
// Environment selection, missing secrets, upstream failures
// ---------------------------------------------------------------------------

test('TARGET=prod reads the prod secret and the prod project ref', async () => {
  const d = deps();
  const res = await handleContact(
    jsonRequest(VALID_FIELDS),
    baseEnv({ TARGET: 'prod', SUPABASE_SECRET_KEY_DEV: undefined, SUPABASE_SECRET_KEY_PROD: PROD_SECRET }),
    d,
  );
  assert.equal(res.status, 201);
  assert.ok(d.calls[0].url.includes('bbbbbbbbbbbbbbbbbbbb.supabase.co'));
  assert.equal(d.calls[0].options.headers.apikey, PROD_SECRET);
});

test('TARGET=dev (or anything else) reads the dev secret and the dev project ref', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv({ TARGET: 'dev' }), d);
  assert.equal(res.status, 201);
  assert.ok(d.calls[0].url.includes('aaaaaaaaaaaaaaaaaaaa.supabase.co'));
});

test('missing secret for the active target returns a clear 503 and stores nothing', async () => {
  const d = deps();
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv({ SUPABASE_SECRET_KEY_DEV: undefined }), d);
  assert.equal(res.status, 503);
  assert.equal(d.calls.length, 0);
});

test('upstream insert failure returns a generic 502', async () => {
  const d = deps({ fetchOptions: { insertOk: false } });
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error, 'upstream_error');
});

test('upstream fetch throwing returns a generic 502', async () => {
  const d = deps({ fetchOptions: { throwOnInsert: true } });
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 502);
});

test('the global-cap count query throwing returns a generic 502', async () => {
  const d = deps({ fetchOptions: { throwOnCount: true } });
  const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 502);
});

// ---------------------------------------------------------------------------
// Routing and coming-soon gating (handleApiRequest)
// ---------------------------------------------------------------------------

test('coming-soon mode: /api/contact returns 404 and never touches Supabase', async () => {
  const d = deps();
  const res = await handleApiRequest(jsonRequest(VALID_FIELDS), baseEnv({ IS_COMING_SOON: true }), d);
  assert.equal(res.status, 404);
  assert.equal(d.calls.length, 0);
});

test('an unknown /api/* path returns 404', async () => {
  const d = deps();
  const req = new Request(`${ORIGIN}/api/does-not-exist`, { method: 'POST' });
  const res = await handleApiRequest(req, baseEnv(), d);
  assert.equal(res.status, 404);
});

test('handleApiRequest routes /api/contact through to the contact handler', async () => {
  const d = deps();
  const res = await handleApiRequest(jsonRequest(VALID_FIELDS), baseEnv(), d);
  assert.equal(res.status, 201);
});

// ---------------------------------------------------------------------------
// parseContentRangeTotal
// ---------------------------------------------------------------------------

test('parseContentRangeTotal reads the total out of a Content-Range header', () => {
  assert.equal(parseContentRangeTotal('0-0/37'), 37);
  assert.equal(parseContentRangeTotal('*/0'), 0);
  assert.equal(parseContentRangeTotal(null), null);
  assert.equal(parseContentRangeTotal('garbage'), null);
});

// ---------------------------------------------------------------------------
// Request email to the artist (0.5-T7, D154)
// ---------------------------------------------------------------------------

function emailDeps(fetchOptions, resendOptions) {
  const base = makeFetch(fetchOptions);
  const layer = conEmail(base.fetchImpl, resendOptions);
  const w = makeWaitUntil();
  return { d: { fetchImpl: layer.fetchImpl, now: () => Date.now(), rateLimiter: createMemoryRateLimiter(), waitUntil: w.waitUntil, testi: TESTI }, base, layer, w };
}
const emailEnv = (extra = {}) => baseEnv({ ...ENV_EMAIL, ...extra });

test('a stored message sends one email: to the artist, reply to the visitor, after the insert', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleContact(jsonRequest(VALID_FIELDS), emailEnv(), d);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true });
  await w.settle();
  assert.equal(layer.emails.length, 1);
  const { body, options } = layer.emails[0];
  assert.equal(options.headers.Authorization, 'Bearer re_test_key');
  assert.deepEqual(body.to, ['info@marinaesempio.com']);
  assert.equal(body.reply_to, 'mario@example.com');
  assert.equal(body.subject, 'Nuovo messaggio da Mario');
  assert.doesNotMatch(body.text, /ritratto/, 'the words are read on the site (D413)');
});

test('the form post still 303-redirects and sends one email', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleContact(formRequest(VALID_FIELDS), emailEnv(), d);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('Location'), `${ORIGIN}/contatti?inviato=1`);
  await w.settle();
  assert.equal(layer.emails.length, 1);
});

test('no email for a honeypot, a too-fast, an invalid, a rate-limited or a failed submission', async () => {
  const cases = [
    [{ ...VALID_FIELDS, website: 'http://spam' }, {}],
    [{ ...VALID_FIELDS, started_at: String(Date.now() - 100) }, {}],
    [{ ...VALID_FIELDS, email: 'non-una-email' }, {}],
    [VALID_FIELDS, { fetchOptions: { countTotal: 50 } }],
    [VALID_FIELDS, { fetchOptions: { insertOk: false } }],
    [VALID_FIELDS, { fetchOptions: { throwOnInsert: true } }],
  ];
  for (const [fields, opts] of cases) {
    const { d, layer, w } = emailDeps(opts.fetchOptions);
    await handleContact(jsonRequest(fields), emailEnv(), d);
    await w.settle();
    assert.equal(layer.emails.length, 0);
    assert.equal(w.tasks.length, 0);
  }
  const { d, layer, w } = emailDeps();
  d.rateLimiter = createMemoryRateLimiter({ max: 0 });
  assert.equal((await handleContact(jsonRequest(VALID_FIELDS), emailEnv(), d)).status, 429);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('no email while coming-soon', async () => {
  const { d, layer, w } = emailDeps();
  const res = await handleApiRequest(jsonRequest(VALID_FIELDS), emailEnv({ IS_COMING_SOON: true }), d);
  assert.equal(res.status, 404);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('without the Resend secrets the request still succeeds and nothing is sent', async () => {
  const { d, layer, w } = emailDeps();
  const lines = [];
  const orig = console.error;
  console.error = (...a) => lines.push(a.join(' '));
  try {
    const res = await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
    assert.equal(res.status, 201);
    await w.settle();
  } finally {
    console.error = orig;
  }
  assert.equal(layer.emails.length, 0);
  assert.deepEqual(lines, ['email non configurata']);
});

test('a Resend error or throw does not change the answer and logs no personal data', async () => {
  for (const resendOptions of [{ resendStatus: 500 }, { resendThrows: true }]) {
    const { d, w } = emailDeps({}, resendOptions);
    const lines = [];
    const orig = console.error;
    console.error = (...a) => lines.push(a.join(' '));
    try {
      const res = await handleContact(jsonRequest(VALID_FIELDS), emailEnv(), d);
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { ok: true });
      await w.settle();
    } finally {
      console.error = orig;
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^email non inviata \((500|errore)\)$/);
  }
});

// ---------------------------------------------------------------------------
// 0.6-T6 (D210): an optional token links the message to the account
// ---------------------------------------------------------------------------

const prova = await chiaviProva();
for (const [label, opzioniToken, opzioniProfilo, collegata] of CASI_TOKEN) {
  test(`${label}: 201, stored ${collegata ? 'with' : 'without'} utente_id`, async () => {
    const d = deps();
    const headers = opzioniToken ? { Authorization: `Bearer ${await prova.token(opzioniToken)}` } : {};
    const res = await handleContact(jsonRequest(VALID_FIELDS, { headers }), baseEnv(), {
      ...d,
      jwks: prova.jwks,
      fetchImpl: conProfilo(d.fetchImpl, opzioniProfilo),
    });
    assert.equal(res.status, 201);
    const sent = JSON.parse(d.calls.find((c) => c.options.method === 'POST').options.body);
    // 0.9.1-T3: signed in, the account's own email counts, whatever the form says.
    assert.equal(sent.email === VALID_FIELDS.email, !collegata);
    if (collegata) assert.equal(sent.utente_id, USER_ID);
    else assert.equal('utente_id' in sent, false);
  });
}

// ---------------------------------------------------------------------------
// 0.6-T7 (D211): the id made in the browser
// ---------------------------------------------------------------------------

const ID = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
const MALFORMATI = [ID.toUpperCase(), 'abc', '', 42, null, `${ID} `, `${ID}&select=*`];

/** A fake table that remembers browser ids: the lookup, the count and `on conflict do nothing`. */
function tabellaConId({ gara = false, countTotal = 0, lookupStatus = 200 } = {}) {
  const ids = new Set();
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    calls.push({ url: u, options });
    if (u.includes('?id_browser=eq.')) {
      const id = u.split('eq.')[1].split('&')[0];
      return new Response(JSON.stringify(ids.has(id) ? [{ id: 'riga' }] : []), { status: lookupStatus });
    }
    if (u.includes('created_at=gte.')) return new Response(null, { status: 200, headers: { 'Content-Range': `0-0/${countTotal}` } });
    if (u.includes('/storage/v1/')) return new Response(null, { status: 200 });
    if (!u.includes('on_conflict=id_browser')) return new Response(null, { status: 201 });
    const riga = JSON.parse(options.body);
    if (gara || ids.has(riga.id_browser)) return new Response('[]', { status: 201 });
    ids.add(riga.id_browser);
    return new Response(JSON.stringify([{ id: 'riga' }]), { status: 201 });
  };
  return { fetchImpl, calls, ids };
}

const inviaId = (campi, d) => handleContact(jsonRequest(campi), emailEnv(), d);

function depsConId(opzioni, extra = {}) {
  const tabella = tabellaConId(opzioni);
  const layer = conEmail(tabella.fetchImpl);
  const w = makeWaitUntil();
  return { d: { fetchImpl: layer.fetchImpl, now: () => Date.now(), rateLimiter: createMemoryRateLimiter({ max: 1000 }), waitUntil: w.waitUntil, testi: TESTI, ...extra }, tabella, layer, w };
}

test('a first send with an id stores and emails; the same id again is a 201 with no insert and no second email', async () => {
  const { d, tabella, layer, w } = depsConId();
  const prima = await inviaId({ ...VALID_FIELDS, id_browser: ID }, d);
  assert.equal(prima.status, 201);
  assert.deepEqual(tabella.calls.map((c) => c.options.method ?? 'GET'), ['GET', 'GET', 'POST'], 'lookup, count, insert');
  assert.match(tabella.calls[0].url, /\/contact_messages\?id_browser=eq\.5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90&select=id&limit=1$/);
  assert.match(tabella.calls[1].url, /created_at=gte\./);
  const insert = tabella.calls[2];
  assert.match(insert.url, /\/rest\/v1\/contact_messages\?on_conflict=id_browser&select=id$/);
  assert.equal(insert.options.headers.Prefer, 'resolution=ignore-duplicates,return=representation');
  assert.equal(JSON.parse(insert.options.body).id_browser, ID);

  const seconda = await inviaId({ ...VALID_FIELDS, id_browser: ID }, d);
  assert.equal(seconda.status, 201);
  assert.deepEqual(await seconda.json(), { ok: true });
  assert.equal(tabella.calls.length, 4, 'the retry only looks the id up');
  await w.settle();
  assert.equal(layer.emails.length, 1);
});

test('a stored id is answered even when the hourly cap is full; a new one is not', async () => {
  const { d, tabella } = depsConId({ countTotal: 1000 });
  tabella.ids.add(ID);
  assert.equal((await inviaId({ ...VALID_FIELDS, id_browser: ID }, d)).status, 201);
  assert.equal((await inviaId({ ...VALID_FIELDS, id_browser: '6a1f9b63-8d2c-4e1f-8b40-3c7d5e9f2a01' }, d)).status, 429);
  assert.equal(tabella.calls.filter((c) => c.options.method === 'POST').length, 0);
});

test('two retries arriving together: the one whose insert writes nothing answers 201 and sends no email', async () => {
  const { d, tabella, layer, w } = depsConId({ gara: true });
  const res = await inviaId({ ...VALID_FIELDS, id_browser: ID }, d);
  assert.equal(res.status, 201);
  assert.equal(tabella.calls.filter((c) => c.options.method === 'POST').length, 1);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('a lookup that fails is a 502, so the browser keeps the request and tries again', async () => {
  const { d, tabella, layer, w } = depsConId({ lookupStatus: 400 });
  const errore = console.error;
  console.error = () => {};
  try {
    assert.equal((await inviaId({ ...VALID_FIELDS, id_browser: ID }, d)).status, 502);
  } finally {
    console.error = errore;
  }
  assert.equal(tabella.calls.length, 1);
  await w.settle();
  assert.equal(layer.emails.length, 0);
});

test('a malformed id is treated as absent, never refused: a plain insert without it', async () => {
  for (const male of MALFORMATI) {
    const { d, tabella } = depsConId();
    assert.equal((await inviaId({ ...VALID_FIELDS, id_browser: male }, d)).status, 201, String(male));
    assert.equal(tabella.calls.length, 2, String(male));
    assert.ok(!tabella.calls[1].url.includes('on_conflict'), String(male));
    assert.ok(!('id_browser' in JSON.parse(tabella.calls[1].options.body)), String(male));
  }
});

test('without an id the upstream requests are exactly as before', async () => {
  const { d, tabella } = depsConId();
  await handleContact(jsonRequest(VALID_FIELDS), baseEnv(), d);
  const insert = tabella.calls[1];
  assert.equal(tabella.calls.length, 2);
  assert.equal(insert.url, 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/rest/v1/contact_messages');
  assert.equal(insert.options.method, 'POST');
  assert.deepEqual(Object.keys(insert.options), ['method', 'headers', 'body']);
  assert.deepEqual(insert.options.headers, { apikey: DEV_SECRET, 'Content-Type': 'application/json', Prefer: 'return=minimal' });
  assert.equal(insert.options.body, JSON.stringify({ name: 'Mario', email: 'mario@example.com', message: VALID_FIELDS.message, page: '/contatti' }));
});

test('the no-JS form takes the old path even when an id_browser field is posted', async () => {
  const { d, tabella } = depsConId();
  const res = await handleContact(formRequest({ ...VALID_FIELDS, id_browser: ID }), baseEnv(), d);
  assert.equal(res.status, 303);
  assert.equal(tabella.calls.length, 2);
  assert.ok(!('id_browser' in JSON.parse(tabella.calls[1].options.body)));
});

test('the no-JS value of started_at (time unknown) is accepted', async () => {
  const { d, tabella } = depsConId();
  const res = await handleContact(formRequest({ ...VALID_FIELDS, started_at: '1' }), baseEnv(), d);
  assert.equal(res.status, 303);
  assert.equal(tabella.calls.length, 2);
});
