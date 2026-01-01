import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verificaCap } from '../lib/consegna-client.mjs';
import config from '../data/dimmi-configuratore.json' with { type: 'json' };
import capIt from '../data/cap-it.json' with { type: 'json' };
import confineReale from '../data/consegna-confine.json' with { type: 'json' };
import { createMemoryRateLimiter } from './api-common.mjs';
import { handleApiRequest } from './contact-handler.mjs';
import { CHECK_LIMIT_MAX, CHECK_LIMIT_WINDOW_MS, distanzaDalConfineKm, handleConsegna } from './consegna-handler.mjs';

const ORIGIN = 'https://preview.example.workers.dev';

// A synthetic boundary: a square of lon 12.0–12.2, lat 43.0–43.2 (closed ring).
const QUADRATO = [[[12.0, 43.0], [12.2, 43.0], [12.2, 43.2], [12.0, 43.2], [12.0, 43.0]]];
const KM_LAT = 110.57;
const KM_LON = 111.32;
/** A point `km` east of the square's east edge, level with its middle. */
const aEst = (km) => [43.1, 12.2 + km / (KM_LON * Math.cos((43.1 * Math.PI) / 180))];
/** A point `km` north of the square's north edge, level with its middle. */
const aNord = (km) => [43.2 + km / KM_LAT, 12.1];

const CAP_DATA = {
  '00118': ['Roma', 41.892, 12.511],
  '20121': ['Milano', 45.464, 9.19],
  '06051': ['Dentro', 43.1, 12.1],
  '06049': ['Spoleto', ...aEst(29.9)],
  '06050': ['Todi', ...aEst(30.1)],
  '06052': ['Nord vicino', ...aNord(29.9)],
  '06053': ['Nord lontano', ...aNord(30.1)],
};

const baseEnv = (overrides = {}) => ({ TARGET: 'dev', IS_COMING_SOON: false, ...overrides });

let ipCounter = 0;
/** A fresh IP per test, so the default shared limiter never carries over. */
const newIp = () => `203.0.113.${(ipCounter += 1)}`;

function request(body, { method = 'POST', origin = ORIGIN, headers = {}, raw = false, ip = newIp() } = {}) {
  const h = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers };
  if (origin) h.Origin = origin;
  const init = { method, headers: h };
  if (method !== 'GET' && method !== 'HEAD') init.body = raw ? body : JSON.stringify(body);
  return new Request(`${ORIGIN}/api/consegna`, init);
}

const deps = (extra = {}) => ({ capData: CAP_DATA, confine: QUADRATO, consegnaManoKm: 30, rateLimiter: createMemoryRateLimiter({ max: 1000 }), ...extra });

async function leggi(response) {
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON: the checks below say so
  }
  return { status: response.status, body, text, headers: response.headers };
}

/** Collects what console.error prints while `fn` runs. */
async function conLog(fn) {
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args.map(String).join(' '));
  try {
    return { result: await fn(), logs };
  } finally {
    console.error = original;
  }
}

test('a known CAP answers 200 with exactly ok, comune and entro', async () => {
  const res = await leggi(await handleConsegna(request({ cap: '06051' }), baseEnv(), deps()));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, comune: 'Dentro', entro: true });
  assert.deepEqual(Object.keys(res.body).sort(), ['comune', 'entro', 'ok']);
  assert.doesNotMatch(res.text, /\d/, 'no number of any kind in the body');
});

test('Roma and Milano are far from the square: entro false', async () => {
  for (const [cap, comune] of [['00118', 'Roma'], ['20121', 'Milano']]) {
    const res = await leggi(await handleConsegna(request({ cap }), baseEnv(), deps()));
    assert.deepEqual(res.body, { ok: true, comune, entro: false }, cap);
  }
});

test('the boundary: 29.9 km outside an edge is within, 30.1 km is not (east and north)', async () => {
  for (const [cap, entro] of [['06049', true], ['06050', false], ['06052', true], ['06053', false]]) {
    const res = await leggi(await handleConsegna(request({ cap }), baseEnv(), deps()));
    assert.equal(res.body.entro, entro, cap);
  }
  assert.ok(Math.abs(distanzaDalConfineKm(...aEst(29.9), QUADRATO) - 29.9) < 0.01);
  assert.ok(Math.abs(distanzaDalConfineKm(...aNord(30.1), QUADRATO) - 30.1) < 0.01);
});

