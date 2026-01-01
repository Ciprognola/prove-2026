// 0.9.5-T1 (ADR-026): links, costs and the campaign of each request, against a real
// Postgres. Same throwaway database as the other files: never point it at dev or prod.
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
let admin;
const q = async (sql, valori) => (await admin.query(sql, valori)).rows;

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}
async function errore(fn) {
  await admin.query('savepoint s');
  const err = await fn().then(() => null, (e) => e);
  await admin.query('rollback to savepoint s');
  return err?.message ?? null;
}
const leggi = async () => (await q('select public.leggi_gestione() as r'))[0].r;
const link = (codice, nome = 'Volantino', pagina = 'quadri/everest') => q('select public.crea_campagna($1, $2, $3, $4, true)', [codice, nome, pagina, 'volantino']);
const spesa = (id, importo, codice, voce, giorno = '2027-01-10') => q('select public.scrivi_spesa($1, $2, $3, $4, $5)', [id, giorno, importo, codice, voce]);
const segna = (tipo, id, campagna) => q('select public.segna_campagna($1, $2, $3)', [tipo, id, campagna]);

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}')");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  await q('insert into auth.users (id, email) values ($1, $2)', [ANNA, 'anna@example.com']);
  await q('insert into public.profili (id, nome) values ($1, $2)', [ANNA, 'Anna']);
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('a code is used once, and a cost written again is corrected, not doubled', () =>
  prova(async () => {
    await link('volantino');
    assert.equal(await errore(() => link('volantino', 'Un altro')), 'doppia');
    assert.match(await errore(() => link('Con Spazi')), /check/);
    assert.match(await errore(() => link('x', 'X', 'https://altrove.example')), /check/);
    const id = randomUUID();
    await spesa(id, 40, 'volantino', null);
    await spesa(id, 45.5, null, 'Stampe');
    await spesa(randomUUID(), 0, 'codice-fatto-a-mano', null, '2027-01-09');
    for (const [codice, voce] of [[null, null], ['volantino', 'Stampe']]) assert.match(await errore(() => spesa(randomUUID(), 1, codice, voce)), /spese_per_check/);
    const r = await leggi();
    assert.deepEqual(r.campagne.map(({ creata_il, ...c }) => c), [{ codice: 'volantino', nome: 'Volantino', pagina: 'quadri/everest', canale: 'volantino', a_pagamento: true }]);
    assert.deepEqual(r.spese.map(({ id: _, ...s }) => s), [{ giorno: '2027-01-10', importo_eur: 45.5, codice: null, voce: 'Stampe' }, { giorno: '2027-01-09', importo_eur: 0, codice: 'codice-fatto-a-mano', voce: null }]);
    await q('select public.elimina_spesa($1)', [id]);
    assert.equal((await leggi()).spese.length, 1);
  }));

test('only what was paid is a sale: without the shipping, with its campaign and nothing about the buyer', () =>
  prova(async () => {
    const items = ['hana', 'maiko'].map((slug) => ({ slug, numero: 1, titolo: slug, prezzo_eur: 100 }));
    const { richiesta } = (await q('select public.invia_richiesta($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), 'Anna', 'anna@example.com', JSON.stringify(items), ANNA]))[0].r;
    await segna('acquisto', richiesta, 'volantino');
    await segna('acquisto', richiesta, 'altro-link');
    assert.match(await errore(() => q("update public.purchase_requests set campagna = 'Non Va' where id = $1", [richiesta])), /check/);
    assert.deepEqual((await leggi()).vendite, []);
    const [hana] = (await q("select id from public.offerte where richiesta_id = $1 and quadro = 'hana'", [richiesta])).map((o) => o.id);
    for (const r of ['accettata', 'pagata']) await q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4)', [randomUUID(), richiesta, JSON.stringify([{ offerta: hana, risposta: r }]), 'Ok']);
    await q("update public.offerte set consegna_modo = 'spedizione', spedizione_eur = 18, pagata_il = '2027-01-09T23:30:00Z' where id = $1", [hana]);

    const [{ id }] = await q("insert into public.commission_requests (name, email, utente_id, risposte, tecnica, stima_eur, stima, consegna, stato, importo_eur, pagata_il) values ('Anna', 'anna@example.com', $1, '{}', 'olio', 100, '{}', 'spedizione', 'pagata', 150, '2027-01-08T10:00:00Z') returning id", [ANNA]);
    assert.deepEqual((await leggi()).vendite, [
      { giorno: '2027-01-10', titolo: 'hana', importo_eur: 100, codice: 'volantino' },
      { giorno: '2027-01-08', titolo: null, importo_eur: 150, codice: null },
    ]);
    await segna('commissione', id, 'instagram');
    assert.equal((await leggi()).vendite[1].codice, 'instagram');
  }));

test('nobody reads the tables, and only the Worker calls the functions', () =>
  prova(async () => {
    for (const ruolo of ['anon', 'authenticated', 'service_role']) {
      await admin.query('savepoint r');
      await admin.query(`set local role ${ruolo}`);
      for (const tabella of ['campagne', 'spese']) assert.match(await errore(() => q(`select * from public.${tabella}`)), /permission denied/);
      const chiuso = await errore(leggi);
      if (ruolo === 'service_role') assert.equal(chiuso, null);
      else assert.match(chiuso, /permission denied/);
      await admin.query('rollback to savepoint r');
    }
  }));
