// 0.9.1-T12 (D410–D414): the chat between a customer and Marina. Same throwaway
// database as the other files: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ANNA = randomUUID();
const BRUNO = randomUUID();
const MARINA = randomUUID();
let admin;
const q = async (sql, dati) => (await admin.query(sql, dati)).rows;

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}
/** A refused call, without losing the open transaction. */
async function rifiuto(fn) {
  await admin.query('savepoint s');
  const errore = await fn().then(() => null, (e) => e.message);
  await admin.query('rollback to savepoint s');
  return errore;
}

const ticket = async (utente = ANNA) => (await q("insert into public.contact_messages (name, email, message, utente_id) values ('Anna', 'anna@example.com', 'Aiuto', $1) returning id", [utente]))[0].id;
const acquisto = async (utente = ANNA) => {
  const items = JSON.stringify([{ slug: randomUUID().slice(0, 8), numero: 1, titolo: 'Barca', prezzo_eur: 100 }]);
  return (await q("select public.invia_richiesta_con_sconti($1, 'Anna', 'anna@example.com', $2::jsonb, 'Buongiorno', null, $3) as r", [randomUUID(), items, utente]))[0].r.richiesta;
};
const leggi = async (chi, tipo, id, { utente = ANNA, dopo = null } = {}) => (await q('select public.leggi_chat($1, $2, $3, $4, $5) as r', [chi, chi === 'cliente' ? utente : null, tipo, id, dopo]))[0].r;
const scrive = {
  cliente: async (tipo, id, testo, { utente = ANNA, uuid = randomUUID() } = {}) => (await q('select public.scrivi_chat_cliente($1, $2, $3, $4, $5) as r', [uuid, utente, tipo, id, testo]))[0].r,
  marina: async (tipo, id, testo, { uuid = randomUUID() } = {}) => (await q('select public.scrivi_chat_marina($1, $2, $3, $4, $5) as r', [uuid, MARINA, tipo, id, testo]))[0].r,
};
const avvisi = async () => (await q('select * from public.prendi_avvisi_chat()')).map(({ id, ...a }) => (assert.ok(id), a));
/** Time stands still in a transaction: everything stored so far moves back instead. */
const passano = async (quanto) => {
  await q('update public.messaggi_cliente set creato_il = creato_il - $1::interval', [quanto]);
  await q('update public.risposte set creato_il = creato_il - $1::interval', [quanto]);
  await q('update public.conversazioni set visto_cliente = visto_cliente - $1::interval, visto_marina = visto_marina - $1::interval, gestita_il = gestita_il - $1::interval', [quanto]);
  await q('update public.avvisi_chat set creato_il = creato_il - $1::interval, preso_il = preso_il - $1::interval', [quanto]);
};

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb not null default '{}')");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    if ((await q('select 1 from pg_roles where rolname = $1', [ruolo])).length === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  for (const [id, nome] of [[ANNA, 'Anna'], [BRUNO, 'Bruno'], [MARINA, 'Marina']]) {
    await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, `${nome.toLowerCase()}@example.com`]);
    await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('one conversation holds what both wrote, before the chat too, and only what is newer when asked', async () => {
  await prova(async () => {
    const id = await acquisto();
    await q("update public.purchase_requests set created_at = now() - interval '3 days' where id = $1", [id]);
    await q("select public.rispondi_testo($1, 'acquisto', $2, $3, 'Risposta di prima')", [randomUUID(), id, MARINA]);
    await q("select public.scrivi_da_cliente($1, $2, 'acquisto', $3, 'Messaggio di prima')", [randomUUID(), ANNA, id]);
    await passano('2 days');
    await scrive.marina('acquisto', id, 'Eccomi');
    await passano('1 hour');
    await scrive.cliente('acquisto', id, ' Ciao ');
    const { righe, chiusa } = await leggi('cliente', 'acquisto', id);
    assert.equal(chiusa, false);
    assert.deepEqual(righe.map((r) => [r.chi, r.tipo, r.testo]).filter((r) => !r[2].endsWith('prima')), [['cliente', 'apertura', 'Buongiorno'], ['marina', 'messaggio', 'Eccomi'], ['cliente', 'messaggio', 'Ciao']]);
    assert.equal(righe.length, 5);
    assert.equal(righe.at(-2).autore, 'Marina');
    assert.deepEqual((await leggi('marina', 'acquisto', id, { dopo: righe.at(-2).creato_il })).righe.map((r) => r.testo), ['Ciao']);
  });
});

