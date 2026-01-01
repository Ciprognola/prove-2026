// 0.6-T5: proves the profili migration's access model and CHECK constraints
// against a real Postgres. Needs a throwaway Postgres (see `npm run test:db` /
// the `db-tests` CI job) — never point this at dev or prod, it drops and
// recreates the tables.
//
// Same harness as commission-requests.test.mjs, with one addition: like
// Supabase, the default privileges here also grant service_role everything on
// new tables, so the test proves the migration takes `ruolo` back.
//
// 0.6-T6: a minimal stand-in `auth.users (id, email)` is created before the
// migrations, so the guarded foreign key exists here and deleting a user shows
// the cascades (profile, preferences, request links) and the purge script
// (`supabase/scripts/elimina-account-chiusi.sql`). The `auth` schema is dropped
// in `after()`, so the other test files still run without it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const { Client } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');
const purgeSql = readFileSync(path.join(here, '..', 'scripts', 'elimina-account-chiusi.sql'), 'utf8');

const ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

let admin;

before(async () => {
  admin = new Client();
  await admin.connect();

  await svuota(admin);
  await admin.query('drop schema if exists auth cascade');
  await admin.query('create schema auth');
  await admin.query('create table auth.users (id uuid primary key, email text)');
  await admin.query(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin noinherit;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin noinherit;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin noinherit bypassrls;
      end if;
    end $$;
  `);

  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  await admin.query(
    'alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role',
  );

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  await admin.query('insert into auth.users (id, email) values ($1, $2)', [ID, 'maria@example.com']);

  // Back to the other test files' defaults, whatever order they run in.
  await admin.query(
    'alter default privileges in schema public revoke select, insert, update, delete on tables from service_role',
  );
});

after(async () => {
  await admin.query('drop schema if exists auth cascade');
  await admin.end();
});

async function asRole(role, fn) {
  await admin.query('begin');
  try {
    await admin.query(`set local role ${role}`);
    return await fn();
  } finally {
    await admin.query('rollback');
  }
}

function isPermissionDenied(err) {
  return err.code === '42501';
}

function isCheckViolation(err) {
  return err.code === '23514';
}

const insertSql = 'insert into public.profili (id, nome) values ($1, $2)';

test('row level security is enabled and forced', async () => {
  const { rows } = await admin.query(
    `select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.profili'::regclass`,
  );
  assert.equal(rows[0].relrowsecurity, true);
  assert.equal(rows[0].relforcerowsecurity, true);
});

for (const role of ['anon', 'authenticated']) {
  test(`${role} cannot select`, async () => {
    await assert.rejects(asRole(role, () => admin.query('select * from public.profili')), isPermissionDenied);
  });

  test(`${role} cannot insert`, async () => {
    await assert.rejects(asRole(role, () => admin.query(insertSql, [ID, 'Maria'])), isPermissionDenied);
  });

  test(`${role} cannot update`, async () => {
    await assert.rejects(asRole(role, () => admin.query("update public.profili set nome = 'X'")), isPermissionDenied);
  });
}

test('service_role inserts (id, nome) and gets ruolo utente', async () => {
  await asRole('service_role', async () => {
    await admin.query(insertSql, [ID, 'Maria']);
    const { rows } = await admin.query('select nome, ruolo, creato_il from public.profili where id = $1', [ID]);
    assert.equal(rows[0].nome, 'Maria');
    assert.equal(rows[0].ruolo, 'utente');
    assert.ok(rows[0].creato_il instanceof Date);
  });
});

test('service_role updates nome', async () => {
  await asRole('service_role', async () => {
    await admin.query(insertSql, [ID, 'Maria']);
    await admin.query("update public.profili set nome = 'Maria Rossi' where id = $1", [ID]);
    const { rows } = await admin.query('select nome from public.profili where id = $1', [ID]);
    assert.equal(rows[0].nome, 'Maria Rossi');
  });
});

test('service_role cannot insert ruolo', async () => {
  await assert.rejects(
    asRole('service_role', () => admin.query("insert into public.profili (id, nome, ruolo) values ($1, 'Maria', 'artista')", [ID])),
    isPermissionDenied,
  );
});

