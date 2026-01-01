// The account made while sending a request, and its email to confirm (0.9.1-T11, D405, D406).
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { leggiLinkConferma } from '../lib/account.mjs';
import { CHIAVI_CONFERMA, componiConferma, firmaConferma } from './account-nuovo.mjs';
import { NON_CONFERMATA, USER_ID, chiaviProva } from './account-prova.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { handleApiRequest } from './contact-handler.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const SEGRETO = 'segreto-dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: SEGRETO, ...ENV_EMAIL };
const ORA = Date.parse('2026-12-23T18:00:00Z');
const DATI = { nome: ' Lia Bianchi ', email: 'Lia@Example.com', password: 'girasole-9' };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

const json = (dati, status = 200, headers = {}) => new Response(dati === null ? null : JSON.stringify(dati), { status, headers });

function mondo({ conAccount = false, senzaPassword = false, nuovi = 0, auth = () => json({ id: USER_ID }), ospite = 204, daConfermare = true, resendStatus = 200 } = {}) {
  const calls = [];
  const limiti = { rateLimiter: createMemoryRateLimiter(), rateLimiterAccesso: createMemoryRateLimiter({ max: 5 }), rateLimiterRimanda: createMemoryRateLimiter({ max: 3 }) };
  const w = makeWaitUntil();
  const layer = conEmail(async (url, options = {}) => {
    const u = String(url);
    const metodo = options.method ?? 'GET';
    calls.push({ url: u, metodo, headers: options.headers, corpo: options.body ? JSON.parse(options.body) : null });
    if (u.endsWith('/rpc/email_con_account')) return json(conAccount);
    if (u.endsWith('/rpc/account_senza_password')) return json(senzaPassword);
    if (u.endsWith('/rpc/registra_ospite')) return json(null, ospite);
    if (u.includes('/profili_ospite?')) return metodo === 'PATCH' ? json(null, 204) : json([], 200, { 'Content-Range': `*/${nuovi}` });
    if (u.endsWith('/auth/v1/admin/users')) return auth();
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
  const creati = () => calls.filter((c) => c.metodo === 'POST' && c.url.endsWith('/admin/users'));
  const tolti = () => calls.filter((c) => c.metodo === 'PUT');
  return { calls, emails: layer.emails, manda, creati, tolti };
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

test('a new email gets an account with the password typed, marked as still to confirm', async () => {
  const m = mondo();
  assert.deepEqual(await m.manda('nuovo', DATI), { stato: 201, dati: { ok: true } });
  assert.deepEqual(m.creati().map((c) => c.corpo), [{
    email: 'lia@example.com',
    password: 'girasole-9',
    email_confirm: true,
    user_metadata: { nome: 'Lia Bianchi' },
    app_metadata: { email_da_confermare: new Date(ORA).toISOString() },
  }]);
  assert.ok(m.calls.some((c) => c.metodo === 'PATCH' && c.corpo.account_creato_il), 'counted for the hourly limit');
});

test('its email has a link to confirm, and never the password', async () => {
  const m = mondo();
  await m.manda('nuovo', DATI);
  assert.equal(m.emails.length, 1);
  const { to, text, html } = m.emails[0].body;
  assert.deepEqual(to, ['lia@example.com']);
  const link = text.match(/https:\S+#\S+/)[0];
  assert.deepEqual(leggiLinkConferma(link), { tipo: 'conferma_email', token: await firmaConferma({ id: USER_ID, email: 'lia@example.com' }, SEGRETO) });
  assert.ok(!`${text}${html ?? ''}`.includes(DATI.password));
  assert.doesNotMatch(text, /\{\w+\}|undefined/);
});

test('every text of the email exists, and a name with a link in it is not greeted', () => {
  for (const chiave of CHIAVI_CONFERMA) assert.ok(TESTI[chiave], chiave);
  assert.doesNotMatch(componiConferma({ nome: 'Vinci su evil.example', email: 'a@b.it', link: 'x' }, TESTI).text, /evil/);
});

test('an email with an account: 409, and whether its password was ever chosen', async () => {
  for (const senzaPassword of [true, false]) {
    const m = mondo({ conAccount: true, senzaPassword });
    assert.deepEqual(await m.manda('nuovo', DATI), { stato: 409, dati: { errore: 'accesso', senza_password: senzaPassword } });
    assert.equal(m.creati().length, 0);
    assert.equal(m.emails.length, 0);
  }
  const insieme = mondo({ auth: () => json({ error_code: 'email_exists' }, 422) });
  assert.deepEqual(await insieme.manda('nuovo', DATI), { stato: 409, dati: { errore: 'accesso', senza_password: false } });
  assert.equal(insieme.emails.length, 0, 'two at the same moment: one account, one email');
});

test('name, email and password are checked before anything is asked', async () => {
  for (const [male, errore] of [
    [{ nome: '  ' }, 'nome'], [{ nome: 'a'.repeat(101) }, 'nome'], [{ email: 'lia@' }, 'email'], [{ email: 7 }, 'email'],
    [{ password: 'corta' }, 'password'], [{ password: undefined }, 'password'], [{ password: 'é'.repeat(40) }, 'password'],
  ]) {
    const m = mondo();
    assert.deepEqual(await m.manda('nuovo', { ...DATI, ...male }), { stato: 400, dati: { errore } }, JSON.stringify(male));
    assert.equal(m.calls.length, 0);
  }
  const debole = mondo({ auth: () => json({ error_code: 'weak_password' }, 422) });
  assert.deepEqual(await debole.manda('nuovo', DATI), { stato: 400, dati: { errore: 'password' } });
});

test('limits: per address, per hour on the whole site, and how often an email is told', async () => {
  const m = mondo();
  for (let i = 0; i < 5; i += 1) assert.equal((await m.manda('nuovo', DATI)).stato, 201);
  assert.equal((await m.manda('nuovo', DATI)).stato, 429);
  assert.equal(m.creati().length, 5);
  const pieno = mondo({ nuovi: 50 });
  assert.equal((await pieno.manda('nuovo', DATI)).stato, 429);
  assert.equal(pieno.creati().length, 0);
});

test('other sites, other methods, no key and a failing Supabase make no account', async () => {
  const m = mondo();
  assert.equal((await m.manda('nuovo', DATI, { headers: { Origin: 'https://evil.example' } })).stato, 403);
  assert.equal((await m.manda('nuovo', DATI, { method: 'GET' })).stato, 405);
  assert.equal((await m.manda('nuovo', DATI, { headers: { 'Content-Type': 'text/plain' } })).stato, 415);
  assert.equal((await m.manda('nuovo', { ...DATI, nome: 'a'.repeat(3000) })).stato, 413);
  assert.equal((await m.manda('nuovo', DATI, { env: { ...ENV, SUPABASE_SECRET_KEY_DEV: '' } })).stato, 503);
  assert.equal(m.creati().length, 0);
  const righe = await zitto(async () => {
    assert.equal((await mondo({ ospite: 500 }).manda('nuovo', DATI)).stato, 502);
    assert.equal((await mondo({ auth: () => json({}, 500) }).manda('nuovo', DATI)).stato, 502);
    // The email fails: the account is there, and its page offers the email again.
    assert.equal((await mondo({ resendStatus: 500 }).manda('nuovo', DATI)).stato, 201);
  });
  assert.match(righe, /conferma non inviata/);
  assert.doesNotMatch(righe, /lia|girasole/i, 'nothing personal in the log');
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
