// 0.7-T1: offers, reservations, answers, guest profiles and the publishing queue
// against a real Postgres. Same throwaway database as the other files: never
// point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');
const MIGRAZIONE = '20261222030000_area_artista.sql';
const TABELLE = ['profili_ospite', 'offerte', 'risposte', 'modifiche_contenuti'];

let admin;
let vecchia; // a request stored before the migration

const nuovoClient = async () => {
  const client = new pg.Client();
  await client.connect();
  return client;
};

const quadro = (slug, prezzo = 100, extra = {}) => ({ slug, numero: 1, titolo: `Titolo ${slug}`, prezzo_eur: prezzo, ...extra });

/** Another buyer each time, unless the test names one: who misses a painting matters (0.7-T13). */
let compratori = 0;
async function richiesta(items, { email = `Mario${(compratori += 1)}@Example.com`, nome = 'Mario', utente = null } = {}, client = admin) {
  const { rows } = await client.query(
    'insert into public.purchase_requests (name, email, items, utente_id) values ($1, $2, $3::jsonb, $4) returning id',
    [nome, email, JSON.stringify(items), utente],
  );
  return rows[0].id;
}
const offerteDi = async (id, client = admin) => (await client.query('select * from public.offerte where richiesta_id = $1 order by quadro', [id])).rows;
const offerta = async (id) => (await admin.query('select * from public.offerte where id = $1', [id])).rows[0];
/** One offer on a painting, as a visitor sends it. */
const unaOfferta = async (slug, prezzo = 100, extra = {}) => (await offerteDi(await richiesta([quadro(slug, prezzo, extra)])))[0];
/** One answer with one outcome, on the offer's own request. */
const rispondi = async (id, risposta, { importo = null, testo = null, pid = randomUUID(), client = admin } = {}) => {
  const { richiesta_id } = (await client.query('select richiesta_id from public.offerte where id = $1', [id])).rows[0];
  return rispondiTutto(richiesta_id, [{ offerta: id, risposta, importo_eur: importo, testo }], { pid, client });
};
const rispondiTutto = async (id, esiti, { testo = null, pid = randomUUID(), client = admin } = {}) =>
  (await client.query('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4) as r', [pid, id, JSON.stringify(esiti), testo])).rows[0].r;
const invia = async (items, { nome = 'Mario', email = 'mario@example.com', messaggio = null, utente = null, precedente = null, id = randomUUID(), client = admin } = {}) =>
  (await client.query('select public.invia_richiesta($1, $2, $3, $4::jsonb, $5, $6, $7, $8) as r', [id, nome, email, JSON.stringify(items), messaggio, '/in-vendita', utente, precedente])).rows[0].r;
const leggi = async (id) => (await admin.query('select * from public.purchase_requests where id = $1', [id])).rows[0];
const risposta = async (id) => (await admin.query('select * from public.risposte where id = $1', [id])).rows[0];
const rifiuta = (promessa, parola) => assert.rejects(promessa, (err) => err.code === 'P0001' && err.message === parola);

