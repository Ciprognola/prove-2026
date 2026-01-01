// 0.9-T16 (D375): the discounts a guest earned, in the account made with their email.
// Same throwaway database as the other files: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const qui = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(qui, '..', 'migrations');
const QUADRI = Array.from({ length: 12 }, (_, i) => `q${i}`);
const PAGINE = ['uno', 'due'];
let admin;
const q = async (sql, valori) => (await admin.query(sql, valori)).rows;
const uno = async (sql, valori) => Object.values((await q(sql, valori))[0])[0];

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}
const registra = (email) => q('select public.registra_ospite($1, null)', [email]);
const posto = (email) => uno('select public.posto_sconto_ospite($1)', [email]);
async function account(email) {
  const id = randomUUID();
  await q("insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values ($1, $2, now(), '{\"password_provvisoria\": \"x\"}')", [id, email]);
  return id;
}
const sblocca = (id, visti, diario) => uno('select public.sblocca_sconti_ospite($1, $2, $3, $4, $5, $6)', [id, 'lia', JSON.stringify(visti), JSON.stringify(diario), QUADRI, PAGINE]);

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb not null default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz)");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('the new account has what the guest saw and its discounts, before anyone signs in', async () => {
  await prova(async () => {
    const lia = await account('lia@example.com');
    const { sconti, nuovi } = await sblocca(lia, ['q1'], PAGINE);
    assert.deepEqual([nuovi, sconti.map((s) => s.stato)], [['diario'], ['bloccato', 'bloccato', 'libero']]);
    assert.match(sconti[2].codice, /^MARINA-/);
    assert.deepEqual(await q('select visti, diario from public.preferenze where id = $1', [lia]), [{ visti: ['q1'], diario: PAGINE }]);
    // At the first sign-in the site asks again: nothing is unlocked twice.
    assert.deepEqual((await uno('select public.sblocca_sconti($1, $2, $3)', [lia, QUADRI, PAGINE])).nuovi, []);
  });
});

test('at most 30 a day, and a place only for a guest profile', async () => {
  await prova(async () => {
    assert.equal(await posto('nessuno@example.com'), false);
    for (let n = 0; n < 30; n += 1) {
      await registra(`g${n}@example.com`);
      assert.equal(await posto(` G${n}@example.com `), true);
    }
    await registra('ultima@example.com');
    assert.equal(await posto('ultima@example.com'), false);
    await q("update public.profili_ospite set sconto_il = now() - interval '25 hours' where email = 'g0@example.com'");
    assert.equal(await posto('ultima@example.com'), true);
  });
});

test('an account nobody opened goes after 30 days and its reminder, with its discounts', async () => {
  await prova(async () => {
    await registra('lia@example.com');
    const lia = await account('lia@example.com');
    await sblocca(lia, [], PAGINE);
    await q("update public.profili_ospite set ultima_offerta_il = now() - interval '31 days', promemoria_il = now() - interval '8 days'");
    await q(readFileSync(path.join(qui, '..', 'scripts', 'elimina-ospiti-scaduti.sql'), 'utf8'));
    assert.equal(await uno('select count(*)::int from public.sconti where utente_id = $1', [lia]), 0);
  });
});

test('only the Worker can call them', async () => {
  for (const f of ['public.posto_sconto_ospite(text)', 'public.sblocca_sconti_ospite(uuid, text, jsonb, jsonb, text[], text[])']) {
    for (const [ruolo, si] of [['anon', false], ['authenticated', false], ['service_role', true]]) {
      assert.equal(await uno('select has_function_privilege($1, $2, $3)', [ruolo, f, 'execute']), si, `${ruolo} ${f}`);
    }
  }
});
