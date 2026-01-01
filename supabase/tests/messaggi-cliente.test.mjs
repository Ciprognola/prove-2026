// 0.9-T18 (D377): the customer answers from their own request. Same throwaway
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

const scrivi = async (utente, tipo, richiesta, { testo = null, scelta = null, id = randomUUID() } = {}) =>
  (await q('select public.scrivi_da_cliente($1, $2, $3, $4, $5, $6) as r', [id, utente, tipo, richiesta, testo, scelta]))[0].r;
const commissione = async (utente, stato = 'inviata', status = 'answered') =>
  (await q(
    `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path, stato, importo_eur, status, utente_id)
     values ('Anna', 'anna@example.com', '{}', 'acrilico', 100, '{}', 'ritiro', $1, $2, 100, $3, $4) returning id`,
    [`2026-12/${randomUUID()}.jpg`, stato, status, utente],
  ))[0].id;
const messaggio = async (utente, eta = '0') => (await q("insert into public.contact_messages (name, email, message, utente_id, created_at) values ('Anna', 'anna@example.com', 'Ciao', $1, now() - $2::interval) returning id", [utente, eta]))[0].id;
const status = async (tabella, id) => (await q(`select status from public.${tabella} where id = $1`, [id]))[0].status;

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
  for (const [id, nome] of [[ANNA, 'Anna'], [BRUNO, 'Bruno']]) {
    await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, `${nome.toLowerCase()}@example.com`]);
    await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('what the customer writes brings the request back to Marina; one she has not opened stays new', async () => {
  await prova(async () => {
    for (const [prima, dopo] of [['answered', 'read'], ['archived', 'read'], ['read', 'read'], ['new', 'new']]) {
      const id = await commissione(ANNA, 'inviata', prima);
      assert.deepEqual(await scrivi(ANNA, 'commissione', id, { testo: ' Ciao ' }), { gia: false, nome: 'Anna', email: 'anna@example.com' });
      assert.equal(await status('commission_requests', id), dopo, prima);
    }
    assert.deepEqual((await q('select distinct testo, scelta from public.messaggi_cliente')), [{ testo: 'Ciao', scelta: null }]);
    const m = await messaggio(ANNA);
    await scrivi(ANNA, 'messaggio', m, { testo: 'Ancora io' });
    assert.equal((await q('select 1 from public.messaggi_cliente where messaggio_id = $1', [m])).length, 1);
  });
});

test("nobody writes on someone else's request, or on one of another kind", async () => {
  await prova(async () => {
    const id = await commissione(ANNA);
    const senza = await commissione(null);
    for (const [utente, tipo, richiesta] of [[BRUNO, 'commissione', id], [ANNA, 'commissione', senza], [ANNA, 'messaggio', id], [ANNA, 'acquisto', id], [ANNA, 'commissione', randomUUID()]]) {
      assert.equal(await rifiuto(() => scrivi(utente, tipo, richiesta, { testo: 'x' })), 'non_trovata');
    }
    assert.equal(await status('commission_requests', id), 'answered');
  });
});

test('a yes or a no only while one thing waits for their payment, and it changes no state', async () => {
  await prova(async () => {
    for (const [stato, atteso] of [['inviata', 'stato'], ['rifiutata', 'stato'], ['accettata', null], ['controproposta', null]]) {
      const id = await commissione(ANNA, stato);
      assert.equal(await rifiuto(() => scrivi(ANNA, 'commissione', id, { scelta: 'rinuncia' })), atteso, stato);
      if (atteso) continue;
      await scrivi(ANNA, 'commissione', id, { scelta: 'rinuncia' });
      assert.equal((await q('select stato from public.commission_requests where id = $1', [id]))[0].stato, stato);
      await q("select public.dichiara_pagamento($1, 'commissione', $2, 'iban')", [ANNA, id]);
      assert.equal(await rifiuto(() => scrivi(ANNA, 'commissione', id, { scelta: 'accetta' })), 'stato');
    }
    const items = JSON.stringify(['a', 'b'].map((slug, i) => ({ slug, numero: i + 1, titolo: slug, prezzo_eur: 100 })));
    const [{ r }] = await q("select public.invia_richiesta_con_sconti($1, 'Anna', 'anna@example.com', $2::jsonb, null, null, $3) as r", [randomUUID(), items, ANNA]);
    const offerte = await q('select id from public.offerte where richiesta_id = $1 order by quadro', [r.richiesta]);
    const si = (o) => q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, null)', [randomUUID(), r.richiesta, JSON.stringify([{ offerta: o.id, risposta: 'accettata' }])]);
    await si(offerte[0]);
    assert.equal(await rifiuto(() => scrivi(ANNA, 'acquisto', r.richiesta, { scelta: 'accetta' })), null);
    await si(offerte[1]);
    assert.equal(await rifiuto(() => scrivi(ANNA, 'acquisto', r.richiesta, { scelta: 'accetta' })), 'stato', 'two paintings: which one?');
    assert.equal(await rifiuto(() => scrivi(ANNA, 'acquisto', r.richiesta, { testo: 'Tutti e due' })), null);
  });
});

test('sent twice it is stored once; empty, foreign ids and the 101st of the day are refused', async () => {
  await prova(async () => {
    const [id, altra] = [await commissione(ANNA), await commissione(ANNA)];
    const uno = randomUUID();
    assert.equal((await scrivi(ANNA, 'commissione', id, { testo: 'x', id: uno })).gia, false);
    await q("update public.commission_requests set status = 'answered' where id = $1", [id]);
    assert.equal((await scrivi(ANNA, 'commissione', id, { testo: 'x', id: uno })).gia, true);
    assert.equal(await status('commission_requests', id), 'answered', 'a retry is no news');
    assert.equal(await rifiuto(() => scrivi(ANNA, 'commissione', altra, { testo: 'x', id: uno })), 'risposta');
    for (const vuoto of [{}, { testo: '  ' }, { scelta: 'altro' }]) assert.equal(await rifiuto(() => scrivi(ANNA, 'commissione', id, vuoto)), 'risposta');
    for (let i = 0; i < 99; i++) await scrivi(ANNA, 'commissione', i % 2 ? id : altra, { testo: `${i}` });
    assert.equal(await rifiuto(() => scrivi(ANNA, 'commissione', id, { testo: 'x' })), 'limite');
    assert.equal(await rifiuto(async () => scrivi(BRUNO, 'commissione', await commissione(BRUNO), { testo: 'x' })), null);
  });
});

test('a message keeps an old conversation a year more, then goes with it (D369)', async () => {
  await prova(async () => {
    const id = await messaggio(ANNA, '2 years');
    await scrivi(ANNA, 'messaggio', id, { testo: 'Ci ho ripensato' });
    await q('select public.pulisci_richieste(false)');
    assert.equal(await status('contact_messages', id), 'new');
    await q("update public.messaggi_cliente set creato_il = now() - interval '13 months'");
    await q('select public.pulisci_richieste(false)');
    assert.deepEqual(await q('select id from public.messaggi_cliente'), []);
  });
});

test('no new way in for the browser or the Worker', async () => {
  assert.deepEqual(await q(readFileSync(path.join(migrationsDir, '..', 'scripts', 'controlla-accessi.sql'), 'utf8')), []);
  for (const diritto of ['INSERT', 'UPDATE', 'DELETE']) assert.equal((await q("select has_table_privilege('service_role', 'public.messaggi_cliente', $1) as si", [diritto]))[0].si, false);
});