before(async () => {
  admin = await nuovoClient();
  await svuota(admin);
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  // Supabase's defaults: everything on new tables and functions to all three.
  await admin.query('alter default privileges in schema public grant all on tables to anon, authenticated, service_role');
  await admin.query('alter default privileges in schema public grant execute on functions to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    if (file === MIGRAZIONE) vecchia = await richiesta([quadro('vecchio', 250), quadro('vecchio-senza-prezzo', null)]);
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
});

after(async () => {
  await admin.query('alter default privileges in schema public revoke all on tables from anon, authenticated, service_role');
  await admin.query('alter default privileges in schema public revoke execute on functions from anon, authenticated, service_role');
  await admin.end();
});

async function asRole(role, fn) {
  await admin.query('begin');
  try {
    await admin.query(`set local role ${role}`);
    return await fn();
  } finally {
    await admin.query('rollback');
  }
}
const negato = (err) => err.code === '42501';

// ---- Access ----

for (const role of ['anon', 'authenticated']) {
  test(`${role} reads none of the new tables and runs none of the functions`, async () => {
    for (const tabella of TABELLE) await assert.rejects(asRole(role, () => admin.query(`select * from public.${tabella}`)), negato, tabella);
    const id = randomUUID();
    await assert.rejects(asRole(role, () => admin.query("select public.rispondi_richiesta($1, $1, null, '[]')", [id])), negato);
    await assert.rejects(asRole(role, () => admin.query("select public.invia_richiesta($1, 'A', 'a@b.it', '[]')", [id])), negato);
    await assert.rejects(asRole(role, () => admin.query("select public.scrivi_offerte($1, '[]')", [id])), negato);
    await assert.rejects(asRole(role, () => admin.query("select public.rispondi_commissione($1, $1, null, 'accettata')", [id])), negato);
    await assert.rejects(asRole(role, () => admin.query("select public.rispondi_testo($1, 'messaggio', $1, null, 'x')", [id])), negato);
  });
}

test('service_role reads the tables, but writes offers, answers and guests only through the functions', async () => {
  for (const sql of [
    "update public.offerte set stato = 'accettata'",
    "insert into public.risposte (tipo, testo) values ('messaggio', 'x')",
    "update public.risposte set testo = 'x'",
    "insert into public.profili_ospite (email, nome) values ('a@b.it', 'A')",
    "update public.commission_requests set stato = 'pagata'",
    "update public.modifiche_contenuti set stato = 'pubblicata'",
    'delete from public.offerte',
  ]) {
    await assert.rejects(asRole('service_role', () => admin.query(sql)), negato, sql);
  }
  await asRole('service_role', async () => {
    for (const tabella of TABELLE) await admin.query(`select * from public.${tabella}`);
    await admin.query("update public.risposte set email_stato = 'inviata', email_inviata_il = now()");
    await admin.query("update public.contact_messages set status = 'answered'");
    await admin.query("insert into public.modifiche_contenuti (tipo, chiave, dati) values ('quadro', 'everest', '{\"prezzo_eur\": 10}')");
  });
});

test('service_role stores a request and answers it, as the Worker does', async () => {
  await asRole('service_role', async () => {
    const [o] = await offerteDi(await richiesta([quadro('worker')]));
    const r = await rispondi(o.id, 'accettata');
    assert.equal(r.offerte[0].stato, 'accettata');
    assert.equal((await invia([quadro('worker-2')])).gia, false);
  });
});

// ---- Offers and guest profiles ----

test('a request stored before the migration has its offers and no guest profile', async () => {
  const righe = await offerteDi(vecchia);
  assert.deepEqual(righe.map((r) => [r.quadro, r.offerta_eur, r.stato]), [['vecchio', '250.00', 'inviata'], ['vecchio-senza-prezzo', null, 'inviata']]);
  const { rows } = await admin.query('select ospite_id from public.purchase_requests where id = $1', [vecchia]);
  assert.equal(rows[0].ospite_id, null);
});

test('a request makes one offer per painting: the visitor\'s amount, else the price', async () => {
  const righe = await offerteDi(await richiesta([quadro('a', 100), quadro('b', 200, { offerta_eur: 150 }), quadro('c', null)]));
  assert.deepEqual(righe.map((r) => [r.quadro, r.prezzo_eur, r.offerta_eur]), [['a', '100.00', '100.00'], ['b', '200.00', '150.00'], ['c', null, null]]);
});

test('signed out: one guest profile per email, whatever its case; signed in: none', async () => {
  const uno = await richiesta([quadro('ospite-1')], { email: 'Anna@Example.com', nome: 'Anna' });
  const due = await richiesta([quadro('ospite-2')], { email: 'anna@example.com', nome: 'Anna R.' });
  const { rows } = await admin.query('select r.ospite_id, o.email, o.nome from public.purchase_requests r join public.profili_ospite o on o.id = r.ospite_id where r.id in ($1, $2)', [uno, due]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].ospite_id, rows[1].ospite_id);
  assert.deepEqual([rows[0].email, rows[0].nome], ['anna@example.com', 'Anna']);

  const utente = randomUUID();
  await admin.query('insert into public.profili (id, nome) values ($1, $2)', [utente, 'Bea']);
  await richiesta([quadro('ospite-3')], { email: 'bea@example.com', utente });
  assert.equal((await admin.query("select 1 from public.profili_ospite where email = 'bea@example.com'")).rowCount, 0);
});

// ---- Answers and reservations (D216) ----

