import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { GIORNI_PROVVISORIA, componiProvvisoria, creaAccountOspite, mandaPromemoriaAccount, registraOspite } from './account-provvisorio.mjs';
import { leggiLinkProvvisorio } from '../lib/account.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { ENV_EMAIL, TESTI, conEmail } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 'segreto', ...ENV_EMAIL };
const ORA = Date.parse('2026-12-22T10:00:00Z');
const MOTIVO = { oggetto: 'Il tuo 5%', testo: 'Eccolo.', link: 'Scegli la password: {link}', coda: [], scadenza: 'Vale {giorni} giorni.' };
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
  const vai = () => creaAccountOspite({ email: 'Mario@Example.com', nome: 'Mario', origin: ORIGIN, dopo: async () => MOTIVO }, env, { fetchImpl: layer.fetchImpl, now: () => ORA, testi: TESTI });
  return { calls, emails: layer.emails, vai };
}

test('a guest gets an account, and by email the link to choose its password', async () => {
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
  assert.ok(text.includes('Ciao Mario,'));
  const link = text.match(/https:\S+#\S+/)[0];
  assert.deepEqual(leggiLinkProvvisorio(link), { tipo: 'provvisoria', email: 'mario@example.com', password: corpo.password });
  assert.ok(!subject.includes(corpo.password) && !text.replace(link, '').includes(corpo.password), 'the password only inside the link');
  assert.doesNotMatch(text, /\{\w+\}|undefined/);
});

test('the greeting to an address nobody confirmed never carries a link (0.9-T8)', () => {
  const testo = (nome) => componiProvvisoria({ nome, email: 'x@example.com', password: 'prova-1234', origin: ORIGIN, motivo: MOTIVO }, TESTI).text;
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

test('a week before a temporary account ends, one email brings a new password link (0.9.6-T3)', async () => {
  const scade = new Date(ORA + 7 * 86_400_000).toISOString();
  const righe = [
    { id: 'p1', utente: USER_ID, nome: 'Mario', email: 'mario@example.com', scade_il: scade, lettera: true },
    { id: 'p2', utente: USER_ID, nome: 'Ada', email: 'ada@example.com', scade_il: scade, lettera: false },
  ];
  const prova = async (opzioni, env = { ...ENV, PRINCIPALE: true, EMAIL_ARTISTA: 'marina@example.com' }) => {
    const chiamate = [];
    const layer = conEmail(async (url, options = {}) => {
      chiamate.push({ via: new URL(url).pathname.split('/').at(-1), corpo: JSON.parse(options.body) });
      return String(url).includes('prendi_promemoria') ? new Response(JSON.stringify(righe)) : new Response(String(url).includes('/auth/') ? '{}' : null, { status: String(url).includes('/auth/') ? 200 : 204 });
    }, opzioni);
    const errori = await silenzioso(() => mandaPromemoriaAccount(env, { fetchImpl: layer.fetchImpl, now: () => ORA, testi: TESTI, origin: ORIGIN }));
    return { chiamate, emails: layer.emails, errori };
  };
  const { chiamate, emails } = await prova();
  assert.equal(emails.length, 2);
  const [mario, ada] = emails.map((e) => e.body);
  assert.match(mario.text, /29 dicembre 2026/);
  assert.match(mario.text, /newsletter/);
  assert.doesNotMatch(ada.text, /non ricevi più la mia newsletter/);
  assert.doesNotMatch(mario.text + ada.text, /\{\w+\}|undefined/);
  const { corpo } = chiamate.find((c) => c.via === USER_ID);
  assert.equal(corpo.app_metadata.password_provvisoria, scade);
  assert.equal(leggiLinkProvvisorio(mario.text.match(/https:\S+#\S+/)[0]).password, corpo.password);
  assert.deepEqual(chiamate.filter((c) => c.via === 'segna_promemoria_account').map((c) => c.corpo.p_id), ['p1', 'p2']);

  const guasto = await prova({ resendStatus: 500 });
  assert.ok(!guasto.chiamate.some((c) => c.via === 'segna_promemoria_account'), 'not marked: it is sent again later');
  assert.deepEqual(guasto.errori, ['promemoria account non inviato (email 500)']);
  assert.deepEqual((await prova({}, ENV)).chiamate, [], 'never from the preview of a branch');
});