test("the limit is the configurator's consegnaManoKm unless a test injects another", async () => {
  assert.equal(config.consegnaManoKm, 30);
  const km = config.consegnaManoKm;
  const data = { 11111: ['Dentro', ...aEst(km - 0.1)], 22222: ['Fuori', ...aEst(km + 0.1)] };
  const { consegnaManoKm, ...senzaLimite } = deps({ capData: data });
  const dentro = await leggi(await handleConsegna(request({ cap: '11111' }), baseEnv(), senzaLimite));
  const fuori = await leggi(await handleConsegna(request({ cap: '22222' }), baseEnv(), senzaLimite));
  assert.equal(dentro.body.entro, true);
  assert.equal(fuori.body.entro, false);
});

test('a malformed or unknown CAP is a 400 cap', async () => {
  for (const cap of ['99999', '0610', '061000', 'abcde', '06 05', '', 6051, null, ['06051'], { cap: '06051' }, undefined]) {
    const res = await leggi(await handleConsegna(request({ cap }), baseEnv(), deps()));
    assert.equal(res.status, 400, JSON.stringify(cap));
    assert.deepEqual(res.body, { ok: false, errore: 'cap' }, JSON.stringify(cap));
  }
  const noKey = await leggi(await handleConsegna(request({}), baseEnv(), deps()));
  assert.deepEqual(noKey.body, { ok: false, errore: 'cap' });
});

test('a key of the dataset object itself is not a CAP', async () => {
  const res = await leggi(await handleConsegna(request({ cap: '__proto__' }), baseEnv(), deps()));
  assert.equal(res.status, 400);
});

test('a method other than POST is a 405', async () => {
  for (const method of ['GET', 'PUT', 'DELETE', 'HEAD']) {
    const res = await handleConsegna(request({ cap: '06051' }, { method }), baseEnv(), deps());
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get('Allow'), 'POST');
  }
});

test('a foreign Origin is a 403; no Origin, or its own, passes', async () => {
  const foreign = await handleConsegna(request({ cap: '06051' }, { origin: 'https://evil.example' }), baseEnv(), deps());
  assert.equal(foreign.status, 403);
  const none = await handleConsegna(request({ cap: '06051' }, { origin: null }), baseEnv(), deps());
  assert.equal(none.status, 200);
});

test('a body that is over-size, not JSON or not an object is refused', async () => {
  const big = await leggi(await handleConsegna(request({ cap: '06051', x: 'a'.repeat(20 * 1024) }), baseEnv(), deps()));
  assert.equal(big.status, 413);
  const text = await leggi(await handleConsegna(request('{nope', { raw: true }), baseEnv(), deps()));
  assert.equal(text.status, 400);
  assert.deepEqual(text.body, { ok: false, errore: 'richiesta' });
  const array = await leggi(await handleConsegna(request('["06051"]', { raw: true }), baseEnv(), deps()));
  assert.equal(array.status, 400);
  assert.deepEqual(array.body, { ok: false, errore: 'richiesta' });
  const form = await leggi(
    await handleConsegna(request('cap=06051', { raw: true, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }), baseEnv(), deps()),
  );
  assert.equal(form.status, 400);
  assert.deepEqual(form.body, { ok: false, errore: 'richiesta' });
});

test('the handler reads no secret: whatever the env holds, the answer is the same', async () => {
  const con = await leggi(await handleConsegna(request({ cap: '06049' }), baseEnv(), deps()));
  const senza = await leggi(await handleConsegna(request({ cap: '06049' }), {}, deps()));
  assert.equal(senza.status, 200);
  assert.deepEqual(senza.body, con.body);
});

test('no response, header or log line holds a coordinate or a distance', async () => {
  const caps = ['06051', '06049', '06050', '00118', '20121', '99999', 'abc'];
  const needles = ['43.1', '12.1', '12.2', '43.2'];
  for (const cap of ['06049', '06050', '00118', '20121']) {
    const [, lat, lon] = CAP_DATA[cap];
    const d = distanzaDalConfineKm(lat, lon, QUADRATO);
    needles.push(String(d), d.toFixed(1), d.toFixed(2), String(lat), String(lon));
  }
  const outputs = [];
  const { logs } = await conLog(async () => {
    for (const cap of caps) {
      const res = await handleConsegna(request({ cap }), baseEnv(), deps());
      outputs.push(await res.clone().text(), JSON.stringify([...res.headers]));
    }
    for (const method of ['GET', 'PUT']) {
      const res = await handleConsegna(request({ cap: '06051' }, { method }), baseEnv(), deps());
      outputs.push(await res.clone().text());
    }
    const res = await handleConsegna(request({ cap: '06051' }, { origin: 'https://evil.example' }), baseEnv(), deps());
    outputs.push(await res.clone().text());
  });
  const haystack = [...outputs, ...logs].join('\n');
  for (const needle of needles) assert.ok(!haystack.includes(needle), `found ${needle}`);
  assert.equal(logs.length, 0, 'nothing is logged');
});

