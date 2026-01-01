// The inbox routes (0.7-T2) over a fake Supabase and a fake Resend. The database
// functions themselves are tested in supabase/tests/area-artista.test.mjs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from './contact-handler.mjs';
import { emailDellaRiga, rispondeDalSito } from './email-risposte.mjs';
import { USER_ID, chiaviProva } from './account-prova.mjs';
import { ENV_EMAIL, TESTI, conEmail, makeWaitUntil } from './testi-prova.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const RICHIESTA = '22222222-2222-4222-8222-222222222222';
const OFFERTA = '33333333-3333-4333-8333-333333333333';
const AVVISO = '44444444-4444-4444-8444-444444444444';
const ORA = Date.parse('2026-12-22T04:10:00Z');

const VUOTI = { p_testo: null, p_esiti: null, p_risposta: null, p_importo: null, p_consegna: null };
const CONSEGNA = { modo: 'spedizione', spedizione_eur: 18.5 };

let chiavi;
before(async () => {
  chiavi = await chiaviProva();
});

const json = (dati, status = 200) => new Response(dati === undefined ? null : JSON.stringify(dati), { status });
const rigaRisposta = (id, extra = {}) => ({
  id,
  creato_il: '2026-12-22T04:10:00Z',
  tipo: 'richiesta',
  testo: null,
  importo_eur: null,
  consegna: CONSEGNA,
  email_stato: 'da-inviare',
  esiti: [{ offerta: OFFERTA, quadro: 'everest', titolo: 'Everest', risposta: 'accettata', importo_eur: 250, testo: null }],
  contact_messages: null,
  purchase_requests: { id: RICHIESTA, numero: 'K7XQ2M', name: 'Mario', email: 'delivered@resend.dev', utente_id: null, offerte: [{ id: OFFERTA, domanda: null }] },
  commission_requests: null,
  ...extra,
});

