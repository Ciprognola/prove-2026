// The newsletter and the ♡ news (0.8-T6) over a fake Supabase and a fake Resend. The
// database functions are tested in supabase/tests/novita.test.mjs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { createMemoryRateLimiter } from './api-common.mjs';
import { NON_CONFERMATA, USER_ID, chiaviProva } from './account-prova.mjs';
import { CHIAVI_NOVITA, componiNovita, erroreLettera, leggiLinkNovita, linkFerma, pulisciLettera } from '../lib/novita-email.mjs';
import { gettoneEmail } from './disiscrizione.mjs';
import { LOTTI_MAX, mandaTutto } from './novita.mjs';
import { ENV_EMAIL, TESTI, makeWaitUntil } from './testi-prova.mjs';

const ORIGIN = 'https://preview.example.workers.dev';
const G = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const LOTTO = '33333333-3333-4333-8333-333333333333';
const ORA = Date.parse('2026-12-22T15:00:00Z');
const ENV = { TARGET: 'dev', IS_COMING_SOON: false, PRINCIPALE: true, BUILD_DATA: '2026-12-22T14:00:00Z', SUPABASE_SECRET_KEY_DEV: 'segreto', ...ENV_EMAIL };
const QUADRI = { maiko: { numero: 1, titolo: 'Maiko' }, parigi: { numero: 2, titolo: 'Parigi' }, nice: { numero: 3, titolo: 'Nice' } };
const CATALOGO = { maiko: { numero: 1, titolo: 'Maiko', prezzo_eur: 200 }, nice: { numero: 3, titolo: 'Nice', prezzo_eur: null } };
const riga = (n, extra = {}) => ({ lotto: LOTTO, id: `id-${n}`, tipo: 'lettera', email: `p${n}@example.com`, gettone: G, oggetto: 'Primavera', testo: 'Ciao a tutti', cambi: null, ...extra });

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

const json = (dati, status = 200, headers = {}) => new Response(dati === undefined ? null : JSON.stringify(dati), { status, headers });

/** `lotti`: what prendi_novita gives, one group a call; `resend`: its answer, or a function; `errori`: function → the word it raises. */
function mondo({ lotti = [], resend = () => json({ data: [] }), errori = {}, dati = {}, ruolo = 'utente', chiuso = null, statoAuth = 200 } = {}) {
  const account = [];
  const chiamate = [];
  const emails = [];
  const w = makeWaitUntil();
  const fetchImpl = async (url, options = {}) => {
    const u = String(url);
    const corpo = options.body ? JSON.parse(options.body) : null;
    if (u.startsWith('https://api.resend.com/')) {
      emails.push({ url: u, chiave: options.headers['Idempotency-Key'], corpo });
      return resend();
    }
    if (u.includes('/auth/v1/admin/users/') && !options.method) return json(NON_CONFERMATA);
    if (u.includes('/auth/v1/admin/users')) {
      account.push({ metodo: options.method, corpo });
      return options.method === 'DELETE' ? json({}) : json({ id: ID }, statoAuth);
    }
    if (u.includes('/rest/v1/profili_ospite?')) return options.method === 'PATCH' ? json(undefined, 204) : json([{ email: 'x' }]);
    if (u.includes('/rest/v1/profili?')) return json([{ nome: 'Marina', ruolo, chiuso_il: chiuso }]);
    const nome = u.split('/rpc/')[1];
    chiamate.push({ nome, corpo });
    if (errori[nome]) return json({ code: 'P0001', message: errori[nome] }, 400);
    if (nome === 'prendi_novita') return json(lotti.shift() ?? []);
    if (nome === 'prendi_avvisi') return json([]);
    return nome in dati ? json(dati[nome]) : json(undefined, 204);
  };
  const manda = async (percorso, corpo, { method = 'POST', headers = {}, env = ENV, accesso = false, rateLimiter = createMemoryRateLimiter({ max: 100 }), grezzo } = {}) => {
    const h = { 'Content-Type': 'application/json', ...(accesso ? { Authorization: `Bearer ${await chiavi.token()}` } : {}), ...headers };
    const res = await handleApiRequest(new Request(`${ORIGIN}${percorso}`, { method, headers: h, body: method === 'GET' ? undefined : (grezzo ?? JSON.stringify(corpo)) }), env, {
      fetchImpl, jwks: chiavi.jwks, now: () => ORA, waitUntil: w.waitUntil, testi: TESTI, quadri: QUADRI, catalogo: CATALOGO, manda: mandaTutto, rateLimiter,
    });
    await w.settle();
    return { stato: res.status, dati: await res.clone().json().catch(() => null) };
  };
  return { chiamate, emails, account, manda, nomi: () => chiamate.map((c) => c.nome) };
}
const zitto = async (fn) => {
  const errore = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = errore;
  }
};
const modulo = (extra = {}) => ({ email: ' Lia@example.com ', website: '', started_at: ORA - 10_000, ...extra });

