// 0.9-T0 (ADR-018, D354): the three discounts of an account against a real Postgres.
// Same throwaway database as the other files: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { scontoPrevisto } from '../../src/lib/sconti.mjs';
import { svuota } from './svuota.mjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const NUOVA = '20261223100000_sconti_e_diario.sql';
const [ANNA, BRUNO, VECCHIO] = [randomUUID(), randomUUID(), randomUUID()];
const QUADRI = Array.from({ length: 12 }, (_, i) => `q${i}`);
const PAGINE = ['uno', 'due'];
const RETE = 'a'.repeat(64);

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

const account = async (id, nome, email = `${nome.toLowerCase()}@example.com`, confermata = true) => {
  await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)', [id, email, confermata ? new Date() : null]);
  await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
};
const sblocca = async (utente, quadri = QUADRI, pagine = PAGINE) => (await q('select public.sblocca_sconti($1, $2, $3) as r', [utente, quadri, pagine]))[0].r;
const liste = (utente, visti, diario) =>
  q('insert into public.preferenze (id, visti, diario) values ($1, $2, $3) on conflict (id) do update set visti = excluded.visti, diario = excluded.diario', [utente, JSON.stringify(visti), JSON.stringify(diario)]);
const tutti = async (utente) => {
  await liste(utente, QUADRI, PAGINE);
  await q("insert into public.iscrizioni (tipo, email, stato, origine, attivata_il) select 'lettera', lower(email), 'attiva', 'sito', now() from auth.users where id = $1 on conflict do nothing", [utente]);
  await sblocca(utente);
};
const stati = async (utente) => (await q('select public.leggi_sconti($1) as r', [utente]))[0].r.map((s) => s.stato);
const invia = async (utente, prezzi, { usa = true, rete = RETE, id = randomUUID(), email = 'x@example.com' } = {}) => {
  const items = Object.entries(prezzi).map(([slug, prezzo_eur], i) => ({ slug, numero: i + 1, titolo: slug.toUpperCase(), prezzo_eur }));
  return (await q('select public.invia_richiesta_con_sconti($1, $2, $3, $4::jsonb, null, null, $5, null, $6, $7) as r', [id, 'Nome', email, JSON.stringify(items), utente, rete, usa]))[0].r;
};
const offerte = async (richiesta) => Object.fromEntries((await q('select quadro, offerta_eur::float as n from public.offerte where richiesta_id = $1', [richiesta])).map((o) => [o.quadro, o.n]));
const rispondi = async (richiesta, quadro, risposta) => {
  const [{ id }] = await q('select id from public.offerte where richiesta_id = $1 and quadro = $2', [richiesta, quadro]);
  return (await q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4) as r', [randomUUID(), richiesta, JSON.stringify([{ offerta: id, risposta }]), 'Ok']))[0].r;
};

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
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    if (file === NUOVA) await account(VECCHIO, 'Vecchio');
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  await account(ANNA, 'Anna');
  await account(BRUNO, 'Bruno');
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('every account has its three codes, locked, also the ones from before', async () => {
  const righe = await q('select utente_id, tipo, codice, percento, sbloccato_il from public.sconti');
  assert.equal(righe.length, 9);
  assert.equal(new Set(righe.map((r) => r.codice)).size, 9);
  for (const id of [ANNA, VECCHIO]) assert.deepEqual(await stati(id), ['bloccato', 'bloccato', 'bloccato']);
  // The code is not told before it is unlocked.
  assert.ok((await q('select public.leggi_sconti($1) as r', [ANNA]))[0].r.every((s) => s.codice === null && s.percento === 5));
});

test('each one is unlocked by its own thing, once', async () => {
  await prova(async () => {
    assert.deepEqual((await sblocca(ANNA)).nuovi, []);
    await liste(ANNA, [...QUADRI.slice(0, 9), 'sconosciuto', 'q0'], ['uno']);
    assert.deepEqual((await sblocca(ANNA)).nuovi, []);
    // Fewer than ten on the site: all of them.
    assert.equal(await errore(async () => assert.deepEqual((await sblocca(ANNA, QUADRI.slice(0, 9))).nuovi, ['quadri'])), null);
    await liste(ANNA, QUADRI.slice(0, 10), ['due', 'uno', 'tolta']);
    assert.deepEqual((await sblocca(ANNA)).nuovi, ['diario', 'quadri']);
    assert.deepEqual((await sblocca(ANNA)).nuovi, []);
    // A page added later, and a list that shrinks, take nothing back.
    await liste(ANNA, [], []);
    assert.deepEqual(await stati(ANNA), ['libero', 'bloccato', 'libero']);
    await q("insert into public.iscrizioni (tipo, email, stato, origine, attivata_il) values ('lettera', 'anna@example.com', 'attiva', 'sito', now())");
    const { sconti, nuovi } = await sblocca(ANNA, QUADRI, [...PAGINE, 'tre']);
    assert.deepEqual(nuovi, ['newsletter']);
    assert.match(sconti[1].codice, /^MARINA-/);
    // Someone else's sign-up, an empty site and a closed account give nothing.
    assert.deepEqual((await sblocca(BRUNO, [], [])).nuovi, []);
    await q('update public.profili set chiuso_il = now() where id = $1', [BRUNO]);
    assert.equal(await errore(() => sblocca(BRUNO)), 'non_trovata');
  });
});

