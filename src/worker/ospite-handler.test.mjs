import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { makeWaitUntil } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto' };

function prova({ ospite = null, account = null, statoAuth = 200, statoLettura = 200, rateLimiter = createMemoryRateLimiter() } = {}) {
  const calls = [];
  const w = makeWaitUntil();
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/profili_ospite?')) return new Response(JSON.stringify(ospite ? [{ nome: ospite, account_creato_il: account }] : []), { status: statoLettura });
    return new Response('{}', { status: statoAuth });
  };
  const manda = (body, { origin = ORIGIN, tipo = 'application/json', env = ENV } = {}) =>
    handleApiRequest(new Request(`${ORIGIN}/api/account/ospite`, { method: 'POST', headers: { 'Content-Type': tipo, Origin: origin }, body: JSON.stringify(body) }), env, { fetchImpl, rateLimiter, waitUntil: w.waitUntil });
  return { calls, w, manda };
}

test('a guest gets the link: a new account with a random password, never one from the request', async () => {
  const { calls, w, manda } = prova({ ospite: 'Mario' });
  const res = await manda({ email: ' Mario@Example.com ', password: 'scelta-da-altri' });
  assert.equal(res.status, 202);
  await w.settle();
  assert.match(calls[0].url, /profili_ospite\?email=eq\.mario%40example\.com&select=nome,account_creato_il&limit=1$/);
  assert.match(calls[1].url, /^https:\/\/aaaaaaaaaaaaaaaaaaaa\.supabase\.co\/auth\/v1\/signup\?redirect_to=https%3A%2F%2Fpreview\.example\.workers\.dev%2Faccedi%2F$/);
  assert.match(calls[1].options.headers.apikey, /^sb_publishable_/, 'the public key, not the secret');
  const { email, password, data } = JSON.parse(calls[1].options.body);
  assert.deepEqual([email, data], ['mario@example.com', { nome: 'Mario' }]);
  assert.ok(password.length >= 40 && password.length <= 72 && password !== 'scelta-da-altri');
});

test('the answer is the same with and without a guest profile, and when something fails', async () => {
  const errore = console.error;
  const righe = [];
  console.error = (...a) => righe.push(a.join(' '));
  try {
    for (const caso of [{ ospite: 'Mario' }, {}, { ospite: 'Mario', statoAuth: 429 }, { statoLettura: 500 }]) {
      const { w, manda } = prova(caso);
      const res = await manda({ email: 'mario@example.com' });
      assert.equal(res.status, 202);
      assert.deepEqual(await res.json(), { ok: true });
      await w.settle();
    }
  } finally {
    console.error = errore;
  }
  assert.equal(righe.length, 2);
  assert.ok(!righe.join().includes('mario'), 'no email in the log');
});

test('without a guest profile nothing is asked of Supabase Auth', async () => {
  const { calls, w, manda } = prova();
  await manda({ email: 'mario@example.com' });
  await w.settle();
  assert.equal(calls.length, 1);
});

test('refused: a bad email, another site, another type, too many tries', async () => {
  const { calls, w, manda } = prova({ ospite: 'Mario', rateLimiter: createMemoryRateLimiter({ max: 1 }) });
  assert.equal((await manda({ email: 'no' })).status, 400);
  assert.equal((await manda({})).status, 400);
  assert.equal((await manda({ email: 'a@b.it' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await manda({ email: 'a@b.it' }, { tipo: 'text/plain' })).status, 415);
  assert.equal((await manda({ email: 'a@b.it' })).status, 202);
  assert.equal((await manda({ email: 'a@b.it' })).status, 429);
  await w.settle();
  assert.equal(calls.length, 2);
});

test('with an account already made (0.7-T13): a registration gets the reset link, "Password dimenticata" nothing more', async () => {
  const account = '2026-12-22T10:00:00Z';
  const reg = prova({ ospite: 'Mario', account });
  await reg.manda({ email: 'Mario@example.com', registrazione: true });
  await reg.w.settle();
  assert.match(reg.calls[1].url, /\/auth\/v1\/recover\?redirect_to=/);
  assert.deepEqual(JSON.parse(reg.calls[1].options.body), { email: 'mario@example.com' });

  const reset = prova({ ospite: 'Mario', account });
  await reset.manda({ email: 'mario@example.com' });
  await reset.w.settle();
  assert.equal(reset.calls.length, 1, 'the page has asked Supabase Auth itself');

  const senza = prova({ ospite: 'Mario' });
  await senza.manda({ email: 'mario@example.com', registrazione: true });
  await senza.w.settle();
  assert.equal(senza.calls.length, 1, 'the registration sends its own link');
});