/** Calls a route; `db(url, options)` answers everything but the profile. */
async function chiama(percorso, { body, method = body ? 'POST' : 'GET', db = () => json([]), ruolo = 'artista', email = {}, env = ENV_EMAIL, deps = {} } = {}) {
  const chiamate = [];
  const base = async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/rest/v1/profili?')) return json([{ nome: 'Marina', ruolo, chiuso_il: null }]);
    chiamate.push({ url: decodeURIComponent(u), method: options.method ?? 'GET', body: options.body ? JSON.parse(options.body) : null });
    return db(decodeURIComponent(u), options);
  };
  const posta = conEmail(base, email);
  const attesa = makeWaitUntil();
  const req = new Request(`https://preview.example.workers.dev/api/artista/${percorso}`, {
    method,
    headers: { Authorization: `Bearer ${await chiavi.token()}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const res = await handleApiRequest(req, { TARGET: 'dev', IS_COMING_SOON: false, SUPABASE_SECRET_KEY_DEV: 's', ...env }, { fetchImpl: posta.fetchImpl, jwks: chiavi.jwks, testi: TESTI, now: () => ORA, waitUntil: attesa.waitUntil, ...deps });
  await attesa.settle();
  return { stato: res.status, dati: await res.json(), chiamate, emails: posta.emails, signs: posta.signs };
}

const risposta = (extra = {}) => ({ id: ID, tipo: 'acquisto', richiesta: RICHIESTA, testo: null, esiti: [{ offerta: OFFERTA, risposta: 'accettata' }], consegna: CONSEGNA, ...extra });
/** A database that stores the answer and gives back `righe` when the emails are read. */
const conRisposta = (rpc, righe = [rigaRisposta(ID)], altro = () => json([])) => (url, options) => {
  if (url.includes('/rpc/')) return json(rpc);
  if (url.includes('/risposte?') && options.method !== 'PATCH') return json(righe);
  if (options.method === 'PATCH') return json(undefined, 204);
  return altro(url, options);
};

test('a visitor reaches none of the inbox routes; the gestore reaches them (D253)', async () => {
  for (const [percorso, body] of [['posta'], ['posta/apri', { tipo: 'acquisto', id: ID }], ['posta/rispondi', risposta()], ['posta/email', { risposta: ID }], ['posta/archivia', { tipo: 'acquisto', id: ID, archivia: true }], ['posta/spedizione', { id: ID }], ['posta/annulla', { id: ID }], ['posta/chat', { id: ID }], [`posta/chat?tipo=acquisto&id=${ID}`], ['posta/gestita', { tipo: 'acquisto', id: ID }]]) {
    const { stato, chiamate, emails } = await chiama(percorso, { body, ruolo: 'utente' });
    assert.deepEqual([stato, chiamate.length, emails.length], [403, 0, 0], percorso);
  }
  assert.equal((await chiama('posta', { ruolo: 'gestore' })).stato, 200);
});

test('the list: one entry per request, last updated first, with open questions and stuck emails', async () => {
  const db = (url) => {
    if (url.includes('/contact_messages?')) return json([{ id: ID, created_at: '2026-12-21T10:00:00Z', name: 'Anna', status: 'answered', message: 'Ciao', inviate: [{ email_stato: 'errore', creato_il: '2026-12-21T11:00:00Z' }] }]);
    if (url.includes('/purchase_requests?')) {
      const offerta = { stato: 'inviata', domanda_chiusa_il: null };
      return json([{ id: RICHIESTA, created_at: '2026-12-20T10:00:00Z', aggiornata_il: '2026-12-22T01:00:00Z', name: 'Mario', status: 'new', items: [{ titolo: 'Everest' }, { titolo: 'Barca' }], offerte: [{ ...offerta, titolo: 'Everest', domanda: 'Pesa?' }, { ...offerta, titolo: 'Barca', domanda: null }], inviate: [{ email_stato: 'da-inviare', creato_il: '2026-12-22T04:09:30Z' }] }]);
    }
    return json([]);
  };
  const { dati, chiamate } = await chiama('posta', { db });
  assert.deepEqual(dati.voci.map((v) => [v.nome, v.posta, v.domande, v.emailFerma, v.sintesi]), [
    ['Mario', 'aggiornata', 1, false, 'Everest, Barca'],
    ['Anna', 'risposta', 0, true, 'Ciao'],
  ]);
  assert.equal(chiamate.filter((c) => c.url.includes('status=neq.archived')).length, 3);
  assert.ok((await chiama('posta?archivio=1')).chiamate.every((c) => c.url.includes('status=eq.archived')));
});

test('opening marks it read before loading it, and says who else holds a painting', async () => {
  const offerta = { id: OFFERTA, quadro: 'everest', titolo: 'Everest', stato: 'inviata' };
  const db = (url, options) => {
    if (options.method === 'PATCH') return json([{ id: RICHIESTA }]);
    if (url.includes('/offerte?')) return json([{ quadro: 'everest', stato: 'accettata', riservata_fino: '2026-12-23T00:00:00Z', pagabile_fino: '2027-01-03T00:00:00Z', richiesta_id: AVVISO }]);
    return json([{ id: RICHIESTA, created_at: '2026-12-22T00:00:00Z', name: 'Mario', email: 'm@example.com', status: 'read', items: [{ slug: 'everest', numero: 1 }], offerte: [offerta], inviate: [] }]);
  };
  const { dati, chiamate } = await chiama('posta/apri', { body: { tipo: 'acquisto', id: RICHIESTA }, db });
  assert.equal(chiamate[0].method, 'PATCH');
  assert.deepEqual(chiamate[0].body, { status: 'read' });
  assert.match(chiamate[0].url, /status=eq\.new/);
  assert.deepEqual([dati.nuova, dati.posta, dati.offerte[0].altre.vincolo], [true, 'da-rispondere', 'riservato']);
  assert.equal((await chiama('posta/apri', { body: { tipo: 'acquisto', id: RICHIESTA } })).stato, 404);
  for (const body of [{ tipo: 'altro', id: ID }, { tipo: 'acquisto', id: 'eq.1&x=1' }]) {
    const no = await chiama('posta/apri', { body });
    assert.deepEqual([no.stato, no.chiamate.length], [400, 0]);
  }
});

test('a closed account: the inbox says so, and the emails do not send its owner to the profile (0.9-T8)', async () => {
  const conProfilo = (chiuso_il) => ({ id: RICHIESTA, created_at: '2026-12-22T00:00:00Z', name: 'Mario', email: 'm@example.com', status: 'read', message: 'Ciao', utente_id: USER_ID, profili: { chiuso_il }, inviate: [] });
  for (const [chiuso, atteso] of [[null, [true, false]], ['2026-12-22T01:00:00Z', [false, true]]]) {
    const { dati, chiamate } = await chiama('posta/apri', { body: { tipo: 'messaggio', id: RICHIESTA }, db: (url, options) => json(options.method === 'PATCH' ? [] : [conProfilo(chiuso)]) });
    assert.deepEqual([dati.conAccount, dati.accountChiuso], atteso);
    assert.ok(chiamate.some((c) => c.url.includes('profili!utente_id(chiuso_il)')));
    const riga = rigaRisposta(ID);
    Object.assign(riga.purchase_requests, { utente_id: USER_ID, profili: { chiuso_il: chiuso } });
    const testo = emailDellaRiga(riga, TESTI, await rispondeDalSito(riga.purchase_requests, {}), { TARGET: 'prod' }).text;
    assert.equal(testo.includes(`https://marinaesempio.com/accedi/#richiesta=${RICHIESTA}`), !chiuso);
  }
});