test('service_role cannot update ruolo', async () => {
  await admin.query(insertSql, [ID, 'Maria']);
  try {
    await assert.rejects(
      asRole('service_role', () => admin.query("update public.profili set ruolo = 'artista' where id = $1", [ID])),
      isPermissionDenied,
    );
  } finally {
    await admin.query('delete from public.profili');
  }
});

test('service_role cannot delete', async () => {
  await assert.rejects(asRole('service_role', () => admin.query('delete from public.profili')), isPermissionDenied);
});

test('the owner changes ruolo', async () => {
  await admin.query('begin');
  try {
    await admin.query(insertSql, [ID, 'Maria']);
    await admin.query("update public.profili set ruolo = 'artista' where id = $1", [ID]);
    const { rows } = await admin.query('select ruolo from public.profili where id = $1', [ID]);
    assert.equal(rows[0].ruolo, 'artista');
  } finally {
    await admin.query('rollback');
  }
});

for (const [label, sql, params] of [
  ['an unknown ruolo', "insert into public.profili (id, nome, ruolo) values ($1, 'Maria', 'admin')", [ID]],
  ['an empty nome', insertSql, [ID, '']],
  ['a 101-character nome', insertSql, [ID, 'a'.repeat(101)]],
]) {
  test(`rejects ${label}`, async () => {
    await admin.query('begin');
    try {
      await assert.rejects(admin.query(sql, params), isCheckViolation);
    } finally {
      await admin.query('rollback');
    }
  });
}

// ---- 0.6-T6: closing, preferences, request links, deletion and purge ----

const ALTRO = '1c2d3e4f-5061-4b7c-9d8e-0f1a2b3c4d5e';
const TERZO = '2d3e4f50-6172-4c8d-ae9f-1a2b3c4d5e6f';

const richiesteSql = {
  contact_messages: "insert into public.contact_messages (name, email, message) values ('Maria', 'maria@example.com', 'Ciao') returning id",
  purchase_requests: `insert into public.purchase_requests (name, email, items) values ('Maria', 'maria@example.com', '[{"slug":"maiko","titolo":"Maiko"}]') returning id`,
  commission_requests: `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path)
    values ('Maria', 'maria@example.com', '{}', 'olio', 150, '{}', 'ritiro', '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.jpg') returning id`,
};

/** Runs `fn` as the owner inside a transaction that is always rolled back. */
async function inTransaction(fn) {
  await admin.query('begin');
  try {
    return await fn();
  } finally {
    await admin.query('rollback');
  }
}

/** Like asRole, inside an already open transaction, back to the owner after. */
async function comeRuolo(role, fn) {
  await admin.query(`set local role ${role}`);
  try {
    return await fn();
  } finally {
    await admin.query('reset role');
  }
}

/** True when the statement fails with `code`; rolled back to a savepoint so the transaction goes on. */
async function fallisce(sql, params, code) {
  await admin.query('savepoint prova');
  try {
    await admin.query(sql, params);
    return false;
  } catch (err) {
    return err.code === code;
  } finally {
    await admin.query('rollback to savepoint prova');
  }
}

test('preferenze: row level security is enabled and forced', async () => {
  const { rows } = await admin.query(
    `select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.preferenze'::regclass`,
  );
  assert.deepEqual(rows[0], { relrowsecurity: true, relforcerowsecurity: true });
});

for (const role of ['anon', 'authenticated']) {
  for (const [label, sql] of [
    ['select', 'select * from public.preferenze'],
    ['insert', `insert into public.preferenze (id) values ('${ID}')`],
    ['update', "update public.preferenze set piace = '[]'"],
    ['delete', 'delete from public.preferenze'],
  ]) {
    test(`${role} cannot ${label} preferenze`, async () => {
      await assert.rejects(asRole(role, () => admin.query(sql)), isPermissionDenied);
    });
  }
}

test('service_role sets and clears chiuso_il, and still cannot touch ruolo', async () => {
  await inTransaction(async () => {
    await admin.query(insertSql, [ID, 'Maria']);
    await comeRuolo('service_role', async () => {
      await admin.query('update public.profili set chiuso_il = now() where id = $1', [ID]);
      assert.ok((await admin.query('select chiuso_il from public.profili where id = $1', [ID])).rows[0].chiuso_il instanceof Date);
      await admin.query('update public.profili set chiuso_il = null where id = $1', [ID]);
      assert.equal((await admin.query('select chiuso_il from public.profili where id = $1', [ID])).rows[0].chiuso_il, null);
      assert.ok(await fallisce("update public.profili set ruolo = 'gestore' where id = $1", [ID], '42501'));
    });
  });
});