test('accepting takes the offered amount, reserves for 72 hours and leaves 14 days to pay', async () => {
  const o = await unaOfferta('accetta', 200, { offerta_eur: 180 });
  const r = await rispondi(o.id, 'accettata', { testo: ' Volentieri! ' });
  assert.equal(r.gia, false);
  assert.equal(r.risposte.length, 1);
  const dopo = await offerta(o.id);
  assert.equal(dopo.stato, 'accettata');
  assert.equal(dopo.importo_eur, '180.00');
  assert.equal(dopo.riservata_fino - dopo.risposta_il, 72 * 3600_000);
  assert.equal(dopo.pagabile_fino - dopo.risposta_il, 14 * 24 * 3600_000);
  const scritta = await risposta(r.risposte[0]);
  assert.deepEqual([scritta.tipo, scritta.email_stato], ['richiesta', 'da-inviare']);
  assert.deepEqual(scritta.esiti, [{ offerta: o.id, quadro: 'accetta', titolo: 'Titolo accetta', risposta: 'accettata', importo_eur: 180, testo: 'Volentieri!' }]);
  assert.equal((await admin.query('select status from public.purchase_requests where id = $1', [o.richiesta_id])).rows[0].status, 'answered');
});

test('the same answer sent twice is stored once', async () => {
  const o = await unaOfferta('doppia');
  const pid = randomUUID();
  await rispondi(o.id, 'accettata', { pid });
  const r = await rispondi(o.id, 'accettata', { pid });
  assert.equal(r.gia, true);
  assert.equal((await admin.query('select 1 from public.risposte where richiesta_id = $1', [o.richiesta_id])).rowCount, 1);
  const altra = await unaOfferta('doppia-altra');
  await rifiuta(rispondi(altra.id, 'accettata', { pid }), 'risposta');
});

test('a counteroffer needs an amount and can be made again; a decline needs a reason', async () => {
  const o = await unaOfferta('contro');
  await rifiuta(rispondi(o.id, 'controproposta'), 'importo');
  await rifiuta(rispondi(o.id, 'controproposta', { importo: 0 }), 'importo');
  await rispondi(o.id, 'controproposta', { importo: 130 });
  await rispondi(o.id, 'controproposta', { importo: 120 });
  assert.equal((await offerta(o.id)).importo_eur, '120.00');
  await rifiuta(rispondi(o.id, 'rifiutata', { testo: '  ' }), 'testo');
  await rispondi(o.id, 'rifiutata', { testo: 'Mi dispiace.' });
  const dopo = await offerta(o.id);
  assert.deepEqual([dopo.stato, dopo.riservata_fino, dopo.pagabile_fino], ['rifiutata', null, null]);
  await rifiuta(rispondi(o.id, 'accettata'), 'stato');
});

test('an offer without an amount can only be countered or declined', async () => {
  const o = await unaOfferta('senza-prezzo', null);
  await rifiuta(rispondi(o.id, 'accettata'), 'importo');
  await rispondi(o.id, 'controproposta', { importo: 90 });
});

test('while a painting is reserved nobody else gets it; after a decline they can', async () => {
  const prima = await unaOfferta('conteso');
  const seconda = await unaOfferta('conteso');
  await rispondi(prima.id, 'accettata');
  await rifiuta(rispondi(seconda.id, 'accettata'), 'riservato');
  await rispondi(prima.id, 'rifiutata', { testo: 'No.' });
  const r = await rispondi(seconda.id, 'accettata');
  assert.equal(r.risposte.length, 1, 'the declined buyer gets no second email');
  assert.equal((await offerta(prima.id)).stato, 'rifiutata');
});

test('after 72 hours another answer takes the painting and the first buyer is told', async () => {
  const prima = await unaOfferta('passata');
  const seconda = await unaOfferta('passata');
  await rispondi(prima.id, 'accettata');
  await admin.query("update public.offerte set riservata_fino = now() - interval '1 minute' where id = $1", [prima.id]);
  const r = await rispondi(seconda.id, 'controproposta', { importo: 150 });
  assert.equal(r.risposte.length, 2);
  assert.equal((await offerta(prima.id)).stato, 'superata');
  const avviso = await risposta(r.risposte[1]);
  assert.deepEqual([avviso.tipo, avviso.richiesta_id, avviso.esiti[0].offerta], ['superata', prima.richiesta_id, prima.id]);
  await rifiuta(rispondi(prima.id, 'pagata'), 'stato');
});