test('a request not linked yet: a guest who has not opened the account answers from the site too (0.9-T11)', async () => {
  const riga = { id: RICHIESTA, created_at: '2026-12-22T00:00:00Z', name: 'Mario', email: 'm@example.com', status: 'read', message: 'Ciao', utente_id: null, inviate: [] };
  for (const [esito, atteso] of [[json(true), true], [json(false), false], [json(null, 500), false]]) {
    const { stato, dati, chiamate } = await chiama('posta/apri', {
      body: { tipo: 'messaggio', id: RICHIESTA },
      db: (url, options) => (url.endsWith('/rpc/email_con_account') ? esito : json(options.method === 'PATCH' ? [] : [riga])),
    });
    assert.deepEqual([stato, dati.conAccount], [200, atteso]);
    assert.deepEqual(chiamate.at(-1).body, { p_email: 'm@example.com' });
  }
});

test('a commission opens with its answers, the estimate and links that last an hour', async () => {
  const riga = {
    id: ID, created_at: '2026-12-22T00:00:00Z', name: 'Lia', email: 'l@example.com', status: 'read', stato: 'inviata', importo_eur: null, stima_eur: 150, inviate: [],
    risposte: { forma: 'tondo', misura: 'media', tecnica: 'olio', soggetto: 'animale', perChi: 'regalo', messaggio: 'Auguri' },
    stima: { tela: { forma: 'tondo', larghezzaCm: 40, altezzaCm: 40, base: 100 }, tecnica: { id: 'olio', supplemento: 50 }, totale: 150, da: false, provvisorio: true },
    consegna: 'mano', cap: '00100', comune: 'Roma', entro: true, foto_path: '2026-12/a.jpg', anteprima_path: null,
  };
  const { dati, signs } = await chiama('posta/apri', { body: { tipo: 'commissione', id: ID }, db: (_url, o) => json(o.method === 'PATCH' ? [] : [riga]) });
  assert.equal(signs.length, 1);
  assert.deepEqual(JSON.parse(signs[0].options.body), { expiresIn: 3600 });
  assert.match(dati.commissione.foto, /token=T/);
  assert.equal(dati.commissione.anteprima, null);
  assert.equal(dati.commissione.biglietto, 'Auguri');
  assert.match(dati.commissione.stima, /150 €/);
  assert.ok(dati.commissione.risposte.some(([, valore]) => valore === TESTI['dimmi.q3.animale']));
});

test('an answer is stored with its author, then one email leaves and is marked', async () => {
  const { stato, dati, chiamate, emails } = await chiama('posta/rispondi', { body: risposta({ testo: '  Grazie  ' }), db: conRisposta({ offerte: [{ id: OFFERTA, quadro: 'everest', stato: 'accettata' }], risposte: [ID], gia: false }) });
  assert.deepEqual([stato, dati], [200, { gia: false, email: true, avvisi: 0, avvisiFermi: 0, vetrina: true }]);
  assert.match(chiamate[0].url, /rpc\/rispondi_con_consegna$/);
  assert.deepEqual(chiamate[0].body, { ...VUOTI, p_id: ID, p_tipo: 'acquisto', p_autore: USER_ID, p_testo: 'Grazie', p_richiesta: RICHIESTA, p_esiti: [{ offerta: OFFERTA, risposta: 'accettata', testo: null }], p_consegna: CONSEGNA });
  assert.equal(emails.length, 1);
  assert.deepEqual([emails[0].body.to, emails[0].body.reply_to, emails[0].options.headers['Idempotency-Key']], [['delivered@resend.dev'], ENV_EMAIL.EMAIL_ARTISTA, `risposta-${ID}`]);
  assert.equal(chiamate.at(-1).body.email_stato, 'inviata');
  assert.ok(!chiamate.some((c) => c.url.includes('modifiche_contenuti')));
});

test('more discount than they had goes with the answer, and is refused when it cannot be given (D402)', async () => {
  const body = risposta({ esiti: [{ offerta: OFFERTA, risposta: 'accettata', sconto: 15 }] });
  const { chiamate } = await chiama('posta/rispondi', { body, db: conRisposta({ offerte: [], risposte: [ID], gia: false }) });
  assert.deepEqual(chiamate[0].body.p_esiti, [{ offerta: OFFERTA, risposta: 'accettata', testo: null, sconto: 15 }]);
  const no = await chiama('posta/rispondi', { body, db: () => json({ code: 'P0001', message: 'sconto' }, 400) });
  assert.deepEqual([no.stato, no.dati.errore, no.emails.length], [409, 'sconto', 0]);
});

