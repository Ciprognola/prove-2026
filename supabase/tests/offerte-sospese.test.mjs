// 0.9.2-T3 (D445-D447): the offers that wait for their email, the country alone, and the
// address before paying, against a real Postgres. Same throwaway database as the other
// files: never point it at dev or prod.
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
const CASA = { destinatario: 'Anna Rossi', via: 'Via Roma 1', cap: '01100', citta: 'Viterbo', provincia: 'VT', paese: 'IT', telefono: null, note: null };
const FOTO = (n) => `2027-01/${`${n}`.repeat(8)}-1111-4111-8111-111111111111.jpg`;

let admin;
const q = async (sql, valori) => (await admin.query(sql, valori)).rows;
const uno = async (sql, valori) => (await q(sql, valori))[0]?.r;

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}
/** The function's word, with the transaction still usable afterwards. */
async function errore(fn) {
  await admin.query('savepoint s');
  const err = await fn().then(() => null, (e) => e);
  await admin.query('rollback to savepoint s');
  return err?.message ?? null;
}

const sospende = ({ id = randomUUID(), tipo = 'acquisto', email = 'Lia@Example.com', dati = { quadri: ['lago'] }, precedente = null, foto = null } = {}) =>
  uno('select public.sospendi_offerta($1, $2, $3, $4, $5::jsonb, $6, $7, null) as r', [id, tipo, email, 'Lia', JSON.stringify(dati), precedente, foto]);
const legge = (id) => uno('select public.leggi_sospesa($1) as r', [id]);
const rimanda = (id) => uno('select public.rimanda_sospesa($1) as r', [id]);
const passa = (tempo) => q(`update public.offerte_sospese set email_il = email_il - $1::interval, scade_il = scade_il - $1::interval, creata_il = creata_il - $1::interval`, [tempo]);

async function offre(luogo, { precedente = null } = {}) {
  const id = randomUUID();
  const r = await uno('select public.invia_richiesta_dove($1, $2, $3, $4::jsonb, null, null, $5, $6, null, true, $7::jsonb) as r', [
    id, 'Anna', 'anna@example.com', JSON.stringify([{ slug: 'lago', numero: 1, titolo: 'Lago', prezzo_eur: 100 }]), ANNA, precedente, JSON.stringify(luogo),
  ]);
  const [offerta] = await q('select id from public.offerte where richiesta_id = $1', [r.richiesta]);
  return { browser: id, id: r.richiesta, offerta: offerta.id };
}
const accetta = (r, modo) =>
  q('select public.rispondi_con_consegna($1, $2, $3, null, $4, $5::jsonb, null, null, $6::jsonb)', [randomUUID(), 'acquisto', r.id, 'Ok', JSON.stringify([{ offerta: r.offerta, risposta: 'accettata' }]), JSON.stringify({ modo, spedizione_eur: 0 })]);
const paga = (r) => q("select public.dichiara_pagamento($1, 'acquisto', $2, 'iban', $3)", [ANNA, r.id, [r.offerta]]);
const scrive = (r, dati) => q("select public.salva_indirizzo($1, 'acquisto', $2, $3::jsonb)", [ANNA, r.id, JSON.stringify(dati)]);

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb not null default '{}')");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  await q("insert into auth.users (id, email, email_confirmed_at) values ($1, 'anna@example.com', now())", [ANNA]);
  await q("insert into public.profili (id, nome) values ($1, 'Anna')", [ANNA]);
});
after(async () => {
  await svuota(admin);
  await admin.end();
});

test('an offer waits, holds no painting and is no request; the same one is stored once (D445)', () =>
  prova(async () => {
    const id = randomUUID();
    const prima = await sospende({ id });
    assert.deepEqual([prima.gia, prima.inviata, prima.email], [false, false, true]);
    assert.deepEqual(await sospende({ id }), { id: prima.id, gia: true, inviata: false, email: false });
    const riga = await legge(prima.id);
    assert.deepEqual([riga.email, riga.nome, riga.dati, riga.email_inviate], ['lia@example.com', 'Lia', { quadri: ['lago'] }, 1]);
    assert.equal((await q('select 1 from public.offerte')).length + (await q('select 1 from public.purchase_requests')).length, 0);
    // The email did not leave: the next try sends it.
    await q('select public.email_sospesa_persa($1)', [prima.id]);
    assert.equal((await sospende({ id })).email, true);
    assert.equal((await sospende({ id })).email, false);
  }));

test('sent again from the same browser it takes the place of the first, so one link opens the last (D445)', () =>
  prova(async () => {
    const id = randomUUID();
    const prima = await sospende({ id, tipo: 'commissione', foto: FOTO(1) });
    const dopo = await sospende({ tipo: 'commissione', precedente: id, email: 'lia.b@example.com', dati: { a: 2 }, foto: FOTO(2) });
    assert.equal(dopo.id, prima.id);
    const riga = await legge(prima.id);
    assert.deepEqual([riga.email, riga.dati, riga.foto_path, riga.email_inviate], ['lia.b@example.com', { a: 2 }, FOTO(2), 2]);
    assert.deepEqual((await q('select percorso from public.foto_da_togliere')).map((r) => r.percorso), [FOTO(1)]);
    // Another kind of offer is another one.
    assert.notEqual((await sospende({ precedente: riga.id_browser })).id, prima.id);
  }));