test("nobody reads or writes in someone else's conversation, or through another kind", async () => {
  await prova(async () => {
    const id = await acquisto();
    const senza = await ticket(null);
    for (const [utente, tipo, richiesta] of [[BRUNO, 'acquisto', id], [null, 'acquisto', id], [ANNA, 'messaggio', id], [ANNA, 'messaggio', senza], [null, 'messaggio', senza], [ANNA, 'acquisto', randomUUID()]]) {
      assert.equal(await rifiuto(() => leggi('cliente', tipo, richiesta, { utente })), 'non_trovata');
      assert.match(await rifiuto(() => scrive.cliente(tipo, richiesta, 'x', { utente })), /^(non_trovata|risposta)$/);
    }
    assert.equal(await rifiuto(() => leggi('altro', 'acquisto', id)), 'risposta');
    const uuid = randomUUID();
    await scrive.marina('acquisto', id, 'x', { uuid });
    assert.equal(await rifiuto(() => scrive.marina('messaggio', senza, 'x', { uuid })), 'risposta', 'an id of another conversation');
    assert.equal((await scrive.marina('acquisto', id, 'x', { uuid })).gia, true);
    assert.equal(await rifiuto(() => scrive.marina('acquisto', id, '  ')), 'testo');
  });
});

test('a ticket that Marina closed opens again when the customer writes; one that needs no answer stops waiting', async () => {
  await prova(async () => {
    const id = await ticket();
    const status = async () => (await q('select status from public.contact_messages where id = $1', [id]))[0].status;
    await q("update public.contact_messages set status = 'archived' where id = $1", [id]);
    assert.equal((await leggi('cliente', 'messaggio', id)).chiusa, true);
    await scrive.cliente('messaggio', id, 'Ancora una cosa');
    assert.equal(await status(), 'read');
    await q("select public.segna_gestita('messaggio', $1)", [id]);
    assert.equal(await status(), 'answered');
    assert.ok((await q('select gestita_il from public.conversazioni where id = $1', [id]))[0].gestita_il);
    assert.equal(await rifiuto(() => q("select public.segna_gestita('acquisto', $1)", [id])), 'non_trovata');
  });
});

test('one notice for all that is unread, none to who is reading, and it names the first unread line', async () => {
  await prova(async () => {
    const id = await acquisto();
    await leggi('cliente', 'acquisto', id);
    await passano('1 minute');
    const uuid = randomUUID();
    await scrive.marina('acquisto', id, 'Uno', { uuid });
    assert.deepEqual(await avvisi(), [], 'the customer has the page open');
    await passano('5 minutes');
    await scrive.marina('acquisto', id, 'Due');
    assert.deepEqual(await avvisi(), [{ per: 'cliente', tipo: 'acquisto', richiesta: id, messaggio: uuid, nome: 'Anna', email: 'anna@example.com' }]);
    await scrive.marina('acquisto', id, 'Tre');
    assert.deepEqual(await avvisi(), [], 'still unread: the first notice says it');
    // The customer comes, answers and leaves; Marina has been away.
    await q('update public.avvisi_chat set inviato_il = now()');
    await passano('5 minutes');
    await scrive.cliente('acquisto', id, 'Grazie');
    assert.deepEqual((await avvisi()).map((a) => a.per), ['marina']);
    await q('update public.avvisi_chat set inviato_il = now()');
    await passano('5 minutes');
    await scrive.marina('acquisto', id, 'Quattro');
    assert.deepEqual(await avvisi(), [], 'not 30 minutes since the last one');
    await passano('30 minutes');
    assert.deepEqual((await avvisi()).map((a) => a.per), ['cliente'], 'later, and by itself');
    await q('update public.avvisi_chat set inviato_il = now()');
    await passano('25 hours');
    assert.deepEqual(await avvisi(), [], 'nothing new to say');
    await scrive.marina('acquisto', id, 'Cinque');
    assert.deepEqual((await avvisi()).map((a) => a.per), ['cliente'], 'a day later, with something new');
  });
});