test('an email that is not confirmed neither unlocks the newsletter nor uses a discount', async () => {
  await prova(async () => {
    await tutti(ANNA);
    await q('update auth.users set email_confirmed_at = null where id = $1', [ANNA]);
    assert.equal((await invia(ANNA, { a: 100 })).sconto, null);
    await q("update public.sconti set sbloccato_il = null where utente_id = $1 and tipo = 'newsletter'", [ANNA]);
    assert.deepEqual((await sblocca(ANNA)).nuovi, []);
  });
});

test('15% on the most expensive painting only, as the cart foresees', async () => {
  await prova(async () => {
    await tutti(ANNA);
    const sconti = (await sblocca(ANNA)).sconti;
    const prezzi = { a: 100, b: 133.33, c: null };
    const r = await invia(ANNA, prezzi);
    assert.deepEqual(await offerte(r.richiesta), { a: 100, b: 113.33, c: null });
    const { slug, percento, sconto_eur, totale_eur } = scontoPrevisto(Object.entries(prezzi).map(([s, prezzo_eur]) => ({ slug: s, prezzo_eur })), sconti);
    assert.deepEqual({ slug, percento, sconto_eur, totale_eur }, { slug: r.sconto.quadro, percento: r.sconto.percento, sconto_eur: r.sconto.sconto_eur, totale_eur: r.sconto.totale_eur });
    assert.deepEqual([percento, sconto_eur], [15, 20]);
    assert.deepEqual(await stati(ANNA), ['impegnato', 'impegnato', 'impegnato']);
    // The amount Marina accepts is already the reduced one.
    assert.equal(Number((await rispondi(r.richiesta, 'b', 'accettata')).offerte.find((o) => o.quadro === 'b').importo_eur), 113.33);
  });
});

test('a request that gets another painting is worked out again; a retry changes nothing', async () => {
  await prova(async () => {
    await tutti(ANNA);
    const id = randomUUID();
    const r = await invia(ANNA, { a: 100 }, { id });
    assert.deepEqual(await offerte(r.richiesta), { a: 85 });
    assert.equal((await invia(ANNA, { a: 100 }, { id })).sconto, null);
    assert.deepEqual(await offerte(r.richiesta), { a: 85 });
    const s = await invia(ANNA, { b: 200 });
    assert.equal(s.richiesta, r.richiesta);
    assert.deepEqual(await offerte(r.richiesta), { a: 100, b: 170 });
    await invia(ANNA, { b: 200 });
    assert.deepEqual(await offerte(r.richiesta), { a: 100, b: 170 });
    await invia(ANNA, { c: 10 }, { usa: false });
    assert.deepEqual(await offerte(r.richiesta), { a: 100, b: 200, c: 10 });
    assert.deepEqual(await stati(ANNA), ['libero', 'libero', 'libero']);
  });
});

test('held while the request is open, given back by a decline or the time, spent by a sale', async () => {
  await prova(async () => {
    await tutti(ANNA);
    const r = await invia(ANNA, { a: 100 });
    await rispondi(r.richiesta, 'a', 'accettata');
    assert.equal((await invia(ANNA, { b: 100 })).sconto, null, 'held by the first');
    await q("update public.offerte set riservata_fino = now() - interval '1 day', pagabile_fino = now() - interval '1 day' where richiesta_id = $1", [r.richiesta]);
    assert.deepEqual(await stati(ANNA), ['libero', 'libero', 'libero']);
    await q("update public.purchase_requests set status = 'read'");
    const s = await invia(ANNA, { c: 100 });
    assert.equal(s.sconto.percento, 15);
    await rispondi(s.richiesta, 'c', 'rifiutata');
    assert.deepEqual(await stati(ANNA), ['libero', 'libero', 'libero']);
    const t = await invia(ANNA, { d: 100 });
    await rispondi(t.richiesta, 'd', 'accettata');
    await rispondi(t.richiesta, 'd', 'pagata');
    assert.deepEqual(await stati(ANNA), ['usato', 'usato', 'usato']);
    assert.equal((await invia(ANNA, { e: 100 })).sconto, null);
  });
});

test('one amount from the request to "Ho pagato": stored, accepted, declared and shown (0.9-T3)', async () => {
  await prova(async () => {
    await tutti(ANNA);
    const r = await invia(ANNA, { a: 133.33, b: 50 });
    const [{ id, offerta }] = await q('select id, offerta_eur::float as offerta from public.offerte where richiesta_id = $1 and quadro = $2', [r.richiesta, 'a']);
    const importo = Number((await rispondi(r.richiesta, 'a', 'accettata')).offerte.find((o) => o.quadro === 'a').importo_eur);
    const pagato = (await q("select public.dichiara_pagamento($1, 'acquisto', $2, 'iban', $3) as r", [ANNA, r.richiesta, [id]]))[0].r;
    await q('set local role service_role');
    const [{ totale }] = await q('select (prezzo_eur - sconto_eur)::float as totale from public.sconti_offerta where offerta_id = $1', [id]);
    await q('reset role');
    assert.deepEqual([offerta, importo, Number(pagato.importo_eur), totale], Array(4).fill(r.sconto.totale_eur));
    assert.equal(r.sconto.totale_eur, 113.33);
  });
});