test('nobody gets many emails because somebody writes their address (D445)', () =>
  prova(async () => {
    for (let i = 0; i < 3; i += 1) await sospende();
    assert.equal(await errore(() => sospende({ email: ' LIA@example.com' })), 'limite');
    let id = randomUUID();
    const sua = await sospende({ id, email: 'b@example.com' });
    assert.equal(await errore(() => rimanda(id)), 'presto');
    for (let i = 0; i < 4; i += 1) {
      await passa('2 minutes');
      assert.equal((await rimanda(id)).id, sua.id);
    }
    await passa('2 minutes');
    assert.equal(await errore(() => rimanda(id)), 'limite');
    const altra = randomUUID();
    assert.equal(await errore(() => sospende({ id: altra, precedente: id, email: 'c@example.com' })), 'limite');
    assert.equal(await rimanda(randomUUID()), null);
    for (let i = 0; i < 46; i += 1) await sospende({ email: `n${i}@example.com` });
    assert.equal(await errore(() => sospende({ email: 'ultima@example.com' })), 'limite');
    await passa('2 hours');
    assert.equal((await sospende({ email: 'ultima@example.com' })).gia, false);
  }));

test('once it is a request nothing of it stays; what nobody confirmed goes after seven days, photo too (D445)', () =>
  prova(async () => {
    const id = randomUUID();
    const { id: riga } = await sospende({ id, foto: FOTO(3), tipo: 'commissione' });
    const richiesta = randomUUID();
    await q('select public.chiudi_sospesa($1, $2)', [riga, richiesta]);
    const chiusa = await legge(riga);
    assert.deepEqual([chiusa.dati, chiusa.nome, chiusa.foto_path, chiusa.richiesta_id], [{}, '-', null, richiesta]);
    assert.equal((await sospende({ id })).inviata, true);
    assert.equal(await rimanda(id), null);
    const mai = await sospende({ foto: FOTO(4), tipo: 'commissione' });
    assert.equal(await uno('select public.pulisci_sospese() as r'), 0);
    await passa('7 days');
    assert.equal(await legge(mai.id), null);
    assert.equal(await uno('select public.pulisci_sospese() as r'), 2);
    // The photo of the one that left is the request's now.
    assert.deepEqual((await q('select percorso from public.foto_da_togliere')).map((r) => r.percorso), [FOTO(4)]);
  }));

test('an account has a password only when its owner chose it (D445)', () =>
  prova(async () => {
    const stato = (email) => uno('select public.stato_account($1) as r', [email]);
    assert.deepEqual(await stato(' Anna@example.com'), { id: ANNA, password: true });
    assert.equal(await stato('nessuno@example.com'), null);
    await q(`update auth.users set raw_app_meta_data = '{"password_provvisoria": "x"}' where id = $1`, [ANNA]);
    assert.equal((await stato('anna@example.com')).password, false);
    await q("update auth.users set raw_app_meta_data = '{}', email_confirmed_at = null where id = $1", [ANNA]);
    assert.equal((await stato('anna@example.com')).password, false);
  }));

test('the country alone is enough to ask; what was known of the place stays (D446)', () =>
  prova(async () => {
    const dove = async (id) => (await q('select paese, citta, (select via from public.indirizzi where richiesta_id = r.id) as via from public.purchase_requests r where id = $1', [id]))[0];
    const solo = await offre({ paese: 'DE' });
    assert.deepEqual(await dove(solo.id), { paese: 'DE', citta: null, via: null });
    const intera = await offre({ paese: 'IT', citta: 'Viterbo', indirizzo: CASA }, { precedente: solo.browser });
    assert.equal(intera.id, solo.id);
    assert.deepEqual(await dove(solo.id), { paese: 'IT', citta: 'Viterbo', via: 'Via Roma 1' });
    await offre({ paese: 'IT' }, { precedente: intera.browser });
    assert.deepEqual(await dove(solo.id), { paese: 'IT', citta: 'Viterbo', via: 'Via Roma 1' });
    await offre({ paese: 'FR' }, { precedente: solo.browser });
    assert.deepEqual(await dove(solo.id), { paese: 'FR', citta: null, via: null });
  }));

test('nothing is paid before it is known where it goes, in the country they gave (D447)', () =>
  prova(async () => {
    const r = await offre({ paese: 'DE' });
    await accetta(r, 'spedizione');
    assert.equal(await errore(() => paga(r)), 'indirizzo');
    assert.equal(await errore(() => scrive(r, CASA)), 'paese');
    await scrive(r, { ...CASA, paese: 'DE', cap: '10115', citta: 'Berlino', provincia: null });
    assert.equal(await errore(() => paga(r)), null);
  }));

test('who comes to get it is asked for no address; by hand they are (D447)', () =>
  prova(async () => {
    for (const [modo, atteso] of [['ritiro', null], ['mano', 'indirizzo']]) {
      await admin.query('savepoint giro');
      const r = await offre({ paese: 'IT' });
      await accetta(r, modo);
      assert.equal(await errore(() => paga(r)), atteso);
      await admin.query('rollback to savepoint giro');
    }
  }));

test('only the Worker can use them, and nobody reads the table (ADR-002)', async () => {
  for (const ruolo of ['anon', 'authenticated', 'service_role']) {
    assert.equal((await q("select has_table_privilege($1, 'public.offerte_sospese', 'select, insert, update, delete') as r", [ruolo]))[0].r, false);
    for (const [f, sua] of [['sospendi_offerta(uuid,text,text,text,jsonb,uuid,text,text)', true], ['leggi_sospesa(uuid,uuid)', true], ['rimanda_sospesa(uuid)', true], ['email_sospesa_persa(uuid)', true], ['chiudi_sospesa(uuid,uuid)', true], ['stato_account(text)', true], ['pulisci_sospese()', false], ['tetto_sospese()', false], ['ha_indirizzo(text,uuid,uuid[])', false]]) {
      assert.equal((await q('select has_function_privilege($1, $2, $3) as r', [ruolo, `public.${f}`, 'execute']))[0].r, sua && ruolo === 'service_role', `${ruolo} ${f}`);
    }
  }
});
