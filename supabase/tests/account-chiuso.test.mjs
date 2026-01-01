// 0.9-T8 (D370): closing an account frees what it had not paid. Same throwaway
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
const [ANNA, BRUNO] = [randomUUID(), randomUUID()];
const TUTTI = ['a', 'b', 'c', 'd', 'e'];

let admin;
const q = async (sql, valori, client = admin) => (await client.query(sql, valori)).rows;

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}

const invia = async (utente, slug, prezzo = 100, client = admin) => {
  const items = JSON.stringify([{ slug, numero: 1, titolo: slug.toUpperCase(), prezzo_eur: prezzo }]);
  const email = utente === ANNA ? 'anna@example.com' : 'bruno@example.com';
  // Opened at once, so that the next send is a request of its own.
  const [{ r }] = await q('select public.invia_richiesta_con_sconti($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), 'Nome', email, items, utente], client);
  await q("update public.purchase_requests set status = 'read' where id = $1", [r.richiesta], client);
  const [{ id }] = await q('select id from public.offerte where richiesta_id = $1', [r.richiesta], client);
  return { richiesta: r.richiesta, offerta: id, sconto: r.sconto };
};
const rispondi = (x, risposta, client = admin) =>
  q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4)', [randomUUID(), x.richiesta, JSON.stringify([{ offerta: x.offerta, risposta, ...(risposta === 'controproposta' ? { importo_eur: 90 } : {}) }]), 'Ok'], client);
const accettato = async (utente, slug, risposta = 'accettata') => {
  const x = await invia(utente, slug);
  await rispondi(x, risposta);
  return x;
};
const haPagato = (utente, x) => q("select public.dichiara_pagamento($1, 'acquisto', $2, 'iban', $3)", [utente, x.richiesta, [x.offerta]]);
const chiudi = (utente, client = admin) => q('update public.profili set chiuso_il = now() where id = $1', [utente], client);
const stati = async () => Object.fromEntries((await q('select quadro, stato from public.offerte')).map((o) => [o.quadro, o.stato]));
const prendi = async () => (await q('select tipo, quadro, email from public.prendi_avvisi($1)', [TUTTI])).map((a) => `${a.tipo} ${a.quadro} ${a.email}`).sort();

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb not null default '{}')");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    if ((await admin.query('select 1 from pg_roles where rolname = $1', [ruolo])).rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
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

test('what is not paid is free again; a payment sent or confirmed keeps its painting', async () => {
  await prova(async () => {
    await invia(ANNA, 'a');
    await accettato(ANNA, 'b');
    await accettato(ANNA, 'c', 'controproposta');
    await haPagato(ANNA, await accettato(ANNA, 'd'));
    await rispondi(await accettato(ANNA, 'e'), 'pagata');
    const altro = await invia(BRUNO, 'b');
    await chiudi(ANNA);
    assert.deepEqual((await q('select quadro, stato from public.offerte where richiesta_id <> $1 order by quadro', [altro.richiesta])).map((o) => o.stato), ['scaduta', 'scaduta', 'scaduta', 'accettata', 'pagata']);
    // The next person can have it at once, and reopening takes nothing back.
    await q('update public.profili set chiuso_il = null where id = $1', [ANNA]);
    await rispondi(altro, 'accettata');
    assert.equal((await q("select stato from public.offerte where richiesta_id = $1", [altro.richiesta]))[0].stato, 'accettata');
  });
});

test('nobody else is touched, and another change of the profile does nothing', async () => {
  await prova(async () => {
    await accettato(ANNA, 'a');
    await accettato(BRUNO, 'b');
    await q("update public.profili set nome = 'Annina' where id = $1", [ANNA]);
    assert.deepEqual(await stati(), { a: 'accettata', b: 'accettata' });
    await chiudi(ANNA);
    assert.deepEqual(await stati(), { a: 'scaduta', b: 'accettata' });
  });
});

test('the discounts locked in an unpaid request are free again, those of a paid one stay used', async () => {
  await prova(async () => {
    await q("update public.sconti set sbloccato_il = now() where utente_id = $1 and tipo in ('quadri', 'diario')", [ANNA]);
    const leggi = async () => (await q('select public.leggi_sconti($1) as r', [ANNA]))[0].r.map((s) => s.stato);
    const x = await invia(ANNA, 'a');
    assert.equal(x.sconto.percento, 10);
    await rispondi(x, 'accettata');
    assert.deepEqual(await leggi(), ['impegnato', 'bloccato', 'impegnato']);
    await chiudi(ANNA);
    assert.deepEqual(await leggi(), ['libero', 'bloccato', 'libero']);
    await q('update public.profili set chiuso_il = null where id = $1', [ANNA]);
    const nuova = await invia(ANNA, 'b');
    assert.equal(nuova.sconto.percento, 10);
    await rispondi(nuova, 'accettata');
    await rispondi(nuova, 'pagata');
    await chiudi(ANNA);
    assert.deepEqual(await leggi(), ['usato', 'bloccato', 'usato']);
  });
});

test('the waiting list hears at once; who left gets neither the 72-hour email nor their own notices', async () => {
  await prova(async () => {
    await accettato(ANNA, 'a');
    await accettato(BRUNO, 'b');
    for (const [quadro, email] of [['a', 'carla@example.com'], ['b', 'anna@example.com']]) await q('select public.chiedi_avviso($1, $1, $2)', [quadro, email]);
    assert.deepEqual(await prendi(), []);
    await chiudi(ANNA);
    assert.deepEqual(await prendi(), ['ritorno a carla@example.com']);
    // A real reservation past its 72 hours, whose email was already waiting.
    await q("update public.offerte set riservata_fino = now() - interval '1 hour' where stato = 'accettata'");
    assert.deepEqual(await prendi(), ['riserva b bruno@example.com']);
    await q("update public.avvisi_quadro set preso_il = now() - interval '11 minutes'");
    await chiudi(BRUNO);
    assert.deepEqual(await prendi(), ['ritorno a carla@example.com']);
  });
});

test('closing while Marina accepts: whichever comes second, nothing stays reserved', async () => {
  const altro = new pg.Client();
  await altro.connect();
  try {
    const x = await invia(ANNA, 'a');
    await q('begin');
    await rispondi(x, 'accettata');
    const chiusura = chiudi(ANNA, altro);
    await q('commit');
    await chiusura;
    assert.deepEqual(await stati(), { a: 'scaduta' });
    await q('update public.profili set chiuso_il = null where id = $1', [ANNA]);

    const y = await invia(ANNA, 'b');
    await q('begin');
    await chiudi(ANNA);
    const risposta = rispondi(y, 'accettata', altro).then(() => null, (e) => e.message);
    await q('commit');
    assert.equal(await risposta, 'stato');
    assert.deepEqual(await stati(), { a: 'scaduta', b: 'scaduta' });
  } finally {
    await altro.end();
    await q('update public.profili set chiuso_il = null');
    await q('delete from public.purchase_requests');
  }
});

test('no new way in for the browser or the Worker', async () => {
  assert.deepEqual(await q(readFileSync(path.join(migrationsDir, '..', 'scripts', 'controlla-accessi.sql'), 'utf8')), []);
});