test('a paid painting is queued as sold once, and those who missed it are told', async () => {
  const pagata = risposta({ consegna: null, esiti: [{ offerta: OFFERTA, risposta: 'pagata' }] });
  const rpc = { offerte: [{ id: OFFERTA, quadro: 'everest', stato: 'pagata' }, { id: AVVISO, quadro: 'barca', stato: 'pagata' }], risposte: [ID, AVVISO], gia: false };
  const righe = [rigaRisposta(ID), rigaRisposta(AVVISO, { tipo: 'superata', purchase_requests: { name: 'Lia', email: 'bounced@resend.dev', utente_id: null, offerte: [] } })];
  const { dati, chiamate, emails } = await chiama('posta/rispondi', { body: pagata, db: conRisposta(rpc, righe) });
  assert.deepEqual([dati.avvisi, dati.avvisiFermi, dati.vetrina, emails.length], [1, 0, true, 2]);
  const messe = chiamate.filter((c) => c.method === 'POST' && c.url.includes('/modifiche_contenuti'));
  assert.deepEqual(messe.map((c) => c.body), [[{ autore_id: USER_ID, tipo: 'quadro', chiave: 'everest', dati: { stato: 'venduto', venduto_il: '2026-12-22' } }]]);

  const ancora = await chiama('posta/rispondi', { body: pagata, db: conRisposta({ ...rpc, gia: true, risposte: [ID] }, righe.slice(0, 1), () => json([{ messo: 'venduto' }])) });
  assert.ok(!ancora.chiamate.some((c) => c.method === 'POST' && c.url.includes('/modifiche_contenuti')));

  // Sold once, put back on sale in the editor, sold again: published again.
  const rivenduto = await chiama('posta/rispondi', { body: pagata, db: conRisposta({ ...rpc, risposte: [ID] }, righe.slice(0, 1), () => json([{ messo: 'disponibile' }])) });
  assert.equal(rivenduto.chiamate.filter((c) => c.method === 'POST' && c.url.includes('/modifiche_contenuti')).length, 1);

  const guasto = await chiama('posta/rispondi', { body: pagata, db: conRisposta(rpc, righe, () => json({}, 500)) });
  assert.deepEqual([guasto.stato, guasto.dati.vetrina, guasto.dati.email], [200, false, true]);
});

test('an email that does not leave is marked, and never fails the answer', async () => {
  const db = conRisposta({ offerte: [], risposte: [ID], gia: false });
  for (const opzioni of [{ email: { resendStatus: 500 } }, { email: { resendThrows: true } }, { env: {} }]) {
    const { stato, dati, chiamate } = await chiama('posta/rispondi', { body: risposta(), db, ...opzioni });
    assert.deepEqual([stato, dati.email], [200, false]);
    assert.deepEqual(chiamate.at(-1).body, { email_stato: 'errore' });
    assert.match(chiamate.at(-1).url, /email_stato=neq\.inviata/);
  }
});

test('sending again: only what has not left', async () => {
  const una = await chiama('posta/email', { body: { risposta: ID }, db: conRisposta(null, [rigaRisposta(ID, { email_stato: 'errore' })]) });
  assert.deepEqual([una.dati, una.emails.length], [{ email: true }, 1]);
  const gia = await chiama('posta/email', { body: { risposta: ID }, db: conRisposta(null, [rigaRisposta(ID, { email_stato: 'inviata' })]) });
  assert.deepEqual([gia.dati, gia.emails.length], [{ email: true }, 0]);
  assert.deepEqual((await chiama('posta/email', { body: { risposta: ID } })).dati, { email: false });
  assert.equal((await chiama('posta/email', { body: { risposta: 'x' } })).stato, 400);
});

test('a refused or wrong answer stores and sends nothing', async () => {
  const no = await chiama('posta/rispondi', { body: risposta(), db: () => json({ code: 'P0001', message: 'riservato', details: 'everest' }, 400) });
  assert.deepEqual([no.stato, no.dati, no.emails.length], [409, { errore: 'riservato', quadro: 'everest' }, 0]);
  const storto = await chiama('posta/rispondi', { body: risposta({ consegna: null, esiti: [{ offerta: OFFERTA, risposta: 'rifiutata' }] }) });
  assert.deepEqual([storto.stato, storto.dati, storto.chiamate.length], [400, { errore: 'testo', offerta: OFFERTA }, 0]);
});

test('commissions and plain replies use their own functions', async () => {
  const db = conRisposta({ risposte: [ID], gia: false }, []);
  const comm = await chiama('posta/rispondi', { body: { id: ID, tipo: 'commissione', richiesta: RICHIESTA, risposta: 'controproposta', importo_eur: 300.5, testo: null, consegna: { modo: 'mano', spedizione_eur: 0, altro: 'x' } }, db });
  assert.match(comm.chiamate[0].url, /rispondi_con_consegna$/);
  assert.deepEqual(comm.chiamate[0].body, { ...VUOTI, p_id: ID, p_tipo: 'commissione', p_autore: USER_ID, p_richiesta: RICHIESTA, p_risposta: 'controproposta', p_importo: 300.5, p_consegna: { modo: 'mano', spedizione_eur: 0 } });
  const testo = await chiama('posta/rispondi', { body: { id: ID, tipo: 'messaggio', richiesta: RICHIESTA, testo: 'Ciao' }, db });
  assert.match(testo.chiamate[0].url, /rispondi_con_consegna$/);
  assert.deepEqual(testo.chiamate[0].body, { ...VUOTI, p_id: ID, p_autore: USER_ID, p_testo: 'Ciao', p_tipo: 'messaggio', p_richiesta: RICHIESTA });
});