test('a sign-up is stored, and what the database queued for it leaves at once', async () => {
  const m = mondo();
  assert.deepEqual(await m.manda('/api/novita', modulo()), { stato: 201, dati: { ok: true } });
  assert.deepEqual(m.chiamate, [{ nome: 'iscrivi', corpo: { p_email: 'Lia@example.com', p_nome: null } }, { nome: 'prendi_novita', corpo: {} }]);
  assert.equal(m.emails.length, 0);
});

const prima = (n, nome = 'Lia') => riga(n, { tipo: 'conferma', oggetto: null, testo: null, cambi: { nome } });
const conSconto = { sblocca_sconti_ospite: { sconti: ['quadri', 'newsletter', 'diario'].map((tipo) => ({ tipo, percento: 5, stato: tipo === 'newsletter' ? 'libero' : 'bloccato' })) } };

test('the first email of the newsletter: an account with the 5% in it, and the link to choose the password', async () => {
  const m = mondo({ lotti: [[prima(1), riga(2)]], dati: conSconto });
  assert.deepEqual(await m.manda('/api/novita', modulo({ nome: 'Lia' })), { stato: 201, dati: { ok: true } }, 'the same answer');
  assert.deepEqual(m.nomi(), ['iscrivi', 'prendi_novita', 'registra_ospite', 'sblocca_sconti_ospite', 'segna_novita', 'prendi_novita']);
  assert.equal(m.chiamate[0].corpo.p_nome, 'Lia');
  assert.deepEqual([m.account[0].corpo.email, m.account[0].corpo.user_metadata], ['p1@example.com', { nome: 'Lia' }]);
  const [sua, lettera] = m.emails;
  assert.match(sua.corpo.text, /^Ciao Lia,\n\nda oggi ricevi la mia newsletter: [^]*★ · · · ☆ · · · ☆[^]*#provvisoria=[^]*Disiscriviti: https/);
  assert.doesNotMatch(sua.corpo.text, /MARINA-|undefined|[{}]/);
  assert.deepEqual(lettera.corpo.map((e) => e.to), [['p2@example.com']], 'the letters of the group leave as always');
  assert.equal(m.chiamate[4].corpo.p_esito, 'inviato');
});

test('a first email that fails is tried again alone, and an email with an account gets none', async () => {
  await zitto(async () => {
    const esito = async (lotto, extra) => {
      const m = mondo({ lotti: [lotto], dati: conSconto, ...extra });
      await m.manda('/api/avvisi', {});
      return [m.chiamate.find((c) => c.nome === 'segna_novita')?.corpo.p_esito ?? null, m.emails.length, m.account.at(-1).metodo];
    };
    const guasto = { resend: () => json({}, 500) };
    // In a group: apart from the letters, which have not left. Alone: again later, with its account taken back.
    assert.deepEqual(await esito([prima(1), riga(2)], guasto), ['rifiutato', 1, 'DELETE']);
    assert.deepEqual(await esito([prima(1)], guasto), [null, 1, 'DELETE']);
    assert.deepEqual(await esito([prima(1)], { statoAuth: 422 }), ['inviato', 0, 'POST']);
  });
});

test('a robot is answered the same and stores nothing; the refusals', async () => {
  const m = mondo();
  for (const corpo of [modulo({ website: 'x' }), modulo({ started_at: ORA - 100 })]) assert.equal((await m.manda('/api/novita', corpo)).stato, 201);
  assert.deepEqual(await m.manda('/api/novita', modulo({ email: 'no' })), { stato: 400, dati: { errore: 'email' } });
  assert.equal((await m.manda('/api/novita', modulo(), { headers: { Origin: 'https://evil.example' } })).stato, 403);
  assert.equal((await m.manda('/api/novita', modulo(), { headers: { 'Content-Type': 'text/plain' } })).stato, 415);
  assert.equal((await m.manda('/api/novita', null, { method: 'GET' })).stato, 405);
  assert.equal((await m.manda('/api/novita/altro', {})).stato, 404);
  assert.equal((await m.manda('/api/novita', modulo(), { env: { ...ENV, IS_COMING_SOON: true } })).stato, 404);
  assert.deepEqual(m.chiamate, []);
  assert.deepEqual(await mondo({ errori: { iscrivi: 'limite' } }).manda('/api/novita', modulo()), { stato: 429, dati: { errore: 'oggi' } });
  const rateLimiter = createMemoryRateLimiter({ max: 1 });
  await m.manda('/api/novita', modulo(), { rateLimiter });
  assert.deepEqual(await m.manda('/api/novita', modulo(), { rateLimiter }), { stato: 429, dati: { errore: 'troppi' } });
});

test('stopping: from the page, and from the button of a mail program', async () => {
  const m = mondo();
  assert.equal((await m.manda('/api/novita/ferma', { gettone: G })).stato, 200);
  // RFC 8058: a form, from another site, with the address of the header.
  assert.equal((await m.manda(`/api/novita/ferma?g=${G}`, null, { grezzo: 'List-Unsubscribe=One-Click', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://mail.example' } })).stato, 200);
  assert.deepEqual(m.chiamate, Array(2).fill({ nome: 'ferma_iscrizione', corpo: { p_gettone: G } }));
  m.chiamate.length = 0;
  // From an email that is not news: signed by the Worker, for the address and not for one list (D381).
  assert.equal((await m.manda('/api/novita/ferma', { gettone: await gettoneEmail('p1@example.com', 'segreto') })).stato, 200);
  assert.equal((await m.manda('/api/novita/ferma', { gettone: await gettoneEmail('p1@example.com', 'altro') })).stato, 400);
  assert.deepEqual(m.chiamate, [{ nome: 'ferma_email', corpo: { p_email: 'p1@example.com' } }]);
  assert.equal((await m.manda('/api/novita/ferma?g=x', null, { grezzo: '' })).stato, 400);
  // Opening the address does nothing: programs that check links open them.
  assert.equal((await m.manda(`/api/novita/ferma?g=${G}`, null, { method: 'GET' })).stato, 405);
});

test('the timer compares the paintings, then sends the emails of the reservations, then the news', async () => {
  const lotto = [riga(2), riga(1)];
  const m = mondo({ lotti: [lotto], resend: () => json({ data: [] }, 200, { 'x-resend-daily-quota': '37', 'x-resend-monthly-quota': '420' }) });
  assert.equal((await m.manda('/api/avvisi', {})).stato, 202);
  assert.deepEqual(m.nomi(), ['confronta_quadri', 'prendi_avvisi_chat', 'prendi_avvisi', 'prendi_promemoria_account', 'prendi_novita', 'segna_novita', 'prendi_novita']);
  assert.deepEqual(m.chiamate[0].corpo, {
    p_quadri: { maiko: { titolo: 'Maiko', vendita: true, prezzo: 200 }, parigi: { titolo: 'Parigi', vendita: false, prezzo: null }, nice: { titolo: 'Nice', vendita: true, prezzo: null } },
    p_versione: '2026-12-22T14:00:00Z',
  });
  const [{ url, chiave, corpo }] = m.emails;
  assert.deepEqual([url, chiave], ['https://api.resend.com/emails/batch', `novita-${LOTTO}`]);
  assert.deepEqual(corpo.map((e) => e.to), [['p1@example.com'], ['p2@example.com']], 'one address each, always in the same order');
  assert.deepEqual(corpo[0].headers, { 'List-Unsubscribe': `<${ORIGIN}/api/novita/ferma?g=${G}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  assert.deepEqual(m.chiamate[5].corpo, { p_lotto: LOTTO, p_esito: 'inviato', p_usate_giorno: 37, p_usate_mese: 420 });
});

test('what an answer of Resend means for the group', async () => {
  const esiti = [
    [() => json({ name: 'daily_quota_exceeded' }, 429), 'rimanda'],
    [() => json({}, 401), 'rimanda'],
    [() => json({ name: 'validation_error' }, 422), 'rifiutato'],
    [() => json({ name: 'invalid_idempotent_request' }, 409), 'inviato'],
    [() => json({ name: 'concurrent_idempotent_requests' }, 409), null],
    [() => json({}, 500), null],
    [() => Promise.reject(new Error('network')), null],
  ];
  await zitto(async () => {
    for (const [resend, atteso] of esiti) {
      const m = mondo({ lotti: [[riga(1)]], resend });
      await m.manda('/api/avvisi', {});
      assert.equal(m.chiamate.find((c) => c.nome === 'segna_novita')?.corpo.p_esito ?? null, atteso);
    }
  });
  const tanti = mondo({ lotti: Array.from({ length: 9 }, (_, n) => [riga(n)]) });
  await tanti.manda('/api/avvisi', {});
  assert.equal(tanti.emails.length, LOTTI_MAX);
});

test("a branch's preview and a site without the email settings take nothing", async () => {
  for (const env of [{ ...ENV, PRINCIPALE: false }, { ...ENV, RESEND_API_KEY: undefined }]) {
    const m = mondo({ lotti: [[riga(1)]] });
    await m.manda('/api/avvisi', {}, { env });
    assert.ok(!m.nomi().includes('prendi_novita'));
    assert.equal(m.emails.length, 0);
  }
});

test('the profile: reads and changes only the own choices', async () => {
  const dati = { leggi_novita: { lettera: false, cuori: true }, scegli_novita: { lettera: true, cuori: true } };
  const m = mondo({ dati });
  assert.deepEqual(await m.manda('/api/account/novita', null, { method: 'GET', accesso: true }), { stato: 200, dati: dati.leggi_novita });
  assert.deepEqual(await m.manda('/api/account/novita', { lettera: true, utente: ID }, { method: 'PUT', accesso: true }), { stato: 200, dati: dati.scegli_novita });
  assert.deepEqual(m.chiamate.map((c) => c.corpo), [{ p_utente: USER_ID }, { p_utente: USER_ID, p_lettera: true, p_cuori: null }, {}], 'and the first email leaves at once');
  for (const corpo of [{}, { lettera: 'si' }]) assert.equal((await m.manda('/api/account/novita', corpo, { method: 'PUT', accesso: true })).stato, 400);
  assert.equal((await m.manda('/api/account/novita', { lettera: true }, { method: 'PUT' })).stato, 401);
  // 0.9.1-T11: what goes to an email nobody confirmed is not that account's to read or change.
  const nonSua = mondo();
  const conferma = { Authorization: `Bearer ${await chiavi.token({ dati: NON_CONFERMATA })}` };
  for (const method of ['GET', 'PUT']) assert.deepEqual(await nonSua.manda('/api/account/novita', { lettera: false }, { method, headers: conferma }), { stato: 409, dati: { errore: 'email' } });
  assert.deepEqual(nonSua.nomi(), []);
  assert.equal((await mondo({ chiuso: '2026-12-01T00:00:00Z' }).manda('/api/account/novita', null, { method: 'GET', accesso: true })).stato, 403);
  assert.equal((await mondo({ errori: { scegli_novita: 'email' } }).manda('/api/account/novita', { cuori: true }, { method: 'PUT', accesso: true })).stato, 409);
});

test("Marina's letter: a draft as typed, a trial only to her, then to everyone", async () => {
  const m = mondo({ ruolo: 'artista', dati: { invia_lettera: { gia: false, destinatari: 2 } }, lotti: [[riga(1), riga(2)]] });
  const area = (percorso, corpo) => m.manda(`/api/artista/novita${percorso}`, corpo, { accesso: true });
  assert.equal((await area('/salva', { id: ID, oggetto: ' Prima ', testo: 'Ciao\n' })).stato, 200);
  assert.deepEqual(m.chiamate[0].corpo, { p_id: ID, p_autore: USER_ID, p_oggetto: ' Prima ', p_testo: 'Ciao\n' });

  assert.deepEqual(await area('/prova', { id: ID, oggetto: ' Prima ', testo: 'Ciao\r\n' }), { stato: 200, dati: { email: 'maria@example.com' } });
  assert.deepEqual([m.emails[0].corpo.to, m.emails[0].corpo.subject, m.emails[0].chiave], [['maria@example.com'], '[Prova] Prima', `prova-${ID}`]);
  assert.ok(m.emails[0].corpo.text.startsWith('Ciao\n\n--\n'));

  assert.deepEqual(await area('/invia', { id: ID, oggetto: ' Prima ', testo: 'Ciao\r\n' }), { stato: 200, dati: { gia: false, destinatari: 2 } });
  assert.deepEqual(m.chiamate.find((c) => c.nome === 'invia_lettera').corpo, { p_id: ID, p_autore: USER_ID, p_oggetto: 'Prima', p_testo: 'Ciao' });
  assert.equal(m.emails[1].corpo.length, 2, 'the first ones leave at once');

  assert.deepEqual(await area('/invia', { id: ID, oggetto: '', testo: 'x' }), { stato: 400, dati: { errore: 'oggetto' } });
  assert.equal((await area('/invia', { id: 'x', oggetto: 'a', testo: 'x' })).stato, 400);
  assert.equal((await mondo().manda('/api/artista/novita/invia', { id: ID, oggetto: 'a', testo: 'b' }, { accesso: true })).stato, 403);
  for (const [nome, percorso, stato] of [['doppia', 'invia', 409], ['nessuno', 'invia', 409], ['limite', 'prova', 429]]) {
    const no = mondo({ ruolo: 'artista', errori: { invia_lettera: nome, conta_prova: nome } });
    assert.deepEqual(await no.manda(`/api/artista/novita/${percorso}`, { id: ID, oggetto: 'a', testo: 'b' }, { accesso: true }), { stato, dati: { errore: nome } });
    assert.equal(no.emails.length, 0);
  }
});

test('the words: every key exists, nothing left unfilled, a way to stop in each', () => {
  for (const chiave of CHIAVI_NOVITA) assert.ok(TESTI[chiave], chiave);
  const cambi = ['vendita', 'libero', 'prezzo'].map((cambio) => ({ quadro: 'x', cambio, titolo: 'Maiko', prezzo: 150, da: 200 }));
  for (const r of [riga(1), riga(1, { tipo: 'cuori', cambi }), riga(1, { tipo: 'cuori', cambi: [{ ...cambi[0], prezzo: null }] })]) {
    const { subject, text } = componiNovita(r, TESTI, ORIGIN);
    assert.doesNotMatch(subject + text, /\{\w+\}|undefined|null|NaN/);
    assert.ok(text.includes(linkFerma(ORIGIN, G)));
  }
  assert.match(componiNovita(riga(1, { tipo: 'cuori', cambi: [cambi[2]] }), TESTI, ORIGIN).text, /«Maiko» ora costa 150 € invece di 200 €\./);
});

test('the links of the emails, and a letter made ready', () => {
  assert.equal(leggiLinkNovita(linkFerma(ORIGIN, G)), G);
  assert.equal(leggiLinkNovita(linkFerma(ORIGIN, 'prova')), 'prova');
  for (const no of ['', '#ferma=', `#conferma=${G}`, '#altro=x', `#ferma=${G}x`]) assert.equal(leggiLinkNovita(`${ORIGIN}/newsletter/${no}`), null);
  assert.deepEqual(pulisciLettera({ oggetto: ' a\n b ', testo: ' x\r\n\r\ny ' }), { oggetto: 'a b', testo: 'x\n\ny' });
  assert.equal(erroreLettera({ oggetto: 'a'.repeat(151), testo: 'x' }), 'oggetto');
  assert.equal(erroreLettera({ oggetto: 'a', testo: '' }), 'testo');
});
