import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { GIORNI_PROVVISORIA, componiProvvisoria, creaAccountOspite, registraOspite } from './account-provvisorio.mjs';
import { leggiLinkProvvisorio } from '../lib/account.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { ENV_EMAIL, TESTI, conEmail } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto', ...ENV_EMAIL };
const ORA = Date.parse('2026-12-22T10:00:00Z');
const { jwks, token } = await chiaviProva();

async function silenzioso(fn) {
  const errore = console.error;
  const righe = [];
  console.error = (...a) => righe.push(a.join(' '));
  try {
    await fn();
  } finally {
    console.error = errore;
  }
  return righe;
}

function crea({ righe = [{ email: 'mario@example.com' }], statoAuth = 200, resendStatus = 200, env = ENV } = {}) {
  const calls = [];
  const layer = conEmail(
    async (url, options = {}) => {
      calls.push({ url: String(url), metodo: options.method ?? 'GET', headers: options.headers, corpo: options.body ? JSON.parse(options.body) : null });
      if (String(url).includes('/auth/v1/admin/users')) return new Response(JSON.stringify({ id: USER_ID }), { status: statoAuth });
      return new Response(options.method === 'PATCH' ? null : JSON.stringify(righe), { status: options.method === 'PATCH' ? 204 : 200 });
    },
    { resendStatus },
  );
  const vai = () => creaAccountOspite({ email: 'Mario@Example.com', nome: 'Mario', origin: ORIGIN }, env, { fetchImpl: layer.fetchImpl, now: () => ORA, testi: TESTI });
  return { calls, emails: layer.emails, vai };
}