test('after 14 days the first offer just expires, with no email', async () => {
  const prima = await unaOfferta('scaduta');
  const seconda = await unaOfferta('scaduta');
  await rispondi(prima.id, 'accettata');
  await admin.query("update public.offerte set riservata_fino = now() - interval '11 days', pagabile_fino = now() - interval '1 minute' where id = $1", [prima.id]);
  assert.equal((await rispondi(seconda.id, 'accettata')).risposte.length, 1);
  assert.equal((await offerta(prima.id)).stato, 'scaduta');
});

test('paid: the painting is sold, the waiting offers are closed and told', async () => {
  const vince = await unaOfferta('venduto');
  const perde = await unaOfferta('venduto');
  await rifiuta(rispondi(vince.id, 'pagata'), 'stato');
  await rispondi(vince.id, 'accettata');
  const r = await rispondi(vince.id, 'pagata');
  assert.equal(r.risposte.length, 2);
  assert.ok((await offerta(vince.id)).pagata_il instanceof Date);
  assert.equal((await offerta(perde.id)).stato, 'superata');
  const tardi = await unaOfferta('venduto');
  await rifiuta(rispondi(tardi.id, 'accettata'), 'venduto');
});

test('two answers at the same moment for one painting: one wins', async () => {
  const [a, b] = [await unaOfferta('gara'), await unaOfferta('gara')];
  const [c1, c2] = [await nuovoClient(), await nuovoClient()];
  try {
    const esiti = await Promise.allSettled([rispondi(a.id, 'accettata', { client: c1 }), rispondi(b.id, 'accettata', { client: c2 })]);
    assert.equal(esiti.filter((e) => e.status === 'fulfilled').length, 1);
    assert.equal(esiti.find((e) => e.status === 'rejected').reason.message, 'riservato');
  } finally {
    await Promise.all([c1.end(), c2.end()]);
  }
});

test('an unknown offer or answer is refused', async () => {
  await rifiuta(rispondiTutto(randomUUID(), [{ offerta: randomUUID(), risposta: 'accettata' }]), 'non_trovata');
  const o = await unaOfferta('ignota');
  await rifiuta(rispondi(o.id, 'superata'), 'risposta');
  await rifiuta(rispondi(o.id, null), 'risposta');
  const altrui = await unaOfferta('ignota-altrui');
  await rifiuta(rispondiTutto(o.richiesta_id, [{ offerta: altrui.id, risposta: 'accettata' }]), 'non_trovata');
  await rifiuta(rispondiTutto(o.richiesta_id, []), 'risposta');
  await rifiuta(rispondiTutto(o.richiesta_id, [{ offerta: o.id, risposta: 'accettata' }, { offerta: o.id, risposta: 'rifiutata', testo: 'No' }]), 'risposta');
});

// ---- One request with several paintings (D247, D251, D252) ----

test('one answer decides each painting of a request and makes one email', async () => {
  const id = await richiesta([quadro('tris-a', 100), quadro('tris-b', 200), quadro('tris-c', 300)]);
  const [a, b, c] = await offerteDi(id);
  const r = await rispondiTutto(id, [
    { offerta: a.id, risposta: 'accettata' },
    { offerta: b.id, risposta: 'controproposta', importo_eur: 190 },
    { offerta: c.id, risposta: 'rifiutata', testo: 'Lo tengo per me.' },
  ], { testo: 'Grazie!' });
  assert.equal(r.risposte.length, 1);
  assert.deepEqual(r.offerte.map((o) => [o.stato, o.importo_eur]), [['accettata', 100], ['controproposta', 190], ['rifiutata', null]]);
  const scritta = await risposta(r.risposte[0]);
  assert.deepEqual([scritta.testo, scritta.esiti.length], ['Grazie!', 3]);
});

test('if one painting cannot be accepted nothing is stored, and the error names it', async () => {
  const altra = await unaOfferta('blocca-b');
  await rispondi(altra.id, 'accettata');
  const id = await richiesta([quadro('blocca-a'), quadro('blocca-b')]);
  const [a, b] = await offerteDi(id);
  await assert.rejects(
    rispondiTutto(id, [{ offerta: a.id, risposta: 'accettata' }, { offerta: b.id, risposta: 'accettata' }]),
    (err) => err.message === 'riservato' && err.detail === 'blocca-b',
  );
  assert.equal((await offerta(a.id)).stato, 'inviata');
  assert.equal((await leggi(id)).status, 'new');
});

