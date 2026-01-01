// 0.9.1-T6 (D390): where the buyer lives, stored with the purchase request. Same
// throwaway database as the other files: never point it at dev or prod.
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
const LIONE = { paese: 'FR', citta: 'Lione' };
const RUE = { destinatario: 'Anna', via: 'Rue A 1', cap: '69001', citta: 'Lione', provincia: null, paese: 'FR', telefono: null, note: null };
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
async function rifiutata(sql, dati) {
  await admin.query('savepoint s');
  await assert.rejects(q(sql, dati), sql);
  await admin.query('rollback to savepoint s');
}
const manda = async (luogo, { slug = 'a', utente = ANNA, id = randomUUID(), precedente = null } = {}) =>
  (await q("select public.invia_richiesta_dove($1, 'Anna', 'anna@example.com', $2::jsonb, null, null, $3, $4, null, true, $5::jsonb) as r", [id, JSON.stringify([{ slug, numero: 1, titolo: slug, prezzo_eur: 100 }]), utente, precedente, luogo && JSON.stringify(luogo)]))[0].r;
const luogo = async () => (await q('select paese, citta from public.purchase_requests'))[0];
const indirizzi = () => q('select via, cap, utente_id from public.indirizzi');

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
  await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [ANNA, 'anna@example.com']);
  await q("insert into public.profili (id, nome) values ($1, 'Anna')", [ANNA]);
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('country and town are on the request; the whole address only when it is given', async () => {
  await prova(async () => {
    const r = await manda(LIONE);
    assert.deepEqual([r.gia, r.aggiornata], [false, false]);
    assert.deepEqual(await luogo(), LIONE);
    assert.deepEqual(await indirizzi(), []);
    // Joined to the same request, which Marina has not opened.
    assert.equal((await manda({ ...LIONE, indirizzo: RUE }, { slug: 'b' })).aggiornata, true);
    assert.deepEqual(await indirizzi(), [{ via: 'Rue A 1', cap: '69001', utente_id: ANNA }]);
    await manda({ paese: 'FR', citta: 'lione' }, { slug: 'c' });
    assert.equal((await indirizzi()).length, 1, 'the same place keeps the address');
    await manda({ paese: 'DE', citta: 'Bonn' }, { slug: 'd' });
    assert.deepEqual([await luogo(), await indirizzi()], [{ paese: 'DE', citta: 'Bonn' }, []], 'another place does not');
  });
});

test('a repeated send changes nothing, and a request from before has no place', async () => {
  await prova(async () => {
    const id = randomUUID();
    await manda(null, { id });
    assert.deepEqual(await luogo(), { paese: null, citta: null });
    assert.equal((await manda(LIONE, { id })).gia, true);
    assert.deepEqual(await luogo(), { paese: null, citta: null });
  });
});

test('the place is whole or missing; only abroad can a postcode be missing', async () => {
  await prova(async () => {
    await manda({ ...LIONE, indirizzo: { ...RUE, cap: null } });
    assert.equal((await indirizzi())[0].cap, null);
    for (const sql of ["update public.purchase_requests set paese = null", "update public.purchase_requests set paese = 'Francia'", "update public.purchase_requests set citta = ''", "update public.indirizzi set paese = 'IT', provincia = 'RM'"]) await rifiutata(sql);
  });
});

test("a guest's address follows the request into the account", async () => {
  await prova(async () => {
    const r = await manda({ ...LIONE, indirizzo: RUE }, { utente: null });
    assert.equal((await indirizzi())[0].utente_id, null);
    await q('update public.purchase_requests set utente_id = $1 where id = $2', [ANNA, r.richiesta]);
    assert.equal((await indirizzi())[0].utente_id, ANNA);
    await q('delete from auth.users where id = $1', [ANNA]);
    assert.deepEqual(await indirizzi(), [], 'and goes with it');
  });
});

test('the address waits for the answer, and goes 30 days later when nothing is bought', async () => {
  await prova(async () => {
    await manda({ ...LIONE, indirizzo: RUE });
    await q("update public.indirizzi set aggiornato_il = now() - interval '40 days'");
    const pulisci = async () => (await q('select public.pulisci_indirizzi() as n'))[0].n;
    assert.equal(await pulisci(), 0);
    await q("update public.offerte set stato = 'rifiutata'");
    assert.equal(await pulisci(), 1);
  });
});

test('only the Worker can send', async () => {
  for (const ruolo of ['anon', 'authenticated']) {
    await prova(async () => {
      await admin.query(`set local role ${ruolo}`);
      await rifiutata("select public.invia_richiesta_dove(gen_random_uuid(), 'A', 'a@b.it', '[]')");
    });
  }
  await prova(async () => {
    await admin.query('set local role service_role');
    assert.equal((await manda(LIONE)).gia, false);
  });
});