test('archive and back: answered when there is an answer, a "you missed it" notice is not one', async () => {
  const prova = (inviate, archivia) => chiama('posta/archivia', { body: { tipo: 'acquisto', id: ID, archivia }, db: (_url, o) => json(o.method === 'PATCH' ? [{ id: ID }] : [{ id: ID, inviate }]) });
  assert.equal((await prova([], true)).chiamate.at(-1).body.status, 'archived');
  assert.equal((await prova([{ tipo: 'richiesta' }], false)).chiamate.at(-1).body.status, 'answered');
  assert.equal((await prova([{ tipo: 'superata' }], false)).chiamate.at(-1).body.status, 'read');
  assert.equal((await chiama('posta/archivia', { body: { tipo: 'acquisto', id: ID, archivia: false } })).stato, 404);
  assert.equal((await chiama('posta/archivia', { body: { tipo: 'acquisto', id: ID } })).stato, 400);
});

test('nobody edits the email: it is written when it leaves, short, with the button; one stored with its text leaves as it is (D396)', async () => {
  const corta = await chiama('posta/rispondi', { body: risposta({ email: { oggetto: 'x', corpo: 'y' } }), db: (url, o) => (url.endsWith('/rpc/email_con_account') ? json(true) : conRisposta({ offerte: [], risposte: [ID], gia: false })(url, o)) });
  assert.ok(!('p_corpo' in corta.chiamate[0].body));
  const [testo] = corta.emails[0].body.text.split('\n\n--\n');
  assert.equal(testo, `Ciao Mario,\n\n«Everest» è per te, a 250 €.\nCon la spedizione (18,50 €) in tutto sono 268,50 €.\n\nCome pagare, ed entro quando, lo trovi sul sito: https://dev-sito-prova.esempio.workers.dev/accedi/#richiesta=${RICHIESTA}\n\nNumero d'ordine: K7XQ2M\n\nA presto, Marina`);
  assert.match(corta.emails[0].body.html, new RegExp(TESTI['email.veste.bottone.richiesta']));
  const vecchia = await chiama('posta/email', { body: { risposta: ID }, db: conRisposta(null, [rigaRisposta(ID, { email_stato: 'errore', oggetto: 'Il tuo Everest', corpo: 'Caro Mario. {nome}' })]) });
  assert.deepEqual([vecchia.emails[0].body.subject, vecchia.emails[0].body.text.split('\n\n--\n')[0]], ['Il tuo Everest', 'Caro Mario. {nome}']);
});

test('a commission closed because the buyer gave up says so; what they wrote later changes nothing (D396)', () => {
  const riga = (scritti) => {
    const r = rigaRisposta(ID, { tipo: 'rifiutata', testo: 'Va bene', esiti: null, consegna: null, purchase_requests: null, commission_requests: { id: RICHIESTA, numero: 'K7XQ2M', name: 'Mario', email: 'delivered@resend.dev', utente_id: null, scritti } });
    return emailDellaRiga(r, TESTI, true, {}).text;
  };
  assert.match(riga([{ creato_il: '2026-12-22T03:00:00Z', scelta: 'rinuncia' }]), /Come mi hai chiesto, ho chiuso la tua richiesta\./);
  for (const altri of [[], [{ creato_il: '2026-12-22T03:00:00Z', scelta: 'rinuncia' }, { creato_il: '2026-12-22T03:30:00Z', scelta: null }], [{ creato_il: '2026-12-22T05:00:00Z', scelta: 'rinuncia' }]]) assert.match(riga(altri), /questa volta non posso/);
});

test('a purchase given up is not brought back from the archive as something to answer (D486)', async () => {
  const riga = { id: RICHIESTA, offerte: [{ stato: 'rinunciata' }], inviate: [{ tipo: 'richiesta', creato_il: '2026-12-21T10:00:00Z' }], scritti: [{ creato_il: '2026-12-22T10:00:00Z', scelta: 'rinuncia', testo: null }], conversazioni: null };
  const { chiamate } = await chiama('posta/archivia', { body: { tipo: 'acquisto', id: RICHIESTA, archivia: false }, db: () => json([riga]) });
  assert.match(chiamate[0].url, /offerte\(stato\)/);
  assert.equal(chiamate.at(-1).body.status, 'answered');
});

