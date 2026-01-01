// The email still to confirm of an account made while sending a request with 0.9.1 (0.9.1-T11, D406).
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIAVI_CONFERMA, componiConferma, firmaConferma } from './account-nuovo.mjs';
import { NON_CONFERMATA, USER_ID, chiaviProva } from './account-prova.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { handleApiRequest } from './contact-handler.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const SEGRETO = 'segreto-dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: SEGRETO, ...ENV_EMAIL };
const ORA = Date.parse('2026-12-23T18:00:00Z');

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

const json = (dati, status = 200, headers = {}) => new Response(dati === null ? null : JSON.stringify(dati), { status, headers });

function mondo({ auth = () => json({ id: USER_ID }), daConfermare = true, resendStatus = 200 } = {}) {
  const calls = [];
  const limiti = { rateLimiter: createMemoryRateLimiter(), rateLimiterRimanda: createMemoryRateLimiter({ max: 3 }) };
  const w = makeWaitUntil();
  const layer = conEmail(async (url, options = {}) => {
    const u = String(url);
    const metodo = options.method ?? 'GET';
    calls.push({ url: u, metodo, headers: options.headers, corpo: options.body ? JSON.parse(options.body) : null });
    if (u.includes('/auth/v1/admin/users/')) return metodo === 'PUT' ? auth() : json(daConfermare ? NON_CONFERMATA : { app_metadata: {} });
    throw new Error(`unexpected ${metodo} ${u}`);
  }, { resendStatus });
  const manda = async (percorso, corpo, { token, method = 'POST', headers = {}, env = ENV } = {}) => {
    const h = { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers };
    const res = await handleApiRequest(new Request(`${ORIGIN}/api/account/${percorso}`, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(corpo) }), env, {
      fetchImpl: layer.fetchImpl, jwks: chiavi.jwks, now: () => ORA, waitUntil: w.waitUntil, testi: TESTI, ...limiti,
    });
    await w.settle();
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    return { stato: res.status, dati: await res.json() };
  };
  const tolti = () => calls.filter((c) => c.metodo === 'PUT');
  return { calls, emails: layer.emails, manda, tolti };
}

async function zitto(fn) {
  const errore = console.error;
  const righe = [];
  console.error = (...a) => righe.push(a.join(' '));
  try {
    await fn();
  } finally {
    console.error = errore;
  }
  return righe.join('\n');
}
const nonConfermata = (extra = {}) => chiavi.token({ dati: { email: 'lia@example.com', ...NON_CONFERMATA, ...extra } });

test('every text of the email exists, and a name with a link in it is not greeted', () => {
  for (const chiave of CHIAVI_CONFERMA) assert.ok(TESTI[chiave], chiave);
  assert.doesNotMatch(componiConferma({ nome: 'Vinci su evil.example', email: 'a@b.it', link: 'x' }, TESTI).text, /evil/);
});

test('the link confirms only for who is signed in to that very account', async () => {
  const giusto = await firmaConferma({ id: USER_ID, email: 'lia@example.com' }, SEGRETO);
  const m = mondo();
  assert.equal((await m.manda('conferma', { token: giusto })).stato, 401, 'signed out: nothing happens');
  for (const token of [
    undefined, '', 'a'.repeat(64),
    await firmaConferma({ id: USER_ID, email: 'altra@example.com' }, SEGRETO),
    await firmaConferma({ id: '99999999-0000-4000-8000-000000000000', email: 'lia@example.com' }, SEGRETO),
    await firmaConferma({ id: USER_ID, email: 'lia@example.com' }, 'altro-segreto'),
  ]) assert.deepEqual(await m.manda('conferma', { token }, { token: await nonConfermata() }), { stato: 400, dati: { errore: 'link' } });
  assert.equal(m.tolti().length, 0);

  assert.deepEqual(await m.manda('conferma', { token: giusto }, { token: await nonConfermata({ amr: [{ method: 'password' }] }) }), { stato: 200, dati: { ok: true } });
  assert.deepEqual(m.tolti().map((c) => [c.url.endsWith(USER_ID), c.corpo]), [[true, { app_metadata: { email_da_confermare: null } }]]);
});

test('a session opened from a link in the inbox needs no other proof', async () => {
  const m = mondo();
  assert.equal((await m.manda('conferma', {}, { token: await nonConfermata({ amr: [{ method: 'otp' }] }) })).stato, 200);
  assert.equal(m.tolti().length, 1);
});

test('once the owner took the account over, an older token opens nothing', async () => {
  const m = mondo({ daConfermare: false });
  assert.equal((await m.manda('conferma', { token: 'x' }, { token: await nonConfermata() })).stato, 401);
  assert.equal(m.tolti().length, 0);
});

test('an account already confirmed: 200, and nothing is done', async () => {
  const m = mondo();
  const token = await chiavi.token();
  assert.equal((await m.manda('conferma', { token: 'x' }, { token })).stato, 200);
  assert.equal((await m.manda('conferma/rimanda', {}, { token })).stato, 200);
  assert.deepEqual([m.tolti().length, m.emails.length], [0, 0]);
});

test('the same email again, 3 times an hour for one account', async () => {
  const m = mondo();
  const token = await nonConfermata({ user_metadata: { nome: 'Lia' } });
  for (let i = 0; i < 3; i += 1) assert.equal((await m.manda('conferma/rimanda', {}, { token })).stato, 200);
  assert.equal((await m.manda('conferma/rimanda', {}, { token })).stato, 429);
  assert.equal(m.emails.length, 3);
  assert.deepEqual(m.emails[0].body.to, ['lia@example.com']);
  await zitto(async () => assert.equal((await mondo({ resendStatus: 500 }).manda('conferma/rimanda', {}, { token })).stato, 502));
});