test('someone who misses two paintings at once gets one notice', async () => {
  const perde = await richiesta([quadro('due-a'), quadro('due-b')]);
  const vince = await richiesta([quadro('due-a'), quadro('due-b')]);
  const esiti = (risposta, righe) => righe.map((o) => ({ offerta: o.id, risposta }));
  const righe = await offerteDi(vince);
  await rispondiTutto(vince, esiti('accettata', righe));
  const r = await rispondiTutto(vince, esiti('pagata', righe));
  assert.equal(r.risposte.length, 2);
  const avviso = await risposta(r.risposte[1]);
  assert.deepEqual([avviso.richiesta_id, avviso.esiti.length], [perde, 2]);
});

test('a question stays open on its painting until that painting is answered', async () => {
  const { richiesta: id } = await invia([quadro('chiede-a'), quadro('chiede-b', 100, { domanda: ' Ha la cornice? ' })]);
  const aperta = async () => (await offerteDi(id)).filter((o) => o.domanda && !o.domanda_chiusa_il).map((o) => [o.quadro, o.domanda]);
  assert.deepEqual(await aperta(), [['chiede-b', 'Ha la cornice?']]);
  const [a, b] = await offerteDi(id);
  await rispondiTutto(id, [{ offerta: a.id, risposta: 'accettata' }]);
  assert.equal((await aperta()).length, 1);
  await rifiuta(rispondiTutto(id, [{ offerta: b.id, risposta: 'chiarimento' }]), 'testo');
  await rispondiTutto(id, [{ offerta: b.id, risposta: 'chiarimento', testo: 'Sì, in legno.' }]);
  assert.equal((await aperta()).length, 0);
  assert.equal((await offerta(b.id)).stato, 'inviata');
});

test('signed out: until it is opened, a second send from the same browser updates the request', async () => {
  const email = 'carla@example.com';
  const primo = randomUUID();
  const { richiesta: id } = await invia([quadro('agg-a', 100), quadro('agg-b', 200)], { email, id: primo, messaggio: 'Ciao' });
  const secondo = randomUUID();
  const r = await invia([quadro('agg-b', 200, { offerta_eur: 150 }), quadro('agg-c', 50)], { email: 'Carla@example.com', id: secondo, precedente: primo, messaggio: 'E anche questo' });
  assert.deepEqual(r, { richiesta: id, aggiornata: true, gia: false });
  const riga = await leggi(id);
  assert.deepEqual(riga.items.map((i) => i.slug), ['agg-a', 'agg-b', 'agg-c']);
  assert.deepEqual([riga.total_eur, riga.message], ['350.00', 'Ciao\n\nE anche questo']);
  assert.ok(riga.aggiornata_il instanceof Date);
  assert.deepEqual((await offerteDi(id)).map((o) => o.offerta_eur), ['100.00', '150.00', '50.00']);
  // A retry of either send, and a third one that names the second.
  assert.equal((await invia([quadro('agg-c')], { email, id: secondo, precedente: primo })).gia, true);
  assert.equal((await invia([quadro('agg-d')], { email, precedente: secondo })).richiesta, id);
});

test('signed out: the same email without the browser id, or with another email, is a new request', async () => {
  const email = 'dora@example.com';
  const primo = randomUUID();
  const { richiesta: id } = await invia([quadro('sep-a')], { email, id: primo });
  assert.notEqual((await invia([quadro('sep-b')], { email })).richiesta, id);
  assert.notEqual((await invia([quadro('sep-b')], { email: 'altra@example.com', precedente: primo })).richiesta, id);
  assert.equal((await leggi(id)).items.length, 1);
});

test('once opened or answered, the next send is a new request', async () => {
  const email = 'elsa@example.com';
  const primo = randomUUID();
  const { richiesta: id } = await invia([quadro('letta-a')], { email, id: primo });
  await admin.query("update public.purchase_requests set status = 'read' where id = $1", [id]);
  const r = await invia([quadro('letta-b')], { email, precedente: primo });
  assert.equal(r.aggiornata, false);
  assert.notEqual(r.richiesta, id);
});

test('signed in: the account is enough, and nobody else\'s request is touched', async () => {
  const [uno, due] = [randomUUID(), randomUUID()];
  for (const id of [uno, due]) await admin.query('insert into public.profili (id, nome) values ($1, $2)', [id, 'Utente']);
  const email = 'fabio@example.com';
  const { richiesta: id } = await invia([quadro('conto-a')], { email, utente: uno });
  assert.equal((await invia([quadro('conto-b')], { email, utente: uno })).richiesta, id);
  assert.notEqual((await invia([quadro('conto-c')], { email, utente: due })).richiesta, id);
});