test('a payment taken back: the buyer is told, and the painting is no longer published as sold (D398)', async () => {
  const riga = rigaRisposta(ID, { tipo: 'messaggio', esiti: null, testo: TESTI['email.risposta.annullato'] });
  const body = { id: ID, tipo: 'acquisto', richiesta: RICHIESTA, offerte: [OFFERTA] };
  const rpc = { gia: false, risposte: [ID], quadri: ['everest'] };
  const { stato, dati, chiamate, emails } = await chiama('posta/annulla', { body, db: conRisposta(rpc, [riga], () => json([{ messo: 'venduto' }])) });
  assert.deepEqual([stato, dati, emails.length], [200, { gia: false, email: true, vetrina: true }, 1]);
  assert.match(chiamate[0].url, /rpc\/annulla_pagamento$/);
  assert.deepEqual(chiamate[0].body, { p_id: ID, p_autore: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA, p_offerte: [OFFERTA], p_testo: TESTI['email.risposta.annullato'] });
  const messe = (c) => c.filter((x) => x.method === 'POST' && x.url.includes('/modifiche_contenuti')).map((x) => x.body[0].dati);
  assert.deepEqual(messe(chiamate), [{ stato: 'disponibile', venduto_il: null }]);
  // Never published as sold: nothing to publish.
  assert.deepEqual(messe((await chiama('posta/annulla', { body, db: conRisposta(rpc, [riga]) })).chiamate), []);
  for (const storto of [{ offerte: null }, { offerte: [] }, { tipo: 'messaggio' }, { id: 'x' }]) assert.equal((await chiama('posta/annulla', { body: { ...body, ...storto } })).stato, 400);
  const tardi = await chiama('posta/annulla', { body, db: () => json({ code: 'P0001', message: 'stato', details: 'everest' }, 400) });
  assert.deepEqual([tardi.stato, tardi.dati, tardi.emails.length], [409, { errore: 'stato', quadro: 'everest' }, 0]);
});

test('a payment to check is marked and brings the request back up (D292)', async () => {
  const riga = (id, created_at, offerta) => ({ id, created_at, name: 'Mario', status: 'answered', items: [], offerte: [{ titolo: 'Everest', stato: 'accettata', ...offerta }], inviate: [] });
  const db = (url) => json(url.includes('/purchase_requests?') ? [riga(ID, '2026-12-21T10:00:00Z', {}), riga(RICHIESTA, '2026-12-01T10:00:00Z', { pagamento_il: '2026-12-22T01:00:00Z' })] : []);
  const { dati } = await chiama('posta', { db });
  assert.deepEqual(dati.voci.map((v) => [v.id, v.pagamento, v.posta]), [[RICHIESTA, true, 'da-completare'], [ID, false, 'risposta']]);
});

// ---- Shipments and the address (0.8-T2, D307, D343) ----

const passo = (extra = {}) => ({ id: ID, tipo: 'acquisto', richiesta: RICHIESTA, offerte: [OFFERTA], modo: 'spedizione', stato: 'spedita', corriere: 'brt', codice: 'X1', ...extra });

test('a step is stored with its author; the short email is written here, and none leaves when she asks for none (D397)', async () => {
  const chi = { name: 'Mario', email: 'delivered@resend.dev', utente_id: USER_ID, profili: { chiuso_il: null }, offerte: [{ id: OFFERTA, titolo: 'Everest' }, { id: AVVISO, titolo: 'Barca' }] };
  const riga = rigaRisposta(ID, { tipo: 'spedizione', oggetto: 'Partito', corpo: 'Ciao Mario' });
  const db = conRisposta({ gia: false, risposta: ID }, [riga], () => json([chi]));
  const con = await chiama('posta/spedizione', { body: passo({ avvisa: true }), db });
  assert.deepEqual([con.stato, con.dati, con.emails.length], [200, { gia: false, email: true }, 1]);
  const rpc = con.chiamate.find((c) => c.url.endsWith('/rpc/aggiorna_spedizione')).body;
  const { p_corpo, ...resto } = rpc;
  assert.deepEqual(resto, { p_id: ID, p_autore: USER_ID, p_tipo: 'acquisto', p_richiesta: RICHIESTA, p_offerte: [OFFERTA], p_modo: 'spedizione', p_stato: 'spedita', p_corriere: 'brt', p_codice: 'X1', p_link: null, p_oggetto: 'Ho spedito il tuo quadro' });
  assert.match(p_corpo, /«Everest»/);
  assert.match(p_corpo, new RegExp(`/accedi/#richiesta=${RICHIESTA}`));
  assert.doesNotMatch(p_corpo, /Barca|X1|BRT/);
  // Without an account the parcel's code is only in the email.
  const senzaAccount = await chiama('posta/spedizione', { body: passo({ avvisa: true }), db: conRisposta({ gia: false, risposta: ID }, [riga], () => json([{ ...chi, profili: { chiuso_il: '2026-12-22T00:00:00Z' } }])) });
  assert.match(senzaAccount.chiamate.find((c) => c.url.endsWith('/rpc/aggiorna_spedizione')).body.p_corpo, /BRT\n.*X1/);
  const senza = await chiama('posta/spedizione', { body: passo(), db: conRisposta({ gia: false, risposta: null }) });
  assert.deepEqual([senza.dati, senza.emails.length, senza.chiamate[0].body.p_corpo], [{ gia: false, email: null }, 0, null]);
  const ferma = await chiama('posta/spedizione', { body: passo({ avvisa: true }), db, email: { resendStatus: 500 } });
  assert.deepEqual([ferma.stato, ferma.dati.email], [200, false]);
});