test('what a form or a decision wrote has its own email; a notice that failed is tried again, one already read is not', async () => {
  await prova(async () => {
    const id = await acquisto();
    await q("select public.scrivi_da_cliente($1, $2, 'acquisto', $3, 'Dal modulo')", [randomUUID(), ANNA, id]);
    await q("select public.rispondi_testo($1, 'acquisto', $2, $3, 'Con la sua email')", [randomUUID(), id, MARINA]);
    assert.deepEqual(await avvisi(), []);
    await scrive.cliente('acquisto', id, 'Dalla chat');
    assert.equal((await avvisi()).length, 1);
    assert.equal((await avvisi()).length, 0, 'given to one caller');
    await passano('11 minutes');
    assert.equal((await avvisi()).length, 1, 'not marked as sent');
    await passano('11 minutes');
    await leggi('marina', 'acquisto', id);
    assert.equal((await avvisi()).length, 0, 'read meanwhile');
  });
});

test('at most 40 notices a day', async () => {
  await prova(async () => {
    for (let i = 0; i < 42; i++) await scrive.marina('messaggio', await ticket(), 'x');
    assert.equal((await avvisi()).length, 40);
    assert.equal((await avvisi()).length, 0);
    await passano('24 hours');
    assert.equal((await avvisi()).filter((a) => a).length, 42, 'the other two, and the 40 not marked as sent');
  });
});

test('the mark of the request changes with its state, not with a line of chat', async () => {
  await prova(async () => {
    const id = await acquisto();
    const impronta = async () => (await leggi('cliente', 'acquisto', id)).impronta;
    const prima = await impronta();
    await scrive.cliente('acquisto', id, 'x');
    await scrive.marina('acquisto', id, 'x');
    assert.equal(await impronta(), prima);
    await q("select public.rispondi_richiesta($1, $2, null, (select jsonb_agg(jsonb_build_object('offerta', id, 'risposta', 'accettata')) from public.offerte where richiesta_id = $2), null)", [randomUUID(), id]);
    assert.notEqual(await impronta(), prima);
  });
});

test('a year after the last line the chat goes: with its request, or alone when it was a sale (D414)', async () => {
  await prova(async () => {
    const t = await ticket();
    const venduto = await acquisto();
    await q("select public.rispondi_richiesta($1, $2, null, (select jsonb_agg(jsonb_build_object('offerta', id, 'risposta', 'accettata')) from public.offerte where richiesta_id = $2), 'Va bene')", [randomUUID(), venduto]);
    await q("select public.rispondi_richiesta($1, $2, null, (select jsonb_agg(jsonb_build_object('offerta', id, 'risposta', 'pagata')) from public.offerte where richiesta_id = $2), null)", [randomUUID(), venduto]);
    for (const [tipo, id] of [['messaggio', t], ['acquisto', venduto]]) {
      await scrive.cliente(tipo, id, 'x');
      await scrive.marina(tipo, id, 'x');
    }
    const pulisci = async (solo) => (await q('select public.pulisci_chat($1) as n', [solo]))[0].n;
    await passano('11 months');
    assert.equal(await pulisci(false), 0);
    await q("update public.contact_messages set created_at = now() - interval '14 months'");
    await q("update public.purchase_requests set created_at = now() - interval '14 months'");
    await passano('2 months');
    await q('select public.pulisci_richieste(false)');
    assert.deepEqual(await q('select id from public.contact_messages'), []);
    assert.equal(await pulisci(true), 2);
    assert.equal(await pulisci(false), 2);
    assert.deepEqual((await leggi('marina', 'acquisto', venduto)).righe.map((r) => r.tipo), ['apertura', 'richiesta', 'richiesta'], 'the sale and its decisions stay');
    assert.deepEqual(await q('select id from public.messaggi_cliente'), []);
  });
});

test('no new way in for the browser or the Worker', async () => {
  assert.deepEqual(await q(readFileSync(path.join(migrationsDir, '..', 'scripts', 'controlla-accessi.sql'), 'utf8')), []);
  for (const tabella of ['conversazioni', 'avvisi_chat']) {
    for (const diritto of ['INSERT', 'UPDATE', 'DELETE']) assert.equal((await q('select has_table_privilege($1, $2, $3) as si', ['service_role', `public.${tabella}`, diritto]))[0].si, false);
  }
  assert.equal((await q("select has_function_privilege('service_role', 'public.apri_conversazione(text, uuid)', 'EXECUTE') as si"))[0].si, false);
});