test('service_role writes the four preferenze columns and upserts; it cannot delete preferenze or profili', async () => {
  await inTransaction(async () => {
    await admin.query(insertSql, [ID, 'Maria']);
    await comeRuolo('service_role', async () => {
      await admin.query(
        `insert into public.preferenze (id, piace, carrello, visti, aiuto_muro) values ($1, '["maiko"]', '["maiko"]', '["maiko","lago-di-braies"]', true)`,
        [ID],
      );
      await admin.query(
        `insert into public.preferenze (id, piace, carrello, visti, aiuto_muro, aggiornato_il) values ($1, '["neve-a-londra"]', '[]', '[]', false, now())
         on conflict (id) do update set piace = excluded.piace, carrello = excluded.carrello, visti = excluded.visti,
           aiuto_muro = excluded.aiuto_muro, aggiornato_il = excluded.aggiornato_il`,
        [ID],
      );
      const { rows } = await admin.query('select piace, carrello, visti, aiuto_muro from public.preferenze where id = $1', [ID]);
      assert.deepEqual(rows[0], { piace: ['neve-a-londra'], carrello: [], visti: [], aiuto_muro: false });
      assert.ok(await fallisce('update public.preferenze set id = $2 where id = $1', [ID, ALTRO], '42501'));
      assert.ok(await fallisce('delete from public.preferenze', [], '42501'));
      assert.ok(await fallisce('delete from public.profili', [], '42501'));
    });
  });
});

// This is why the Worker never uses PostgREST's `merge-duplicates` upsert on a table
// with column grants: PostgREST builds `do update set` from every payload column,
// the conflict key included, and service_role has no update(id) (PostgREST #2446).
test('service_role: the statement of a merge-duplicates upsert is refused (42501)', async () => {
  await inTransaction(async () => {
    await admin.query(insertSql, [ID, 'Maria']);
    await comeRuolo('service_role', async () => {
      assert.ok(
        await fallisce(
          `insert into public.preferenze (id, piace, carrello, visti, aiuto_muro, aggiornato_il) values ($1, '["maiko"]', '[]', '[]', false, now())
           on conflict (id) do update set id = excluded.id, piace = excluded.piace, carrello = excluded.carrello, visti = excluded.visti,
             aiuto_muro = excluded.aiuto_muro, aggiornato_il = excluded.aggiornato_il`,
          [ID],
          '42501',
        ),
      );
    });
  });
});

test('service_role: insert … on conflict do nothing (twice), then update the four columns, leaves one row with the new values', async () => {
  await inTransaction(async () => {
    await admin.query(insertSql, [ID, 'Maria']);
    await comeRuolo('service_role', async () => {
      for (let i = 0; i < 2; i += 1) {
        await admin.query('insert into public.preferenze (id) values ($1) on conflict (id) do nothing', [ID]);
      }
      await admin.query(
        `update public.preferenze set piace = '["maiko"]', carrello = '["maiko"]', visti = '["maiko","lago-di-braies"]', aiuto_muro = true, aggiornato_il = now() where id = $1`,
        [ID],
      );
      const { rows } = await admin.query('select piace, carrello, visti, aiuto_muro from public.preferenze');
      assert.deepEqual(rows, [{ piace: ['maiko'], carrello: ['maiko'], visti: ['maiko', 'lago-di-braies'], aiuto_muro: true }]);
    });
  });
});

for (const [label, column, value] of [
  ['a non-array piace', 'piace', '{"maiko":true}'],
  ['a non-array carrello', 'carrello', '"maiko"'],
  ['a non-array visti', 'visti', '3'],
  ['a piace over 64 KiB', 'piace', JSON.stringify(Array.from({ length: 5000 }, (_, i) => `quadro-numero-${i}`))],
]) {
  test(`preferenze rejects ${label}`, async () => {
    await inTransaction(async () => {
      await admin.query(insertSql, [ID, 'Maria']);
      assert.ok(await fallisce(`insert into public.preferenze (id, ${column}) values ($1, $2::jsonb)`, [ID, value], '23514'));
    });
  });
}