test('every response carries Cache-Control: no-store', async () => {
  const responses = [
    await handleConsegna(request({ cap: '06051' }), baseEnv(), deps()),
    await handleConsegna(request({ cap: '99999' }), baseEnv(), deps()),
    await handleConsegna(request({ cap: '06051' }, { method: 'GET' }), baseEnv(), deps()),
    await handleConsegna(request({ cap: '06051' }, { origin: 'https://evil.example' }), baseEnv(), deps()),
    await handleConsegna(request('{nope', { raw: true }), baseEnv(), deps()),
    await handleConsegna(request({ x: 'a'.repeat(20 * 1024) }), baseEnv(), deps()),
    await handleConsegna(request({ cap: '06051' }), baseEnv(), deps({ rateLimiter: { check: () => false, record() {} } })),
  ];
  for (const res of responses) assert.equal(res.headers.get('Cache-Control'), 'no-store', String(res.status));
  assert.deepEqual(responses.map((r) => r.status), [200, 400, 405, 403, 400, 413, 429]);
});

test('rate limit: the 21st check within 10 minutes from one IP is a 429, other IPs are not affected', async () => {
  assert.equal(CHECK_LIMIT_MAX, 20);
  assert.equal(CHECK_LIMIT_WINDOW_MS, 10 * 60 * 1000);
  let t = 1_000_000;
  const limiter = createMemoryRateLimiter({ max: CHECK_LIMIT_MAX, windowMs: CHECK_LIMIT_WINDOW_MS });
  const d = deps({ rateLimiter: limiter, now: () => t });
  const call = async (ip) => (await handleConsegna(request({ cap: '06051' }, { ip }), baseEnv(), d)).status;
  for (let i = 1; i <= 20; i += 1) assert.equal(await call('198.51.100.1'), 200, `check ${i}`);
  const body = await leggi(await handleConsegna(request({ cap: '06051' }, { ip: '198.51.100.1' }), baseEnv(), d));
  assert.equal(body.status, 429);
  assert.deepEqual(body.body, { ok: false, errore: 'troppi' });
  assert.equal(await call('198.51.100.2'), 200);
  t += CHECK_LIMIT_WINDOW_MS + 1;
  assert.equal(await call('198.51.100.1'), 200, 'the window has passed');
});

test('the default limiter, through the API entry, is also 20 per 10 minutes', async () => {
  const ip = newIp();
  const d = { capData: CAP_DATA, confine: QUADRATO, consegnaManoKm: 30, now: () => 5_000_000 };
  const call = async () => (await handleApiRequest(request({ cap: '06051' }, { ip }), baseEnv(), d)).status;
  for (let i = 0; i < 20; i += 1) assert.equal(await call(), 200);
  assert.equal(await call(), 429);
});

test('the API entry routes /api/consegna, and answers 404 for everything while coming-soon', async () => {
  const live = await handleApiRequest(request({ cap: '06051' }), baseEnv(), deps());
  assert.equal(live.status, 200);
  const soon = await handleApiRequest(request({ cap: '06051' }), baseEnv({ IS_COMING_SOON: true }), deps());
  assert.equal(soon.status, 404);
  const other = await handleApiRequest(new Request(`${ORIGIN}/api/altro`, { method: 'POST' }), baseEnv(), deps());
  assert.equal(other.status, 404);
});

// The client and the real handler, end to end, through a fake fetch.
function fetchVerso(env, extra = {}) {
  return async (url, init) => handleApiRequest(new Request(`${ORIGIN}${url}`, { ...init, headers: { ...init.headers, Origin: ORIGIN, 'CF-Connecting-IP': newIp() } }), env, deps(extra));
}

test('consegna-client against the real handler: ok, sconosciuto, nondisponibile', async () => {
  assert.deepEqual(await verificaCap('06051', { fetch: fetchVerso(baseEnv()) }), { stato: 'ok', comune: 'Dentro', entro: true });
  assert.deepEqual(await verificaCap('00118', { fetch: fetchVerso(baseEnv()) }), { stato: 'ok', comune: 'Roma', entro: false });
  assert.deepEqual(await verificaCap('99999', { fetch: fetchVerso(baseEnv()) }), { stato: 'sconosciuto' });
  assert.deepEqual(await verificaCap('06051', { fetch: fetchVerso(baseEnv({ IS_COMING_SOON: true })) }), { stato: 'nondisponibile' });
  assert.deepEqual(
    await verificaCap('06051', { fetch: fetchVerso(baseEnv(), { rateLimiter: { check: () => false, record() {} } }) }),
    { stato: 'nondisponibile' },
  );
});

// --- The distance function -------------------------------------------------

