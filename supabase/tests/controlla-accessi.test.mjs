// 0.6-T9: `supabase/scripts/controlla-accessi.sql`, which the migrations
// workflow runs on dev and prod, passes on the migrations as they are and names
// each fault put in on purpose. Same throwaway Postgres as the other files.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');
const sql = readFileSync(path.join(here, '..', 'scripts', 'controlla-accessi.sql'), 'utf8');

let admin;

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  // Supabase's defaults on new tables: everything to all three roles.
  await admin.query('alter default privileges in schema public grant all on tables to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
});

after(async () => {
  await admin.query('alter default privileges in schema public revoke all on tables from anon, authenticated, service_role');
  await admin.end();
});

const problemi = async () => (await admin.query(sql)).rows.map((r) => r.problema);

test('the migrations leave nothing to the browser keys, and no role or delete right to the Worker', async () => {
  assert.deepEqual(await problemi(), []);
});

for (const [guasto, atteso] of [
  ['grant select on public.profili to anon', 'anon can SELECT public.profili'],
  ['grant select (email) on public.contact_messages to authenticated', 'authenticated can SELECT public.contact_messages'],
  ['grant update (ruolo) on public.profili to service_role', 'service_role can UPDATE public.profili.ruolo'],
  ['grant delete on public.preferenze to service_role', 'service_role can DELETE public.preferenze'],
  ['alter table public.preferenze no force row level security', 'row level security is not enabled and forced on public.preferenze'],
  ['create policy aperta on public.profili for select using (true)', 'a policy exists on public.profili: aperta'],
  ['grant update (stato) on public.offerte to service_role', 'service_role can UPDATE public.offerte.stato'],
  ['grant update on public.commission_requests to service_role', 'service_role can UPDATE public.commission_requests.stato'],
  ['grant execute on function public.rispondi_testo to authenticated', 'authenticated can run public.rispondi_testo'],
  ["create function public.nuova_funzione() returns int language sql as 'select 1'", 'anon can run public.nuova_funzione'],
  ['create table public.nuova (id int)', 'anon can SELECT public.nuova'],
]) {
  test(`names the fault: ${guasto}`, async () => {
    await admin.query('begin');
    try {
      await admin.query(guasto);
      assert.ok((await problemi()).includes(atteso), JSON.stringify(await problemi()));
    } finally {
      await admin.query('rollback');
    }
  });
}
