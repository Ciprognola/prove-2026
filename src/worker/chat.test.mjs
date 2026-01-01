// The chat's routes and its notices (0.9.1-T12) over a fake Supabase and a fake Resend.
// Who may read what is the database's: supabase/tests/chat.test.mjs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { CHIAVI_CHAT, componiAvvisoChat, mandaAvvisiChat, rigaPerCliente } from './chat.mjs';
import { handleApiRequest } from './contact-handler.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const RICHIESTA = '22222222-2222-4222-8222-222222222222';
const RIGA = '33333333-3333-4333-8333-333333333333';
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 's', ...ENV_EMAIL };
const avviso = { id: ID, per: 'cliente', tipo: 'acquisto', richiesta: RICHIESTA, messaggio: RIGA, nome: 'Mario', email: 'delivered@resend.dev' };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

const json = (dati, status = 200) => new Response(dati === undefined ? null : JSON.stringify(dati), { status });

/** Calls a route; `rpc`: what each database function answers, `righe` any other reading. */
async function chiama(percorso, { body, ruolo = 'utente', rpc = {}, righe = [] } = {}) {
  const chiamate = [];
  const posta = conEmail(async (url, options = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.includes('/rest/v1/profili?')) return json([{ nome: 'Marina', ruolo, chiuso_il: null }]);
    const nome = u.match(/\/rpc\/(\w+)/)?.[1];
    if (!nome) return json(righe);
    chiamate.push({ nome, corpo: JSON.parse(options.body) });
    const esito = rpc[nome];
    return esito instanceof Response ? esito : json(esito);
  });
  const attesa = makeWaitUntil();
  const req = new Request(`https://preview.example.workers.dev/api/${percorso}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${await chiavi.token()}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const res = await handleApiRequest(req, ENV, { fetchImpl: posta.fetchImpl, jwks: chiavi.jwks, testi: TESTI, waitUntil: attesa.waitUntil });
  await attesa.settle();
  return { stato: res.status, dati: await res.json(), chiamate, nomi: chiamate.map((c) => c.nome), emails: posta.emails };
}

const riga = (altro = {}) => ({ id: ID, tipo: 'acquisto', richiesta: RICHIESTA, testo: 'Ciao', ...altro });
const scritta = { gia: false, creato_il: '2026-12-23T10:00:00Z' };

test('every key of the notices is in the copy file', () => {
  assert.deepEqual(CHIAVI_CHAT.filter((k) => !TESTI[k]), []);
});

test('the customer reads as themselves, whatever the address says', async () => {
  const letta = { righe: [{ id: 'a', creato_il: 'x', chi: 'marina', tipo: 'messaggio', testo: 'Ciao', scelta: null, email_stato: 'chat', autore: 'Marina' }], chiusa: false, impronta: 'z' };
  const { stato, dati, chiamate } = await chiama(`account/chat?tipo=acquisto&id=${RICHIESTA}&p_utente=${ID}&p_chi=marina`, { rpc: { leggi_chat: letta } });
  assert.equal(stato, 200);
  assert.deepEqual(chiamate[0].corpo, { p_chi: 'cliente', p_utente: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA, p_dopo: null });
  assert.deepEqual(Object.keys(dati.righe[0]).sort(), ['chi', 'data', 'id', 'intera', 'quadri', 'scelta', 'testo'], 'nothing internal');
  const altrui = await chiama(`account/chat?tipo=acquisto&id=${RICHIESTA}`, { rpc: { leggi_chat: json({ code: 'P0001', message: 'non_trovata' }, 400) } });
  assert.deepEqual([altrui.stato, altrui.dati], [404, { errore: 'non_trovata' }]);
});

test('an address or a line that makes no sense reaches no database', async () => {
  for (const ruolo of ['utente', 'artista']) {
    const base = ruolo === 'utente' ? 'account/chat' : 'artista/posta/chat';
    for (const q of ['', `tipo=altro&id=${ID}`, 'tipo=acquisto&id=1', `tipo=acquisto&id=${ID}&dopo=ieri`]) {
      const { stato, chiamate } = await chiama(`${base}?${q}`, { ruolo });
      assert.deepEqual([stato, chiamate.length], [400, 0], `${base} ${q}`);
    }
    for (const [body, errore] of [[riga({ id: 'x' }), 'dati'], [riga({ tipo: 'altro' }), 'dati'], [riga({ testo: ' \n ' }), 'vuoto'], [riga({ testo: 5 }), 'vuoto'], [riga({ testo: 'a'.repeat(2001) }), 'lungo']]) {
      const { stato, dati, chiamate } = await chiama(base, { body, ruolo });
      assert.deepEqual([stato, dati, chiamate.length], [400, { errore }, 0]);
    }
  }
});

test("a customer's line is cleaned, stored for their account, and Marina is told without the words", async () => {
  const { stato, dati, chiamate, nomi, emails } = await chiama('account/chat', {
    body: riga({ testo: ' Pesa\u202e tanto?\u0000 ' }),
    rpc: { scrivi_chat_cliente: scritta, prendi_avvisi_chat: [{ ...avviso, per: 'marina' }] },
  });
  assert.deepEqual([stato, dati], [200, { data: scritta.creato_il }]);
  assert.deepEqual(chiamate[0].corpo, { p_utente: USER_ID, p_id: ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA, p_testo: 'Pesa tanto?' });
  assert.deepEqual(nomi, ['scrivi_chat_cliente', 'prendi_avvisi_chat', 'segna_avvisi_chat']);
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].body.to, [ENV_EMAIL.EMAIL_ARTISTA]);
  assert.doesNotMatch(JSON.stringify(emails[0].body), /Pesa tanto/);
  assert.match(emails[0].body.text, new RegExp(`/area-artista/posta/#acquisto/${RICHIESTA}/chat`));
});

