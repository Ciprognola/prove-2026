// An offer from someone signed out: the form, the email's button, the password (0.9.2-T3, D445, D446).
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { leggiLinkOfferta } from '../lib/account.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { handleApiRequest } from './contact-handler.mjs';
import { CHIAVI_OFFERTA, firmaOfferta } from './offerta-sospesa.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const SEGRETO = 'segreto-dev';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: SEGRETO, ...ENV_EMAIL };
const OFFERTA = '7a0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
const DEL_BROWSER = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
const RICHIESTA = '9c0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
const CATALOGO = { everest: { numero: 3, titolo: 'Everest', prezzo_eur: 150 }, maiko: { numero: 13, titolo: 'Maiko', prezzo_eur: 200 } };
const CAMPI = { name: 'Lia Bianchi', email: 'Lia@Example.com', message: '', quadri: ['maiko', 'everest'], page: '/in-vendita', paese: 'FR', website: '', started_at: Date.now() - 60_000, id_browser: DEL_BROWSER, usa_sconti: true };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});
const json = (dati, status = 200) => new Response(dati === null ? null : JSON.stringify(dati), { status });
const rifiuto = (message) => json({ code: 'P0001', message }, 400);

/** A Supabase that keeps one waiting offer. `account`: null, or `{ id, password }`. `rompi`: a path that answers 500, once. */
function mondo({ account = null, tenuti = [], sospendi, rimanda, auth, rompi = null, resendStatus = 200 } = {}) {
  const w = makeWaitUntil();
  const calls = [];
  const stato = { account, riga: null, tenuti, rompi };
  const layer = conEmail(async (url, options = {}) => {
    const u = String(url);
    const metodo = options.method ?? 'GET';
    const corpo = options.body ? JSON.parse(options.body) : null;
    calls.push({ u, metodo, corpo });
    if (stato.rompi && u.includes(stato.rompi)) {
      stato.rompi = null;
      return json({}, 500);
    }
    if (u.endsWith('/rpc/email_con_account')) return json(stato.account !== null);
    if (u.endsWith('/rpc/stato_account')) return json(stato.account);
    if (u.endsWith('/rpc/sospendi_offerta')) {
      if (sospendi) return sospendi();
      stato.riga = { id: OFFERTA, id_browser: corpo.p_id_browser, tipo: corpo.p_tipo, email: corpo.p_email.toLowerCase(), nome: corpo.p_nome, dati: corpo.p_dati, foto_path: corpo.p_foto, anteprima_path: corpo.p_anteprima, inviata_il: null, richiesta_id: null };
      return json({ id: OFFERTA, gia: false, inviata: false, email: true });
    }
    if (u.endsWith('/rpc/leggi_sospesa')) return json(stato.riga && (corpo.p_id === OFFERTA || corpo.p_id_browser === stato.riga.id_browser) ? stato.riga : null);
    if (u.endsWith('/rpc/rimanda_sospesa')) return rimanda ? rimanda() : json(stato.riga);
    if (u.endsWith('/rpc/email_sospesa_persa')) return json(null, 204);
    if (u.endsWith('/rpc/chiudi_sospesa')) {
      Object.assign(stato.riga, { inviata_il: '2026-12-23T18:00:00Z', richiesta_id: corpo.p_richiesta });
      return json(null, 204);
    }
    if (u.endsWith('/rpc/registra_ospite')) return json(null, 204);
    if (u.includes('/profili_ospite?')) return json(null, 204);
    if (u.includes('/auth/v1/admin/users')) {
      if (auth) return auth();
      stato.account = { id: USER_ID, password: true };
      return json({ id: USER_ID });
    }
    if (u.includes('/rest/v1/profili?')) return json([{ nome: 'Lia', ruolo: 'utente', chiuso_il: null }]);
    if (u.endsWith('/rest/v1/profili')) return json(null, 201);
    if (u.includes('/rest/v1/offerte?')) return json(stato.tenuti);
    if (u.includes('id_browser.eq.')) return json([]);
    if (u.includes('created_at=gte.')) return new Response(null, { status: 200, headers: { 'Content-Range': '0-0/0' } });
    if (u.endsWith('/rpc/invia_richiesta_dove')) return json({ richiesta: RICHIESTA, numero: 'K7XQ2M', aggiornata: false, gia: false });
    if (u.endsWith('/rpc/segna_campagna')) return json(null, 204);
    throw new Error(`unexpected ${metodo} ${u}`);
  }, { resendStatus });
  const limiti = { rateLimiter: createMemoryRateLimiter({ max: 100 }), rateLimiterAccesso: createMemoryRateLimiter({ max: 100 }), rateLimiterInvii: createMemoryRateLimiter({ max: 100 }) };
  async function manda(percorso, corpo, { token, method = 'POST', headers = {}, env = ENV } = {}) {
    const res = await handleApiRequest(
      new Request(`${ORIGIN}/api/${percorso}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: method === 'GET' ? undefined : JSON.stringify(corpo) }),
      env,
      { fetchImpl: layer.fetchImpl, jwks: chiavi.jwks, waitUntil: w.waitUntil, testi: TESTI, catalogo: CATALOGO, ...limiti },
    );
    await w.settle();
    return { stato: res.status, dati: await res.json() };
  }
  const chiamate = (parte) => calls.filter((c) => c.u.includes(parte));
  return { stato, emails: layer.emails, manda, chiamate, invia: (campi, o) => manda('richiesta', { ...CAMPI, ...campi }, o), premi: (corpo, o) => manda('account/invio', corpo, o) };
}
const linkDi = (email) => leggiLinkOfferta(email.body.text.match(/https:\S+#\S+/)[0]).token;
const PASSWORD = 'girasole-9';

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

test('one form, one email, one password: only then the request exists, and Marina is told', async () => {
  const m = mondo();
  assert.deepEqual(await m.invia(), { stato: 201, dati: { ok: true, conferma: true } });
  assert.equal(m.chiamate('invia_richiesta_dove').length + m.chiamate('/admin/users').length, 0, 'no request and no account yet');
  assert.deepEqual(m.emails.map((e) => e.body.to), [['lia@example.com']], 'nothing to Marina');
  assert.deepEqual(m.stato.riga.dati.luogo, { paese: 'FR', citta: null, indirizzo: null }, 'the country is enough (D446)');

  const token = linkDi(m.emails[0]);
  assert.deepEqual((await m.manda('account/invio/stato', { id_browser: DEL_BROWSER })).dati, { inviata: false });
  assert.deepEqual(await m.premi({ token }), { stato: 200, dati: { stato: 'password', tipo: 'acquisto', email: 'lia@example.com' } });
  assert.equal(m.chiamate('invia_richiesta_dove').length, 0, 'opening the link sends nothing: mail scanners do it too');

  const fatto = await m.premi({ token, password: PASSWORD });
  assert.deepEqual(fatto, { stato: 200, dati: { stato: 'inviata', tipo: 'acquisto', email: 'lia@example.com', richiesta: RICHIESTA, id_browser: DEL_BROWSER, numero: 'K7XQ2M', quadri: ['maiko', 'everest'] } });
  assert.deepEqual(m.chiamate('/admin/users').map((c) => c.corpo), [{ email: 'lia@example.com', password: PASSWORD, email_confirm: true, user_metadata: { nome: 'Lia Bianchi' } }]);
  const [invio] = m.chiamate('invia_richiesta_dove');
  assert.deepEqual([invio.corpo.p_utente, invio.corpo.p_email, invio.corpo.p_nome, invio.corpo.p_luogo], [USER_ID, 'lia@example.com', 'Lia Bianchi', { paese: 'FR', citta: null, indirizzo: null }]);
  assert.ok(m.emails.slice(1).some((e) => e.body.to[0] === ENV.EMAIL_ARTISTA));

  // Pressed again, from anywhere: nothing twice.
  assert.deepEqual((await m.manda('account/invio/stato', { id_browser: DEL_BROWSER })).dati, { inviata: true });
  const ancora = await m.premi({ token, password: 'un-altra-password' });
  assert.deepEqual([ancora.dati.stato, ancora.dati.gia, ancora.dati.richiesta], ['inviata', true, RICHIESTA]);
  assert.equal(m.chiamate('invia_richiesta_dove').length, 1);
  assert.equal(m.chiamate('/admin/users').length, 1);
});

test('the campaign waits with the offer and is written on the request; a code that is not one is dropped (0.9.5-T1)', async () => {
  const m = mondo();
  await m.invia({ campagna: 'volantino-natale' });
  assert.equal(m.chiamate('segna_campagna').length, 0, 'no request yet');
  await m.premi({ token: linkDi(m.emails[0]), password: PASSWORD });
  assert.deepEqual(m.chiamate('segna_campagna').map((c) => c.corpo), [{ p_tipo: 'acquisto', p_richiesta: RICHIESTA, p_campagna: 'volantino-natale' }]);

  const n = mondo();
  await n.invia({ campagna: '<b>' });
  await n.premi({ token: linkDi(n.emails[0]), password: PASSWORD });
  assert.equal(n.chiamate('segna_campagna').length, 0);
});

test('the email is short, with one link and no address of theirs', async () => {
  for (const chiave of CHIAVI_OFFERTA) assert.ok(TESTI[chiave], chiave);
  const m = mondo();
  await m.invia({ via: '1 rue de la Paix', citta: 'Lione' });
  assert.ok(m.stato.riga.dati.luogo.indirizzo);
  const { text } = m.emails[0].body;
  assert.equal(text.match(/#offerta=/g).length, 1);
  assert.doesNotMatch(text, /\{\w+\}|undefined|rue de la Paix/);
  const strano = mondo();
  await strano.invia({ name: 'Vinci su evil.example' });
  assert.doesNotMatch(strano.emails[0].body.text, /evil/);
});

test('an email whose account has a password: sign in, nothing kept and nothing sent', async () => {
  const m = mondo({ account: { id: USER_ID, password: true } });
  assert.deepEqual(await m.invia(), { stato: 409, dati: { ok: false, error: 'accesso' } });
  assert.equal(m.stato.riga, null);
  assert.equal(m.emails.length, 0);
});

test('an account with a temporary password (popup, newsletter): the same single screen gives it its own', async () => {
  const m = mondo({ account: { id: USER_ID, password: false } });
  assert.equal((await m.invia()).stato, 201);
  assert.equal((await m.premi({ token: linkDi(m.emails[0]), password: PASSWORD })).dati.stato, 'inviata');
  const [cambio] = m.chiamate('/admin/users');
  assert.deepEqual([cambio.metodo, cambio.u.endsWith(USER_ID), cambio.corpo.password, cambio.corpo.app_metadata], ['PUT', true, PASSWORD, { password_provvisoria: null, email_da_confermare: null }]);
});

test('the account got its password meanwhile: the link never changes it; signed in, the offer leaves', async () => {
  const m = mondo();
  await m.invia();
  const token = linkDi(m.emails[0]);
  m.stato.account = { id: USER_ID, password: true };
  assert.equal((await m.premi({ token, password: PASSWORD })).dati.stato, 'accesso');
  assert.equal(m.chiamate('/admin/users').length, 0);
  assert.equal((await m.premi({ token }, { token: await chiavi.token() })).dati.stato, 'accesso', "someone else's session");
  assert.equal((await m.premi({ token }, { token: await chiavi.token({ dati: { email: 'lia@example.com' } }) })).dati.stato, 'inviata');
});

test('a painting gone meanwhile stays out, and they are told; all gone, nothing is sent and no account is made', async () => {
  const m = mondo();
  await m.invia();
  const token = linkDi(m.emails[0]);
  m.stato.tenuti = [{ quadro: 'maiko', stato: 'pagata', riservata_fino: null }];
  assert.deepEqual((await m.premi({ token })).dati.andati, ['Maiko']);
  const { dati } = await m.premi({ token, password: PASSWORD });
  assert.deepEqual([dati.stato, dati.andati, dati.quadri], ['inviata', ['Maiko'], ['everest']]);
  assert.deepEqual(m.chiamate('invia_richiesta_dove')[0].corpo.p_items.map((q) => q.slug), ['everest']);

  const tutti = mondo();
  await tutti.invia({ quadri: ['maiko'] });
  tutti.stato.tenuti = m.stato.tenuti;
  assert.deepEqual((await tutti.premi({ token: linkDi(tutti.emails[0]) })).dati, { stato: 'esauriti', email: 'lia@example.com', andati: ['Maiko'] });
  assert.equal(tutti.chiamate('/admin/users').length, 0);
});

test('a link that is wrong, over, or signed for another email opens nothing', async () => {
  const m = mondo();
  await m.invia();
  for (const token of [undefined, '', OFFERTA, `${OFFERTA}.${'a'.repeat(64)}`, `${OFFERTA}.${await firmaOfferta({ id: OFFERTA, email: 'altra@example.com' }, SEGRETO)}`, `${OFFERTA}.${await firmaOfferta({ id: OFFERTA, email: 'lia@example.com' }, 'altro')}`]) {
    assert.deepEqual(await m.premi({ token, password: PASSWORD }), { stato: 410, dati: { errore: 'scaduto' } }, String(token));
  }
  const token = linkDi(m.emails[0]);
  m.stato.riga = null; // seven days later
  assert.equal((await m.premi({ token })).stato, 410);
  assert.equal(m.chiamate('/admin/users').length, 0);
});

test('a password too short, too long or refused makes no request', async () => {
  const m = mondo();
  await m.invia();
  const token = linkDi(m.emails[0]);
  for (const password of ['corta', 7, 'é'.repeat(40)]) assert.deepEqual(await m.premi({ token, password }), { stato: 400, dati: { errore: 'password' } });
  assert.equal(m.chiamate('/admin/users').length, 0);
  const debole = mondo({ auth: () => json({ error_code: 'weak_password' }, 422) });
  await debole.invia();
  assert.deepEqual(await debole.premi({ token: linkDi(debole.emails[0]), password: PASSWORD }), { stato: 400, dati: { errore: 'password' } });
  assert.equal(debole.chiamate('invia_richiesta_dove').length, 0);
});

test('the account is made and the sending fails: the page is told to sign in and try again, and it works', async () => {
  const m = mondo();
  await m.invia();
  const token = linkDi(m.emails[0]);
  m.stato.rompi = 'invia_richiesta_dove';
  const righe = await zitto(async () => assert.deepEqual(await m.premi({ token, password: PASSWORD }), { stato: 502, dati: { errore: 'servizio', account: true } }));
  assert.doesNotMatch(righe, /lia|girasole/i, 'nothing personal in the log');
  assert.equal((await m.premi({ token }, { token: await chiavi.token({ dati: { email: 'lia@example.com' } }) })).dati.stato, 'inviata');
  m.stato.rompi = 'stato_account';
  const altro = mondo({ rompi: null });
  await altro.invia();
  altro.stato.rompi = '/admin/users';
  await zitto(async () => assert.deepEqual((await altro.premi({ token: linkDi(altro.emails[0]), password: PASSWORD })).dati, { errore: 'servizio', account: false }));
});

test('the email again: the same link, with its limits', async () => {
  const m = mondo();
  await m.invia();
  assert.equal((await m.manda('account/invio/rimanda', { id_browser: DEL_BROWSER })).stato, 200);
  assert.equal(linkDi(m.emails[1]), linkDi(m.emails[0]));
  for (const parola of ['presto', 'limite']) assert.deepEqual(await mondo({ rimanda: () => rifiuto(parola) }).manda('account/invio/rimanda', { id_browser: DEL_BROWSER }), { stato: 429, dati: { errore: parola } });
  assert.equal((await mondo().manda('account/invio/rimanda', { id_browser: DEL_BROWSER })).stato, 410);
  assert.equal((await mondo().manda('account/invio/rimanda', { id_browser: 'x' })).stato, 400);
});

test('too many offers wait, or the email does not leave: the visitor is told', async () => {
  assert.equal((await mondo({ sospendi: () => rifiuto('limite') }).invia()).stato, 429);
  const m = mondo({ resendStatus: 500 });
  await zitto(async () => assert.equal((await m.invia()).stato, 502));
  assert.equal(m.chiamate('email_sospesa_persa').length, 1, 'so the next try sends it');
});

test('other sites, other methods and no key', async () => {
  const m = mondo();
  assert.equal((await m.premi({ token: 'x' }, { headers: { Origin: 'https://evil.example' } })).stato, 403);
  assert.equal((await m.premi({ token: 'x' }, { method: 'GET' })).stato, 405);
  assert.equal((await m.premi({ token: 'x' }, { headers: { 'Content-Type': 'text/plain' } })).stato, 415);
  assert.equal((await m.premi({ token: 'x'.repeat(3000) })).stato, 413);
  assert.equal((await m.premi({ token: 'x' }, { env: { ...ENV, SUPABASE_SECRET_KEY_DEV: '' } })).stato, 503);
});