test('a new account with the same email does not start again; another email in the request changes nothing', async () => {
  await prova(async () => {
    await tutti(ANNA);
    const r = await invia(ANNA, { a: 100 }, { email: 'bruno@example.com' });
    await tutti(BRUNO);
    assert.deepEqual(await stati(BRUNO), ['libero', 'libero', 'libero'], "Bruno's are not held by an email someone typed");
    await rispondi(r.richiesta, 'a', 'accettata');
    await rispondi(r.richiesta, 'a', 'pagata');
    await q('delete from public.profili where id = $1', [ANNA]);
    await q('delete from auth.users where id = $1', [ANNA]);
    const altra = randomUUID();
    await account(altra, 'Anna', 'Anna@Example.com');
    await tutti(altra);
    assert.deepEqual(await stati(altra), ['usato', 'usato', 'usato']);
    assert.equal((await invia(altra, { b: 100 })).sconto, null);
  });
});

test('only what is free is used, and nothing when signed out', async () => {
  await prova(async () => {
    await liste(ANNA, QUADRI, []);
    await sblocca(ANNA);
    const r = await invia(ANNA, { a: 100 });
    assert.deepEqual([r.sconto.percento, r.sconto.tipi], [5, ['quadri']]);
    await tutti(ANNA);
    await rispondi(r.richiesta, 'a', 'accettata');
    const s = await invia(ANNA, { b: 100 });
    assert.deepEqual([s.sconto.percento, s.sconto.tipi], [10, ['newsletter', 'diario']]);
    assert.equal((await invia(null, { c: 100 })).sconto, null);
    // A painting with no price, or asked for at another amount, is not discounted.
    await tutti(BRUNO);
    assert.equal((await invia(BRUNO, { d: null })).sconto, null);
  });
});

test('the same connection is a warning, for 90 days', async () => {
  await prova(async () => {
    await tutti(ANNA);
    await tutti(BRUNO);
    const a = await invia(ANNA, { a: 100 });
    const ids = async (r) => (await q('select id from public.offerte where richiesta_id = $1', [r.richiesta])).map((o) => o.id);
    const guarda = async (r) => (await q('select public.sconti_da_guardare($1) as id', [await ids(r)])).length;
    assert.equal(await guarda(a), 0);
    const b = await invia(BRUNO, { b: 100 });
    assert.equal(b.sconto.percento, 15, 'never a block');
    assert.equal(await guarda(b), 1);
    await q("update public.sconti_offerta set creato_il = now() - interval '91 days'");
    assert.equal((await q('select public.pulisci_connessioni() as n'))[0].n, 2);
    assert.equal(await guarda(b), 0);
  });
});

test('two requests at the same moment use the discounts once', async () => {
  const due = new pg.Client();
  await due.connect();
  try {
    await tutti(ANNA);
    await q('begin');
    const prima = await invia(ANNA, { a: 100 });
    await q('select public.applica_sconti($1, $2, null, true)', [prima.richiesta, ANNA]);
    const id = randomUUID();
    const altra = due.query('select public.invia_richiesta_con_sconti($1, $2, $3, $4::jsonb, null, null, $5) as r', [id, 'Anna', 'x@example.com', JSON.stringify([{ slug: 'b', numero: 1, titolo: 'B', prezzo_eur: 50 }]), ANNA]);
    await q('commit');
    await altra;
    assert.equal((await q('select 1 from public.sconti_offerta')).length, 1);
  } finally {
    await due.end();
    await q('delete from public.purchase_requests');
    await q('delete from public.preferenze');
    await q('delete from public.iscrizioni');
    await q('update public.sconti set sbloccato_il = null');
  }
});

test('the browser reaches nothing, the Worker only what it shows', async () => {
  const controllo = readFileSync(path.join(migrationsDir, '..', 'scripts', 'controlla-accessi.sql'), 'utf8');
  assert.deepEqual(await q(controllo), []);
  const puo = async (cosa) => (await q(`select ${cosa} as si`))[0].si;
  assert.equal(await puo("has_column_privilege('service_role', 'public.sconti_offerta', 'sconto_eur', 'select')"), true);
  assert.equal(await puo("has_column_privilege('service_role', 'public.sconti_offerta', 'connessione', 'select')"), false);
  assert.equal(await puo("has_table_privilege('service_role', 'public.sconti', 'select')"), false);
  assert.equal(await puo("has_function_privilege('service_role', 'public.applica_sconti(uuid, uuid, text, boolean)', 'execute')"), false);
});