test('the same line again is stored once and announces nothing; the day has a limit', async () => {
  const { stato, nomi } = await chiama('account/chat', { body: riga(), rpc: { scrivi_chat_cliente: { ...scritta, gia: true } } });
  assert.deepEqual([stato, nomi], [200, ['scrivi_chat_cliente']]);
  const troppe = await chiama('account/chat', { body: riga(), rpc: { scrivi_chat_cliente: json({ code: 'P0001', message: 'limite' }, 400) } });
  assert.deepEqual([troppe.stato, troppe.dati], [429, { errore: 'limite' }]);
});

test('Marina writes only to who can read it on the site', async () => {
  const persona = { email: 'delivered@resend.dev', utente_id: USER_ID, profili: { chiuso_il: null } };
  const si = await chiama('artista/posta/chat', { body: riga(), ruolo: 'artista', righe: [persona], rpc: { scrivi_chat_marina: scritta, prendi_avvisi_chat: [] } });
  assert.equal(si.stato, 200);
  assert.deepEqual(si.chiamate[0].corpo, { p_autore: USER_ID, p_id: ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA, p_testo: 'Ciao' });
  assert.equal(si.emails.length, 0, 'no notice is due, so no email');
  const no = await chiama('artista/posta/chat', { body: riga(), ruolo: 'artista', righe: [{ ...persona, profili: { chiuso_il: '2026-12-01T00:00:00Z' } }] });
  assert.deepEqual([no.stato, no.dati, no.chiamate.length], [409, { errore: 'senza_account' }, 0]);
  assert.equal((await chiama('artista/posta/chat', { body: riga(), ruolo: 'artista' })).stato, 404);
});

test('the notice is short, has one button, and opens the line itself', () => {
  const email = componiAvvisoChat(avviso, TESTI, ENV);
  assert.equal(email.to, avviso.email);
  assert.match(email.text, new RegExp(`/accedi/#richiesta=${RICHIESTA}&messaggio=${RIGA}`));
  assert.equal(email.text.match(/https:/g).length, 1);
  assert.ok(email.text.length < 260, `${email.text.length}`);
  assert.match(componiAvvisoChat({ ...avviso, nome: null }, TESTI, ENV).text, /^Ciao,/);
});

test('a notice that Resend refuses stays to be sent', async () => {
  const nomi = [];
  const errore = console.error;
  console.error = () => {};
  await mandaAvvisiChat(ENV, {
    testi: TESTI,
    fetchImpl: async (url) => {
      const nome = String(url).match(/\/rpc\/(\w+)/)?.[1];
      if (nome) nomi.push(nome);
      return nome ? json([avviso]) : json({}, 500);
    },
  });
  console.error = errore;
  assert.deepEqual(nomi, ['prendi_avvisi_chat']);
});

test('what the customer sees of the lines written before the chat', () => {
  const r = (altro) => rigaPerCliente({ id: 'a', creato_il: 'x', chi: 'marina', tipo: 'richiesta', testo: null, scelta: null, esiti: null, corpo: null, ...altro });
  assert.equal(r({ esiti: [{ titolo: 'A', testo: null, risposta: 'accettata' }] }), null, 'the steps say it');
  assert.equal(r({ tipo: 'superata', testo: 'x' }), null);
  assert.equal(r({ tipo: 'spedizione', corpo: 'x' }), null);
  assert.deepEqual(r({ testo: 'b', corpo: 'Tutta', esiti: [{ titolo: 'A', testo: 'c' }] }), { id: 'a', data: 'x', chi: 'marina', testo: 'Tutta', intera: true, scelta: null, quadri: [] });
  assert.deepEqual(r({ esiti: [{ titolo: 'A', testo: 'c' }] }).quadri, [{ titolo: 'A', testo: 'c' }]);
});