test('a wrong step never reaches the database; what is not paid is refused', async () => {
  for (const storto of [{ id: 'x' }, { offerte: [] }, { offerte: null }, { offerte: [OFFERTA, OFFERTA] }, { tipo: 'messaggio' }, { tipo: 'commissione' }, { stato: 'pronta' }, { link: 'http://a.it' }, { avvisa: 'si' }, { stato: 'pittura', corriere: null, codice: null }, { tipo: 'commissione', offerte: null, stato: 'pittura', corriere: null, codice: null, avvisa: true }]) {
    const no = await chiama('posta/spedizione', { body: passo(storto) });
    assert.deepEqual([no.stato, no.chiamate.length], [400, 0], JSON.stringify(storto));
  }
  const no = await chiama('posta/spedizione', { body: passo(), db: () => json({ code: 'P0001', message: 'stato', details: 'everest' }, 400) });
  assert.deepEqual([no.stato, no.dati], [409, { errore: 'stato', quadro: 'everest' }]);
});

test('the list says what is paid and not delivered, the oldest payment first, and whether the address is there', async () => {
  const offerta = (id, name, titolo, pagata_il, extra = {}) => ({ titolo, pagata_il, spedizioni: null, purchase_requests: { id, name, indirizzi: null }, ...extra });
  const db = (url) => {
    if (url.includes('/offerte?')) return json([offerta('r1', 'Anna', 'Barca', '2026-12-20T10:00:00Z', { spedizioni: { modo: 'spedizione', stato: 'spedita' } }), offerta('r1', 'Anna', 'Lago', '2026-12-20T10:00:00Z'), offerta('r2', 'Ugo', 'Everest', '2026-12-01T10:00:00Z', { spedizioni: { modo: 'mano', stato: 'consegnata' } })]);
    if (url.includes('commission_requests?stato=')) return json([{ id: 'k1', name: 'Lia', tecnica: 'olio', stima: {}, consegna: 'ritiro', indirizzi: null, pagata_il: '2026-12-10T10:00:00Z', spedizioni: null }]);
    return json([]);
  };
  const { dati } = await chiama('posta', { db });
  assert.deepEqual(dati.consegne.map((c) => [c.id, c.nome, c.indirizzo, c.cose.map((o) => [o.modo, o.stato])]), [['k1', 'Lia', null, [['ritiro', null]]], ['r1', 'Anna', false, [['spedizione', 'spedita'], ['spedizione', null]]]]);
  assert.deepEqual((await chiama('posta?archivio=1', { db })).dati.consegne, []);
});

test('opening a request brings its address, read apart from everything else', async () => {
  const riga = { id: RICHIESTA, created_at: '2026-12-22T00:00:00Z', name: 'Mario', email: 'm@example.com', status: 'answered', items: [], offerte: [], inviate: [] };
  const db = (url, o) => json(o.method === 'PATCH' ? [] : url.includes('/indirizzi?') ? [{ via: 'Via Roma 1' }] : [riga]);
  const { dati, chiamate } = await chiama('posta/apri', { body: { tipo: 'acquisto', id: RICHIESTA }, db });
  assert.deepEqual(dati.indirizzo, { via: 'Via Roma 1' });
  assert.ok(chiamate.find((c) => c.url.includes('/indirizzi?')).url.includes(`richiesta_id=eq.${RICHIESTA}`));
  assert.equal('indirizzo' in (await chiama('posta/apri', { body: { tipo: 'messaggio', id: RICHIESTA }, db })).dati, false);
});