test('two sends at the same moment end in one request', async () => {
  const utente = randomUUID();
  await admin.query('insert into public.profili (id, nome) values ($1, $2)', [utente, 'Gina']);
  const [c1, c2] = [await nuovoClient(), await nuovoClient()];
  try {
    const [a, b] = await Promise.all([
      invia([quadro('insieme-a')], { utente, client: c1 }),
      invia([quadro('insieme-b')], { utente, client: c2 }),
    ]);
    assert.equal(a.richiesta, b.richiesta);
    assert.equal((await offerteDi(a.richiesta)).length, 2);
  } finally {
    await Promise.all([c1.end(), c2.end()]);
  }
});

test('past 20 paintings the rest goes in a new request', async () => {
  const utente = randomUUID();
  await admin.query('insert into public.profili (id, nome) values ($1, $2)', [utente, 'Ivo']);
  const tanti = Array.from({ length: 19 }, (_, i) => quadro(`tanti-${i}`));
  const { richiesta: id } = await invia(tanti, { utente });
  assert.notEqual((await invia([quadro('tanti-x'), quadro('tanti-y')], { utente })).richiesta, id);
});

// ---- Commissions and plain replies ----

async function commissione() {
  const { rows } = await admin.query(
    `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path)
     values ('Mario', 'mario@example.com', '{}', 'olio', 300, '{}', 'ritiro', $1) returning id`,
    [`2026-12/${randomUUID()}.jpg`],
  );
  return rows[0].id;
}
const rispondiCommissione = async (id, risposta, { importo = null, testo = null, pid = randomUUID() } = {}) =>
  (await admin.query('select public.rispondi_commissione($1, $2, null, $3, $4, $5) as r', [pid, id, risposta, importo, testo])).rows[0].r;

test('a commission: accepted at the estimate, then paid', async () => {
  const id = await commissione();
  await rifiuta(rispondiCommissione(id, 'pagata'), 'stato');
  const pid = randomUUID();
  assert.deepEqual((await rispondiCommissione(id, 'accettata', { pid })).commissione, { id, stato: 'accettata', importo_eur: 300 });
  assert.equal((await rispondiCommissione(id, 'accettata', { pid })).gia, true);
  await rispondiCommissione(id, 'pagata');
  const { rows } = await admin.query('select stato, status, pagata_il, importo_eur from public.commission_requests where id = $1', [id]);
  assert.deepEqual([rows[0].stato, rows[0].status, rows[0].importo_eur], ['pagata', 'answered', '300.00']);
  assert.ok(rows[0].pagata_il instanceof Date);
  await rifiuta(rispondiCommissione(id, 'rifiutata', { testo: 'No' }), 'stato');
});

test('a commission: counteroffer and decline follow the same rules', async () => {
  const id = await commissione();
  await rifiuta(rispondiCommissione(id, 'controproposta'), 'importo');
  await rispondiCommissione(id, 'controproposta', { importo: 350 });
  await rifiuta(rispondiCommissione(id, 'rifiutata'), 'testo');
  await rispondiCommissione(id, 'rifiutata', { testo: 'Non riesco entro la data.' });
  await rifiuta(rispondiCommissione(randomUUID(), 'accettata'), 'non_trovata');
});

test('a plain reply marks the request answered and decides nothing', async () => {
  const { rows } = await admin.query("insert into public.contact_messages (name, email, message) values ('A', 'a@example.com', 'Ciao') returning id");
  const o = await unaOfferta('testo');
  const c = await commissione();
  const testo = (pid, tipo, id, parole = 'Grazie!') => admin.query('select public.rispondi_testo($1, $2, $3, null, $4) as r', [pid, tipo, id, parole]);
  const pid = randomUUID();
  assert.equal((await testo(pid, 'messaggio', rows[0].id)).rows[0].r.gia, false);
  assert.equal((await testo(pid, 'messaggio', rows[0].id)).rows[0].r.gia, true);
  await testo(randomUUID(), 'acquisto', o.richiesta_id);
  await testo(randomUUID(), 'commissione', c);
  assert.equal((await offerta(o.id)).stato, 'inviata');
  assert.equal((await admin.query('select status from public.contact_messages where id = $1', [rows[0].id])).rows[0].status, 'answered');
  await rifiuta(testo(randomUUID(), 'messaggio', rows[0].id, ' '), 'testo');
  await rifiuta(testo(randomUUID(), 'messaggio', randomUUID()), 'non_trovata');
});