for (const table of Object.keys(richiesteSql)) {
  test(`service_role sets utente_id and status on ${table}, and no other column`, async () => {
    await inTransaction(async () => {
      await admin.query(insertSql, [ID, 'Maria']);
      await comeRuolo('service_role', async () => {
        const { rows } = await admin.query(richiesteSql[table]);
        const id = rows[0].id;
        await admin.query(`update public.${table} set utente_id = $1 where id = $2 and utente_id is null and lower(email) = lower($3)`, [
          ID,
          id,
          'MARIA@example.com',
        ]);
        assert.equal((await admin.query(`select utente_id from public.${table} where id = $1`, [id])).rows[0].utente_id, ID);
        assert.ok(await fallisce(`update public.${table} set email = 'altro@example.com' where id = $1`, [id], '42501'));
        // 0.7-T1: the inbox marks a request read, answered or archived.
        await admin.query(`update public.${table} set status = 'read' where id = $1`, [id]);
        assert.ok(await fallisce(`update public.${table} set name = 'Altro' where id = $1`, [id], '42501'));
        assert.ok(await fallisce(`delete from public.${table} where id = $1`, [id], '42501'));
      });
    });
  });
}

test('deleting the auth user removes its profile and preferences and unlinks its requests, which keep their content', async () => {
  await inTransaction(async () => {
    await admin.query('insert into auth.users (id, email) values ($1, $2)', [ALTRO, 'giulia@example.com']);
    await admin.query(insertSql, [ALTRO, 'Giulia']);
    await admin.query(`insert into public.preferenze (id, piace) values ($1, '["maiko"]')`, [ALTRO]);
    const ids = {};
    for (const [table, sql] of Object.entries(richiesteSql)) {
      ids[table] = (await admin.query(sql)).rows[0].id;
      await admin.query(`update public.${table} set utente_id = $1 where id = $2`, [ALTRO, ids[table]]);
    }

    await admin.query('delete from auth.users where id = $1', [ALTRO]);

    assert.equal((await admin.query('select 1 from public.profili where id = $1', [ALTRO])).rowCount, 0);
    assert.equal((await admin.query('select 1 from public.preferenze where id = $1', [ALTRO])).rowCount, 0);
    for (const [table, id] of Object.entries(ids)) {
      const { rows } = await admin.query(`select utente_id, name, email from public.${table} where id = $1`, [id]);
      assert.deepEqual(rows[0], { utente_id: null, name: 'Maria', email: 'maria@example.com' });
    }
  });
});

test('the purge script deletes only accounts closed more than 30 days ago and prints the count', async () => {
  await inTransaction(async () => {
    await admin.query('insert into auth.users (id, email) values ($1, $2), ($3, $4)', [ALTRO, 'giulia@example.com', TERZO, 'luca@example.com']);
    await admin.query(insertSql, [ALTRO, 'Giulia']);
    await admin.query(insertSql, [TERZO, 'Luca']);
    await admin.query(insertSql, [ID, 'Maria']);
    await admin.query("update public.profili set chiuso_il = now() - interval '31 days' where id = $1", [ALTRO]);
    await admin.query("update public.profili set chiuso_il = now() - interval '29 days' where id = $1", [TERZO]);
    await admin.query('insert into public.preferenze (id) values ($1)', [ALTRO]);
    const richiesta = (await admin.query(richiesteSql.contact_messages)).rows[0].id;
    await admin.query('update public.contact_messages set utente_id = $1 where id = $2', [ALTRO, richiesta]);

    const { rows } = await admin.query(purgeSql);
    assert.equal(Number(rows[0].eliminati), 1);

    const restanti = (await admin.query('select id from auth.users')).rows.map((r) => r.id);
    assert.deepEqual(restanti.sort(), [ID, TERZO].sort());
    assert.equal((await admin.query('select 1 from public.profili where id = $1', [ALTRO])).rowCount, 0);
    assert.equal((await admin.query('select 1 from public.preferenze where id = $1', [ALTRO])).rowCount, 0);
    assert.equal((await admin.query('select utente_id from public.contact_messages where id = $1', [richiesta])).rows[0].utente_id, null);
    assert.equal(Number((await admin.query(purgeSql)).rows[0].eliminati), 0);
  });
});