test('distanzaDalConfineKm: inside is 0, also on several parts', () => {
  assert.equal(distanzaDalConfineKm(43.1, 12.1, QUADRATO), 0);
  const dueParti = [...QUADRATO, [[13.0, 43.0], [13.1, 43.0], [13.1, 43.1], [13.0, 43.1], [13.0, 43.0]]];
  assert.equal(distanzaDalConfineKm(43.05, 13.05, dueParti), 0);
  assert.ok(distanzaDalConfineKm(43.05, 12.6, dueParti) > 20, 'between the two parts');
});

test('distanzaDalConfineKm: a hole is not inside; past a corner the distance is to the corner; no rings is Infinity', () => {
  const conBuco = [...QUADRATO, [[12.05, 43.05], [12.15, 43.05], [12.15, 43.15], [12.05, 43.15], [12.05, 43.05]]];
  assert.equal(distanzaDalConfineKm(43.01, 12.01, conBuco), 0, 'between the outer ring and the hole');
  const nelBuco = distanzaDalConfineKm(43.1, 12.1, conBuco);
  assert.ok(nelBuco > 3 && nelBuco < 5, `centre of the hole is about 4 km from its edge, got ${nelBuco}`);
  const kmLon = KM_LON * Math.cos((43.2 * Math.PI) / 180);
  const dopoAngolo = distanzaDalConfineKm(43.2 + 5 / KM_LAT, 12.2 + 12 / kmLon, QUADRATO);
  assert.ok(Math.abs(dopoAngolo - 13) < 0.05, `5 km north and 12 km east of the corner is 13 km, got ${dopoAngolo}`);
  assert.equal(distanzaDalConfineKm(43.1, 12.1, []), Infinity);
});

// --- The real, committed data ----------------------------------------------

// Measured on the unsimplified polygon of ISTAT; the committed one is simplified
// to 0.1 km, so it must stay within TOLLERANZA_KM of these.
const RIFERIMENTI = [
  ['01100', 'Viterbo', 0, true],
  ['01027', 'Montefiascone', 3.0, true],
  ['05018', 'Orvieto', 15.4, true],
  ['00062', 'Bracciano', 24.4, true],
  ['00063', 'Campagnano di Roma', 27.5, true],
  ['00052', 'Cerveteri', 34.2, false],
  ['00067', 'Morlupo', 35.4, false],
  ['02100', 'Rieti', 52.6, false],
  ['00185', 'Roma', 55.3, false],
  ['20121', 'Milano', 388.8, false],
  ['09124', 'Cagliari', 416.3, false],
];
const TOLLERANZA_KM = 0.3;
const realDeps = () => ({ capData: capIt.cap, confine: confineReale.parti, rateLimiter: createMemoryRateLimiter({ max: 1000 }) });

test('real data: the distance to the committed boundary matches the reference table', () => {
  for (const [cap, luogo, riferimento] of RIFERIMENTI) {
    const [comune, lat, lon] = capIt.cap[cap];
    assert.equal(comune, luogo, `${cap} is ${luogo} in cap-it.json`);
    const d = distanzaDalConfineKm(lat, lon, confineReale.parti);
    assert.ok(Math.abs(d - riferimento) <= TOLLERANZA_KM, `${cap} ${luogo}: ${d.toFixed(2)} km, reference ${riferimento}`);
  }
});

test('real data: the handler says entro for each reference CAP, with the configured 30 km', async () => {
  for (const [cap, luogo, , entro] of RIFERIMENTI) {
    const res = await leggi(await handleConsegna(request({ cap }), baseEnv(), realDeps()));
    assert.equal(res.status, 200, cap);
    assert.deepEqual(res.body, { ok: true, comune: luogo, entro }, cap);
  }
});

test('real data: the configured CAP exists and lies inside the boundary (CAP and ISTAT code match)', () => {
  assert.ok(Object.hasOwn(capIt.cap, config.consegnaCap), `${config.consegnaCap} is in cap-it.json`);
  const [, lat, lon] = capIt.cap[config.consegnaCap];
  assert.equal(distanzaDalConfineKm(lat, lon, confineReale.parti), 0, 'the CAP and the ISTAT code do not match');
  assert.equal(confineReale.comuneIstat, config.consegnaComuneIstat);
});

test('real data: the committed boundary is small, closed and in the right place', () => {
  assert.ok(readFileSync(new URL('../data/consegna-confine.json', import.meta.url)).length < 5 * 1024);
  assert.ok(confineReale.parti.length >= 1);
  for (const anello of confineReale.parti) {
    assert.deepEqual(anello[0], anello.at(-1), 'ring is closed');
    assert.ok(anello.length >= 4);
    for (const [lon, lat] of anello) assert.ok(lon > 11.5 && lon < 12.5 && lat > 42 && lat < 43, `${lon},${lat}`);
  }
});