test('the publishing queue refuses unknown kinds, odd keys and non-objects', async () => {
  const aggiungi = (tipo, chiave, dati) => admin.query('insert into public.modifiche_contenuti (tipo, chiave, dati) values ($1, $2, $3::jsonb)', [tipo, chiave, dati]);
  await aggiungi('impostazioni-dimmi', 'configuratore', '{}');
  for (const caso of [['codice', 'x', '{}'], ['quadro', '../src', '{}'], ['quadro', 'x', '[]']]) {
    await assert.rejects(aggiungi(...caso), (err) => err.code === '23514', caso.join(' '));
  }
});

// ---- 0.7-T12: the edited email, and "I have paid" (D290, D292) ----

const utente = async () => {
  const id = randomUUID();
  await admin.query("insert into public.profili (id, nome) values ($1, 'Vera')", [id]);
  return id;
};
const conEmail = async (tipo, richiesta, { esiti = null, scelta = null, importo = null, testo = null, oggetto = 'Oggetto', corpo = 'Corpo', pid = randomUUID() } = {}) =>
  (await admin.query('select public.rispondi_con_email($1, $2, $3, null, $4, $5::jsonb, $6, $7, $8, $9) as r', [pid, tipo, richiesta, testo, esiti && JSON.stringify(esiti), scelta, importo, oggetto, corpo])).rows[0].r;
const paga = async (chi, tipo, id, offerte = null, metodo = 'iban') =>
  (await admin.query('select public.dichiara_pagamento($1, $2, $3, $4, $5) as r', [chi, tipo, id, metodo, offerte])).rows[0].r;
const giorniDa = (data) => (data.getTime() - Date.now()) / 86_400_000;

test('an answer and its email are stored together, once; a refused one stores nothing', async () => {
  const o = await unaOfferta('email-1');
  const pid = randomUUID();
  const esiti = [{ offerta: o.id, risposta: 'accettata' }];
  assert.equal((await conEmail('acquisto', o.richiesta_id, { esiti, pid })).gia, false);
  assert.equal((await conEmail('acquisto', o.richiesta_id, { esiti, pid, corpo: 'Altro' })).gia, true);
  assert.deepEqual([(await risposta(pid)).oggetto, (await risposta(pid)).corpo], ['Oggetto', 'Corpo']);
  await rifiuta(conEmail('acquisto', o.richiesta_id, { esiti }), 'stato');
  const c = await commissione();
  const pc = randomUUID();
  await conEmail('commissione', c, { scelta: 'controproposta', importo: 320, pid: pc });
  assert.equal((await risposta(pc)).corpo, 'Corpo');
  const pt = randomUUID();
  await conEmail('acquisto', o.richiesta_id, { testo: 'Ciao', pid: pt, oggetto: null, corpo: null });
  assert.equal((await risposta(pt)).corpo, null);
  await rifiuta(conEmail('messaggio', o.richiesta_id, { esiti }), 'risposta');
  await rifiuta(conEmail('acquisto', o.richiesta_id, { scelta: 'accettata' }), 'risposta');
  await assert.rejects(conEmail('acquisto', o.richiesta_id, { testo: 'x', oggetto: 'a\nBcc: b' }), (err) => err.code === '23514');
});

