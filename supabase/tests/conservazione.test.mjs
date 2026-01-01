// 0.9-T6 (D369, ADR-020): how long messages, requests, sales and photos are kept,
// against a real Postgres. Throwaway database: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
let admin;
const q = async (sql, dati) => (await admin.query(sql, dati)).rows;
const pulisci = async (prova = false) => (await q('select public.pulisci_richieste($1) as r', [prova]))[0].r;
const quante = async (tabella) => Number((await q(`select count(*) from public.${tabella}`))[0].count);

const messaggio = async (eta) => (await q("insert into public.contact_messages (name, email, message, created_at) values ('Mario', 'm@example.com', 'Ciao', now() - $1::interval) returning id", [eta]))[0].id;
/** One request with one painting (a trigger writes its offer), made `eta` ago; `pagata` ago it was sold. */
async function acquisto(slug, eta, { pagata = null, aperta = false } = {}) {
  const [{ id }] = await q("insert into public.purchase_requests (name, email, items, created_at) values ('Mario', 'm@example.com', $1::jsonb, now() - $2::interval) returning id", [JSON.stringify([{ slug, numero: 1, titolo: 'Titolo', prezzo_eur: 100 }]), eta]);
  const stato = pagata ? 'pagata' : aperta ? 'accettata' : 'inviata';
  await admin.query(
    `update public.offerte set stato = $2, pagata_il = now() - $3::interval, importo_eur = 100, risposta_il = now() - $4::interval,
       riservata_fino = now() - $4::interval, pagabile_fino = case when $5 then now() + interval '1 day' end where richiesta_id = $1`,
    [id, stato, pagata, stato === 'inviata' ? null : eta, aperta],
  );
  return id;
}
async function commissione(eta, { pagata = null } = {}) {
  const foto = `2025-01/${randomUUID()}`;
  const [{ id }] = await q(
    `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path, anteprima_path, created_at, stato, pagata_il)
     values ('Mario', 'm@example.com', '{}', 'acrilico', 100, '{}', 'ritiro', $1, $2, now() - $3::interval, $4, now() - $5::interval) returning id`,
    [`${foto}.jpg`, `${foto}-anteprima.jpg`, eta, pagata ? 'pagata' : 'inviata', pagata],
  );
  return { id, foto };
}

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    if ((await q('select 1 from pg_roles where rolname = $1', [ruolo])).length === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('messages and requests without a sale go after a year, the rest stays', () => prova(async () => {
  await messaggio('13 months');
  const recente = await messaggio('11 months');
  const risposto = await messaggio('13 months');
  await admin.query("insert into public.risposte (messaggio_id, tipo, testo, creato_il) values ($1, 'messaggio', 'Ciao', now() - interval '2 months')", [risposto]);
  await acquisto('vecchio', '13 months');
  const nuovo = await acquisto('nuovo', '11 months');
  const aperto = await acquisto('aperto', '13 months', { aperta: true });

  const attesi = { messaggi: 1, acquisti: 1, commissioni: 0, foto: 0 };
  assert.deepEqual(await pulisci(true), attesi);
  assert.equal(await quante('contact_messages'), 3, 'a trial deletes nothing');
  assert.deepEqual(await pulisci(), attesi);
  assert.deepEqual((await q('select id from public.contact_messages')).map((r) => r.id).sort(), [recente, risposto].sort());
  assert.deepEqual((await q('select id from public.purchase_requests')).map((r) => r.id).sort(), [nuovo, aperto].sort());
  assert.equal(await quante('offerte'), 2);
  assert.deepEqual(await pulisci(), { messaggi: 0, acquisti: 0, commissioni: 0, foto: 0 });
}));

test('a sale stays ten years', () => prova(async () => {
  const id = await acquisto('venduto', '9 years 11 months', { pagata: '9 years 10 months' });
  await acquisto('antico', '11 years', { pagata: '10 years 1 day' });
  assert.equal((await pulisci()).acquisti, 1);
  assert.deepEqual((await q('select id from public.purchase_requests')).map((r) => r.id), [id]);
}));

test('the photos of a commission go after a year, also when it was sold', () => prova(async () => {
  const venduta = await commissione('14 months', { pagata: '13 months' });
  const persa = await commissione('13 months');
  await commissione('14 months', { pagata: '2 months' });
  assert.deepEqual(await pulisci(), { messaggi: 0, acquisti: 0, commissioni: 1, foto: 2 });
  assert.deepEqual((await q('select foto_path, anteprima_path from public.commission_requests where id = $1', [venduta.id]))[0], { foto_path: null, anteprima_path: null });
  assert.equal(await quante('commission_requests'), 2);

  await admin.query('set local role service_role');
  const via = (await q('select public.prendi_foto_da_togliere() as p')).map((r) => r.p);
  assert.deepEqual(via.sort(), [venduta, persa].flatMap(({ foto }) => [`${foto}.jpg`, `${foto}-anteprima.jpg`]).sort());
  await admin.query('select public.segna_foto_tolte($1)', [via]);
  assert.equal((await q('select public.prendi_foto_da_togliere() as p')).length, 0);
}));

test('nobody but the owner can start the deletion', () => prova(async () => {
  await admin.query('set local role service_role');
  await assert.rejects(pulisci(true), /permission denied/);
}));
