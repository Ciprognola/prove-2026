// POST /api/account/sconti-ospite (0.9-T16, D375).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { leggiLinkProvvisorio } from '../lib/account.mjs';
import { USER_ID } from './account-prova.mjs';
import { CHIAVI_SCONTI_OSPITE } from './sconti-ospite.mjs';
import { ENV_EMAIL, TESTI, conEmail } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto', ...ENV_EMAIL };
const QUADRI = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`q${i}`, { titolo: `Q${i}` }]));
const PAGINE = ['uno', 'due'];
const sconto = (tipo, stato) => ({ tipo, percento: 5, stato, codice: stato === 'libero' ? `MARINA-${tipo}` : null });
let rete = 0;

/** A fake Supabase and Resend; `r` answers by the end of the address. */
function prova({ conAccount = false, posto = true, statoAuth = 200, resendStatus = 200, sconti = [sconto('quadri', 'bloccato'), sconto('newsletter', 'bloccato'), sconto('diario', 'libero')], env = ENV } = {}) {
  const calls = [];
  const layer = conEmail(
    async (url, options = {}) => {
      const u = String(url);
      const metodo = options.method ?? 'GET';
      calls.push({ u, metodo, corpo: options.body ? JSON.parse(options.body) : null });
      const j = (dati, status = 200) => new Response(status === 204 ? null : JSON.stringify(dati), { status });
      if (u.endsWith('/rpc/email_con_account')) return j(conAccount);
      if (u.endsWith('/rpc/registra_ospite')) return j(null, 204);
      if (u.endsWith('/rpc/posto_sconto_ospite')) return j(posto);
      if (u.endsWith('/rpc/sblocca_sconti_ospite')) return sconti ? j({ sconti, nuovi: ['diario'] }) : j({}, 500);
      if (u.includes('/auth/v1/admin/users')) return metodo === 'DELETE' ? j({}) : j({ id: USER_ID }, statoAuth);
      return metodo === 'PATCH' ? j(null, 204) : j([{ email: 'mario@example.com' }]);
    },
    { resendStatus },
  );
  const rateLimiter = createMemoryRateLimiter();
  rete += 1;
  const ip = `10.0.0.${rete}`;
  const manda = (corpo = {}, headers = {}) =>
    handleApiRequest(
      new Request(`${ORIGIN}/api/account/sconti-ospite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers },
        body: JSON.stringify({ nome: ' Mario  Rossi ', email: 'Mario@Example.com', visti: ['q1', 'altro'], diario: ['uno', 'due', 'altra'], website: '', ...corpo }),
      }),
      env,
      { fetchImpl: layer.fetchImpl, rateLimiter, quadri: QUADRI, pagine: PAGINE, testi: TESTI },
    );
  return { calls, emails: layer.emails, manda, nomi: () => calls.map((c) => `${c.metodo} ${c.u.split('/').at(-1).split('?')[0]}`) };
}

async function zitto(fn) {
  const { error } = console;
  const righe = [];
  console.error = (...a) => righe.push(a.join(' '));
  try {
    return [await fn(), righe.join('\n')];
  } finally {
    console.error = error;
  }
}

test('a guest who read the whole diary gets an account with the 5% in it, and one email', async () => {
  const p = prova();
  const res = await p.manda();
  assert.deepEqual([res.status, await res.json()], [201, { ok: true }]);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const sblocca = p.calls.find((c) => c.u.endsWith('sblocca_sconti_ospite')).corpo;
  assert.deepEqual(sblocca, { p_utente: USER_ID, p_nome: 'Mario  Rossi', p_visti: ['q1'], p_diario: PAGINE, p_quadri: Object.keys(QUADRI), p_pagine: PAGINE });
  assert.equal(p.emails.length, 1);
  const { to, subject, text } = p.emails[0].body;
  assert.deepEqual(to, ['mario@example.com']);
  assert.match(subject, /1 su 3.*5%/);
  assert.ok(text.startsWith('Ciao Mario  Rossi,\n') && text.includes('★ · · · ☆ · · · ☆\n\nSconti sbloccati: 1 su 3\n'));
  assert.match(text, /Ti manca ancora: guardare i miei quadri e iscriverti alla mia newsletter\./);
  // No code, no password to type: the one link of the body carries it (D386).
  const { password } = p.calls.find((c) => c.metodo === 'POST' && c.u.endsWith('/admin/users')).corpo;
  const links = text.split('\n--\n')[0].match(/https:\S+/g);
  assert.deepEqual(links.map((l) => leggiLinkProvvisorio(l)), [{ tipo: 'provvisoria', email: 'mario@example.com', password }]);
  assert.equal(text.split(password).length, 2);
  assert.doesNotMatch(text, /MARINA-/);
  assert.doesNotMatch(text, /ho ricevuto la tua richiesta|\{\w+\}|undefined/);
  for (const chiave of CHIAVI_SCONTI_OSPITE) assert.ok(TESTI[chiave], chiave);
});

test('two discounts are one email', async () => {
  const p = prova({ sconti: [sconto('quadri', 'libero'), sconto('newsletter', 'bloccato'), sconto('diario', 'libero')] });
  await p.manda({ visti: Object.keys(QUADRI) });
  assert.equal(p.emails.length, 1);
  assert.match(p.emails[0].body.subject, /2 su 3.*10%/);
  assert.match(p.emails[0].body.text, /hai guardato i miei quadri e hai letto tutto il mio diario: [^]*★ · · · ★ · · · ☆/);
});

test('a known email is asked to sign in, and nothing is made', async () => {
  const p = prova({ conAccount: true });
  const res = await p.manda();
  assert.deepEqual([res.status, await res.json()], [409, { errore: 'accesso' }]);
  assert.deepEqual([p.nomi(), p.emails.length], [['POST email_con_account'], 0]);
  // Registered in the same moment from another page.
  assert.equal((await prova({ statoAuth: 422 }).manda()).status, 409);
});

test('nothing earned, a wrong email or a robot makes no account', async () => {
  const p = prova();
  assert.deepEqual(await (await p.manda({ diario: ['uno'] })).json(), { errore: 'dati' });
  assert.deepEqual(await (await p.manda({ email: 'mario' })).json(), { errore: 'email' });
  for (const nome of [undefined, 7, ' ', 'x'.repeat(101)]) assert.deepEqual(await (await p.manda({ nome })).json(), { errore: 'nome' });
  assert.equal((await p.manda({ website: 'x' })).status, 201);
  assert.equal((await p.manda({}, { Origin: 'https://altro.example' })).status, 403);
  assert.equal((await p.manda({ visti: 7, diario: null })).status, 400);
  assert.equal(p.calls.length, 0);
});

test('the limits: per connection, and per day for the whole site', async () => {
  const oggi = prova({ posto: false });
  const res = await oggi.manda();
  assert.deepEqual([res.status, await res.json()], [429, { errore: 'oggi' }]);
  assert.ok(!oggi.nomi().includes('POST users'));
  const p = prova();
  for (let n = 0; n < 5; n += 1) assert.equal((await p.manda({ email: `a${n}@example.com` })).status, 201);
  assert.deepEqual(await (await p.manda()).json(), { errore: 'troppi' });
});

test('when the discount or the email fails, the account is taken back and the visitor can try again', async () => {
  for (const guasto of [{ sconti: null }, { sconti: [sconto('diario', 'usato')] }, { resendStatus: 429 }]) {
    const p = prova(guasto);
    const [res, log] = await zitto(() => p.manda());
    assert.equal(res.status, 502);
    assert.ok(p.calls.some((c) => c.metodo === 'DELETE' && c.u.endsWith(USER_ID)));
    assert.deepEqual(p.calls.at(-1).corpo, { account_creato_il: null });
    assert.doesNotMatch(log, /mario/i);
  }
  assert.equal((await prova({ env: { ...ENV, RESEND_API_KEY: undefined } }).manda()).status, 503);
});