test('"I have paid": only the buyer, only what was accepted, and it holds the painting', async () => {
  const vera = await utente();
  const id = await richiesta([quadro('paga-a', 100), quadro('paga-b', 50.5), quadro('paga-c')], { utente: vera });
  const [a, b, c] = await offerteDi(id);
  await rifiuta(paga(vera, 'acquisto', id, [a.id]), 'stato');
  await rispondiTutto(id, [{ offerta: a.id, risposta: 'accettata' }, { offerta: b.id, risposta: 'accettata' }]);
  await rifiuta(paga(await utente(), 'acquisto', id, [a.id]), 'non_trovata');
  await rifiuta(paga(null, 'acquisto', id, [a.id]), 'risposta');
  await rifiuta(paga(vera, 'acquisto', id, [a.id], 'carta'), 'risposta');
  await rifiuta(paga(vera, 'acquisto', id), 'risposta');
  await rifiuta(paga(vera, 'acquisto', id, [a.id, randomUUID()]), 'non_trovata');
  await rifiuta(paga(vera, 'acquisto', id, [a.id, c.id]), 'stato');
  assert.equal((await offerta(a.id)).pagamento_il, null, 'all or nothing');

  // Past the 72 hours it still counts, and takes the painting off sale again.
  await admin.query("update public.offerte set riservata_fino = now() - interval '1 hour' where id = $1", [a.id]);
  await admin.query("update public.purchase_requests set status = 'archived' where id = $1", [id]);
  const fatto = await paga(vera, 'acquisto', id, [a.id, b.id]);
  assert.deepEqual([fatto.gia, fatto.importo_eur, fatto.quadri, fatto.nome], [false, 150.5, ['Titolo paga-a', 'Titolo paga-b'], 'Mario']);
  const detta = await offerta(a.id);
  assert.equal(detta.pagamento_metodo, 'iban');
  assert.ok(giorniDa(detta.riservata_fino) > 13.9 && giorniDa(detta.pagabile_fino) > 13.9);
  assert.equal((await leggi(id)).status, 'answered');
  assert.equal((await paga(vera, 'acquisto', id, [a.id], 'paypal')).gia, true);
  assert.equal((await offerta(a.id)).pagamento_metodo, 'iban');
  await rifiuta(rispondi((await unaOfferta('paga-a')).id, 'accettata'), 'riservato');

  // Confirmed: the word stays. Declined: it is cleared, and the painting is free.
  await rispondi(a.id, 'pagata');
  assert.ok((await offerta(a.id)).pagamento_il);
  await rispondi(b.id, 'rifiutata', { testo: 'Non è arrivato.' });
  assert.deepEqual([(await offerta(b.id)).pagamento_il, (await offerta(b.id)).pagamento_metodo], [null, null]);
  await rispondi((await unaOfferta('paga-b')).id, 'accettata');
});

test('"I have paid" is refused after 14 days, and a new counteroffer asks again', async () => {
  const vera = await utente();
  const id = await richiesta([quadro('paga-d')], { utente: vera });
  const [d] = await offerteDi(id);
  await rispondi(d.id, 'controproposta', { importo: 80 });
  await admin.query("update public.offerte set riservata_fino = now() - interval '12 days', pagabile_fino = now() - interval '1 minute' where id = $1", [d.id]);
  await rifiuta(paga(vera, 'acquisto', id, [d.id]), 'stato');
  await rispondi(d.id, 'controproposta', { importo: 90 });
  await paga(vera, 'acquisto', id, [d.id]);
  await rispondi(d.id, 'controproposta', { importo: 95 });
  const nuova = await offerta(d.id);
  assert.equal(nuova.pagamento_il, null);
  assert.ok(giorniDa(nuova.riservata_fino) < 3.1);
});

test('"I have paid" for a commission, and no column that could hold payment data', async () => {
  const vera = await utente();
  const id = await commissione();
  await admin.query('update public.commission_requests set utente_id = $1 where id = $2', [vera, id]);
  await rifiuta(paga(vera, 'commissione', id), 'stato');
  await rispondiCommissione(id, 'accettata');
  const fatto = await paga(vera, 'commissione', id, null, 'paypal');
  assert.deepEqual([fatto.gia, fatto.importo_eur, fatto.quadri], [false, 300, []]);
  assert.equal((await paga(vera, 'commissione', id)).gia, true);
  await rispondiCommissione(id, 'pagata');
  await rifiuta(paga(vera, 'commissione', id), 'stato');
  await rifiuta(paga(vera, 'messaggio', id), 'risposta');
  const { rows } = await admin.query("select column_name, data_type from information_schema.columns where table_schema = 'public' and column_name like 'pagamento%' group by 1, 2 order by 1");
  assert.deepEqual(rows.map((r) => r.column_name), ['pagamento_il', 'pagamento_metodo']);
});

test('the browser keys run neither new function', async () => {
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(asRole(role, () => admin.query("select public.dichiara_pagamento($1, 'commissione', $1, 'iban')", [randomUUID()])), negato);
    await assert.rejects(asRole(role, () => admin.query("select public.rispondi_con_email($1, 'messaggio', $1, null, 'x')", [randomUUID()])), negato);
  }
});