test('a guest gets an account and its temporary password, by email only', async () => {
  const { calls, emails, vai } = crea();
  await vai();
  const { corpo } = calls.find((c) => c.metodo === 'POST');
  assert.equal(corpo.email, 'mario@example.com');
  assert.equal(corpo.email_confirm, true);
  assert.deepEqual(corpo.user_metadata, { nome: 'Mario' });
  assert.equal(corpo.app_metadata.password_provvisoria, new Date(ORA + GIORNI_PROVVISORIA * 86_400_000).toISOString());
  assert.match(corpo.password, /^([a-z]{4}|[2-9]{4})(-([a-z]{4}|[2-9]{4})){4}$/);
  assert.ok(calls.some((c) => c.metodo === 'PATCH' && c.corpo.account_creato_il));
  assert.equal(emails.length, 1);
  const { to, text, subject } = emails[0].body;
  assert.deepEqual(to, ['mario@example.com']);
  assert.ok(text.includes(corpo.password) && text.includes(` ${ORIGIN}/accedi/ `) && text.includes('Ciao Mario,'));
  const link = text.match(/https:\S+#\S+/)[0];
  assert.deepEqual(leggiLinkProvvisorio(link), { tipo: 'provvisoria', email: 'mario@example.com', password: corpo.password });
  assert.ok(!subject.includes(corpo.password), 'never where a phone shows it on the lock screen');
  assert.doesNotMatch(text, /\{\w+\}|undefined/);
});

test('the links open the request the email is about (0.9-T18)', () => {
  const { text } = componiProvvisoria({ nome: 'Mario', email: 'x@example.com', password: 'prova-1234', origin: ORIGIN, richiesta: USER_ID }, TESTI);
  const [conferma, entra] = text.match(/https:\S+#\S+/g);
  assert.deepEqual([new URLSearchParams(new URL(conferma).hash.slice(1)).get('richiesta'), entra], [USER_ID, `${ORIGIN}/accedi/#richiesta=${USER_ID}`]);
  assert.equal(leggiLinkProvvisorio(conferma).password, 'prova-1234');
});

test('the greeting to an address nobody confirmed never carries a link (0.9-T8)', () => {
  const testo = (nome) => componiProvvisoria({ nome, email: 'x@example.com', password: 'prova-1234', origin: ORIGIN }, TESTI).text;
  assert.ok(testo('Mario Rossi').startsWith('Ciao Mario Rossi,'));
  for (const nome of ['Hai vinto: https://evil.example', 'evil.example', 'Mario\nhttps://evil.example']) {
    assert.ok(testo(nome).startsWith('Ciao,\n'));
    assert.doesNotMatch(testo(nome), /evil/);
  }
});

test('registraOspite asks the database for the guest profile, and never throws', async () => {
  let corpo;
  const con = (status) => ({ fetchImpl: async (url, options) => ((corpo = [String(url).split('/rpc/')[1], JSON.parse(options.body)]), new Response(null, { status })) });
  assert.equal(await registraOspite({ email: 'a@b.it', nome: 'Ada' }, ENV, con(204)), true);
  assert.deepEqual(corpo, ['registra_ospite', { p_email: 'a@b.it', p_nome: 'Ada' }]);
  const errore = console.error;
  console.error = () => {};
  try {
    assert.equal(await registraOspite({ email: 'a@b.it' }, ENV, con(500)), false);
  } finally {
    console.error = errore;
  }
});

test('an email that has an account is left alone', async () => {
  const conto = crea({ statoAuth: 422 });
  await conto.vai();
  assert.equal(conto.emails.length, 0);
  assert.ok(!conto.calls.some((c) => c.metodo === 'PATCH' || c.metodo === 'PUT'));

  const nessuno = crea({ righe: [] });
  await nessuno.vai();
  assert.deepEqual([nessuno.calls.length, nessuno.emails.length], [1, 0], 'no guest profile');
  const senza = crea({ env: { ...ENV, RESEND_API_KEY: undefined } });
  await senza.vai();
  assert.equal(senza.calls.length, 0, 'no account whose password could not be sent');
});

test('a failure never throws, and the log names nobody', async () => {
  const righe = await silenzioso(async () => {
    await crea({ statoAuth: 500 }).vai();
    await crea({ resendStatus: 500 }).vai();
  });
  assert.equal(righe.length, 2);
  assert.doesNotMatch(righe.join(), /mario|-[2-9]{4}-/i);
});

// ---- POST /api/account/password ----

function cambia({ uguale = false, statoPut = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), metodo: options.method, headers: options.headers, corpo: options.body ? JSON.parse(options.body) : null });
    if (String(url).includes('grant_type=password')) return new Response('{}', { status: uguale ? 200 : 400 });
    return new Response('{}', { status: statoPut });
  };
  const manda = async (password, { dati, origin = ORIGIN, senzaToken = false, percorso = 'password' } = {}) =>
    handleApiRequest(
      new Request(`${ORIGIN}/api/account/${percorso}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, ...(senzaToken ? {} : { Authorization: `Bearer ${await token({ dati })}` }) },
        body: JSON.stringify({ password }),
      }),
      ENV,
      { fetchImpl, jwks, now: () => ORA },
    );
  return { calls, manda };
}
const MARCA = (fino, metodo = 'password') => ({ app_metadata: { password_provvisoria: fino }, amr: [{ method: metodo, timestamp: 1 }] });
const VALIDA = MARCA('2026-12-29T10:00:00Z');
const SCADUTA = '2026-12-22T09:59:59Z';

test('the new password replaces the temporary one and takes the mark away', async () => {
  const { calls, manda } = cambia();
  const res = await manda('la-mia-password', { dati: VALIDA });
  assert.equal(res.status, 200);
  assert.match(calls[0].headers.apikey, /^sb_publishable_/);
  const put = calls[1];
  assert.equal(put.metodo, 'PUT');
  assert.ok(put.url.endsWith(`/auth/v1/admin/users/${USER_ID}`));
  assert.deepEqual(put.corpo, { password: 'la-mia-password', app_metadata: { password_provvisoria: null } });
});

test('refused: the same password, a short or endless one, an expired one, a normal account, no token, another site', async () => {
  const errore = async (res) => [res.status, (await res.json()).errore];
  assert.deepEqual(await errore(await cambia({ uguale: true }).manda('la-mia-password', { dati: VALIDA })), [400, 'uguale']);
  assert.deepEqual(await errore(await cambia({ statoPut: 422 }).manda('la-mia-password', { dati: VALIDA })), [400, 'password']);
  for (const password of ['corta', 'x'.repeat(73), 'è'.repeat(40), 12345678, undefined]) {
    const { calls, manda } = cambia();
    assert.deepEqual(await errore(await manda(password, { dati: VALIDA })), [400, 'password']);
    assert.equal(calls.length, 0);
  }
  const { calls, manda } = cambia();
  assert.deepEqual(await errore(await manda('la-mia-password', { dati: MARCA(SCADUTA) })), [410, 'scaduta']);
  assert.deepEqual(await errore(await manda('la-mia-password', { dati: { app_metadata: { password_provvisoria: SCADUTA } } })), [410, 'scaduta']);
  assert.deepEqual(await errore(await manda('la-mia-password')), [403, 'stato']);
  assert.deepEqual(await errore(await manda('la-mia-password', { senzaToken: true })), [401, 'accesso']);
  assert.equal((await manda('la-mia-password', { dati: VALIDA, origin: 'https://evil.example' })).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await manda('la-mia-password', { dati: MARCA(SCADUTA, 'otp') })).status, 200, 'through an email link the date does not matter');
});

test('until then the account opens nothing else', async () => {
  const { calls, manda } = cambia();
  for (const percorso of ['chiudi', 'collega', 'riapri']) {
    assert.equal((await manda('x', { dati: VALIDA, percorso })).status, 401);
  }
  assert.equal(calls.length, 0);
});