test('opening a request says what the shipping may cost, who is near, and what she can still take off (D401, D402, D404)', async () => {
  const offerta = (id, quadro, prezzo) => ({ id, quadro, titolo: quadro, stato: 'inviata', prezzo_eur: prezzo, offerta_eur: prezzo, sconti_offerta: null });
  const righe = { acquisto: { id: RICHIESTA, numero: 'K7XQ2M', name: 'Mario', email: 'm@example.com', status: 'read', paese: 'FR', citta: 'Lione', items: [], offerte: [offerta(OFFERTA, 'everest', 100), offerta(AVVISO, 'senza-misure', 90)], inviate: [] } };
  const apri = (indirizzo) => chiama('posta/apri', {
    body: { tipo: 'acquisto', id: RICHIESTA },
    db: (url, o) => json(o.method === 'PATCH' ? [] : url.includes('/indirizzi?') ? (indirizzo ? [indirizzo] : []) : url.includes('/purchase_requests?') ? [righe.acquisto] : []),
    deps: { editor: [{ slug: 'everest', dimensioni_cm: { larghezza: 70, altezza: 50 } }], capData: { '00100': ['Roma', 41.9, 12.5] }, confine: [[[12.4, 41.8], [12.6, 41.8], [12.6, 42], [12.4, 42], [12.4, 41.8]]] },
  });
  const stime = (dati) => dati.offerte.map((o) => o.stimaSpedizione?.costo_eur ?? null);
  const italia = (await apri({ paese: 'IT', cap: '00100' })).dati;
  assert.deepEqual([italia.numero, italia.costiProvvisori, stime(italia)], ['K7XQ2M', true, [19, null]]);
  assert.deepEqual(italia.regalo, { offerta: OFFERTA, percenti: [5, 10, 15] });
  assert.equal(italia.vicino, true);
  assert.equal((await apri({ paese: 'IT', cap: '99999' })).dati.vicino, false);
  // A request from before D400 has the country only.
  const senza = (await apri(null)).dati;
  assert.deepEqual([senza.vicino, stime(senza)], [false, [36, null]]);
});

test('a discounted offer: the stored amounts, and a warning when the connection repeats (0.9-T3, D244)', async () => {
  const offerta = { id: OFFERTA, quadro: 'everest', titolo: 'Everest', stato: 'inviata', prezzo_eur: 150, offerta_eur: 127.5, sconti_offerta: { tipi: ['quadri', 'newsletter', 'diario'], percento: 15, prezzo_eur: 150, sconto_eur: 22.5 } };
  const altra = { id: AVVISO, quadro: 'barca', titolo: 'Barca', stato: 'inviata', prezzo_eur: 100, offerta_eur: 100, sconti_offerta: null };
  const db = (guarda, offerte = [offerta, altra]) => (url) => {
    if (url.includes('/rpc/sconti_da_guardare')) return guarda();
    if (url.includes('/purchase_requests?')) return json([{ id: RICHIESTA, created_at: '2026-12-22T00:00:00Z', name: 'Mario', email: 'm@example.com', status: 'read', items: [], offerte, inviate: [] }]);
    return json([]);
  };
  const apri = (...a) => chiama('posta/apri', { body: { tipo: 'acquisto', id: RICHIESTA }, db: db(...a) });
  const { dati, chiamate } = await apri(() => json([OFFERTA]));
  assert.deepEqual(dati.offerte[0].sconto, { tipi: ['quadri', 'newsletter', 'diario'], percento: 15, regalo: 0, prezzo_eur: 150, sconto_eur: 22.5, totale_eur: 127.5, guarda: true });
  assert.equal(dati.offerte[1].sconto, null);
  assert.ok(!('sconti_offerta' in dati.offerte[0]));
  assert.deepEqual(chiamate.find((c) => c.url.includes('/rpc/sconti_da_guardare')).body, { p_offerte: [OFFERTA] });
  // The warning that cannot be read does not keep the request closed.
  const rotta = await apri(() => json({}, 500));
  assert.deepEqual([rotta.stato, rotta.dati.offerte[0].sconto.guarda], [200, false]);
  // Without a discount nothing is asked.
  assert.ok((await apri(() => json([]), [altra])).chiamate.every((c) => !c.url.includes('/rpc/sconti_da_guardare')));
});

test('the list describes what is bought for its journey: amount, payment, shipment and address (0.9.1-T5)', async () => {
  const db = (url) => {
    if (url.includes('/purchase_requests?')) return json([{ id: RICHIESTA, created_at: '2026-12-21T10:00:00Z', name: 'Mario', status: 'answered', items: [], indirizzi: { id: 'i' }, offerte: [{ titolo: 'Everest', stato: 'pagata', offerta_eur: 100, importo_eur: 90, pagabile_fino: '2027-01-03T00:00:00Z', spedizioni: { modo: 'ritiro', stato: 'pronta' } }, { titolo: 'Barca', stato: 'inviata', offerta_eur: 50, importo_eur: null, spedizioni: null }], inviate: [] }]);
    if (url.includes('/commission_requests?select')) return json([{ id: ID, created_at: '2026-12-20T10:00:00Z', name: 'Lia', status: 'new', stato: 'inviata', tecnica: 'olio', stima: {}, stima_eur: 150, importo_eur: null, consegna: 'mano', indirizzi: null, spedizioni: null, inviate: [] }]);
    return json([]);
  };
  const { dati } = await chiama('posta', { db });
  const cose = (v) => v.cose.map((c) => [c.titolo, c.stato, c.importo_eur, c.modo, c.passo]);
  assert.deepEqual(dati.voci.map((v) => [v.indirizzo, cose(v)]), [
    [true, [['Everest', 'pagata', 90, 'ritiro', 'pronta'], ['Barca', 'inviata', 50, 'spedizione', null]]],
    [false, [[null, 'inviata', 150, 'mano', null]]],
  ]);
});
