// 0.2-T16: proves the contact_messages migration's access model against a
// real Postgres, not just reads the SQL. Needs a throwaway Postgres (see
// `npm run test:db` / the `db-tests` CI job) — never point this at dev or
// prod, it drops and recreates the table.
//
// `anon`/`authenticated`/`service_role` are created here the way Supabase
// provisions them (NOLOGIN roles the API's connecting user switches into
// with SET ROLE); the admin connection plays that connecting user's part,
// since a superuser can SET ROLE to anything without an explicit grant.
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

let admin;

before(async () => {
  admin = new Client();
  await admin.connect();

  // Every migration is applied below, so every table they create is dropped first
  // (the db test files share one database and run one after the other).
  await svuota(admin);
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

  // Supabase's own baseline for a fresh project: anon/authenticated get
  // schema usage and default privileges on new public tables. Without
  // reproducing this, the migration's REVOKE would be tested against
  // nothing — the roles would already have no privileges either way.
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  await admin.query(
    'alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated',
  );

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
});

after(async () => {
  await admin.end();
});

// Runs `fn` with the connection switched to `role`, inside a transaction
// that's always rolled back afterwards — isolates every test from the
// others, including the ones that insert as service_role.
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

const validRow = {
  name: 'Mario',
  email: 'mario@example.com',
  message: 'Ciao, mi piacerebbe un ritratto.',
};

test('row level security is enabled and forced', async () => {
  const { rows } = await admin.query(
    `select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.contact_messages'::regclass`,
  );
  assert.equal(rows[0].relrowsecurity, true);
  assert.equal(rows[0].relforcerowsecurity, true);
});

test('has an index on created_at', async () => {
  const { rows } = await admin.query(
    `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'contact_messages'`,
  );
  assert.ok(rows.some((r) => /\(created_at\)/i.test(r.indexdef)), 'expected an index on created_at');
});

for (const role of ['anon', 'authenticated']) {
  test(`${role} cannot select`, async () => {
    await assert.rejects(
      asRole(role, () => admin.query('select * from public.contact_messages')),
      isPermissionDenied,
    );
  });

  test(`${role} cannot insert`, async () => {
    await assert.rejects(
      asRole(role, () =>
        admin.query('insert into public.contact_messages (name, email, message) values ($1,$2,$3)', [
          validRow.name,
          validRow.email,
          validRow.message,
        ]),
      ),
      isPermissionDenied,
    );
  });

  test(`${role} cannot update`, async () => {
    await assert.rejects(
      asRole(role, () => admin.query("update public.contact_messages set status = 'read'")),
      isPermissionDenied,
    );
  });

  test(`${role} cannot delete`, async () => {
    await assert.rejects(
      asRole(role, () => admin.query('delete from public.contact_messages')),
      isPermissionDenied,
    );
  });
}

test('service_role can insert and select', async () => {
  await asRole('service_role', async () => {
    await admin.query(
      'insert into public.contact_messages (name, email, message, page) values ($1,$2,$3,$4)',
      [validRow.name, validRow.email, validRow.message, '/'],
    );
    const { rows } = await admin.query('select * from public.contact_messages');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'new');
    assert.equal(rows[0].page, '/');
  });
});

test('rejects an empty name', async () => {
  await assert.rejects(
    asRole('service_role', () =>
      admin.query('insert into public.contact_messages (name, email, message) values ($1,$2,$3)', [
        '',
        validRow.email,
        validRow.message,
      ]),
    ),
    isCheckViolation,
  );
});

test('rejects an oversized message', async () => {
  const tooLong = 'x'.repeat(4001);
  await assert.rejects(
    asRole('service_role', () =>
      admin.query('insert into public.contact_messages (name, email, message) values ($1,$2,$3)', [
        validRow.name,
        validRow.email,
        tooLong,
      ]),
    ),
    isCheckViolation,
  );
});

test('rejects a malformed email', async () => {
  await assert.rejects(
    asRole('service_role', () =>
      admin.query('insert into public.contact_messages (name, email, message) values ($1,$2,$3)', [
        validRow.name,
        'not-an-email',
        validRow.message,
      ]),
    ),
    isCheckViolation,
  );
});

test('rejects an unknown status', async () => {
  await assert.rejects(
    asRole('service_role', () =>
      admin.query('insert into public.contact_messages (name, email, message, status) values ($1,$2,$3,$4)', [
        validRow.name,
        validRow.email,
        validRow.message,
        'bogus',
      ]),
    ),
    isCheckViolation,
  );
});

// 0.6-T7 (D211): the id made in the browser, so a retry is stored once.
const ID_BROWSER = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';

const conId = (id, suffisso = 'on conflict (id_browser) do nothing') =>
  admin.query(
    `insert into public.contact_messages (name, email, message, id_browser) values ($1,$2,$3,$4) ${suffisso}`,
    [validRow.name, validRow.email, validRow.message, id],
  );

test('id_browser: service_role stores a request once, however often it is sent', async () => {
  await asRole('service_role', async () => {
    assert.equal((await conId(ID_BROWSER)).rowCount, 1);
    assert.equal((await conId(ID_BROWSER)).rowCount, 0);
    const { rows } = await admin.query('select id_browser from public.contact_messages');
    assert.deepEqual(rows, [{ id_browser: ID_BROWSER }]);
  });
});

test('id_browser: a second insert without "on conflict" is refused as a duplicate', async () => {
  await assert.rejects(
    asRole('service_role', async () => {
      await conId(ID_BROWSER);
      await conId(ID_BROWSER, '');
    }),
    (err) => err.code === '23505',
  );
});

test('id_browser: several requests without one are allowed', async () => {
  await asRole('service_role', async () => {
    assert.equal((await conId(null)).rowCount, 1);
    assert.equal((await conId(null)).rowCount, 1);
    const { rows } = await admin.query('select count(*)::int as n from public.contact_messages where id_browser is null');
    assert.equal(rows[0].n, 2);
  });
});

test('id_browser: service_role cannot change it', async () => {
  await assert.rejects(
    asRole('service_role', async () => {
      await conId(ID_BROWSER);
      await admin.query('update public.contact_messages set id_browser = $1', ['6a1f9b63-8d2c-4e1f-8b40-3c7d5e9f2a01']);
    }),
    isPermissionDenied,
  );
});

for (const role of ['anon', 'authenticated']) {
  test(`id_browser: ${role} can neither read nor write it`, async () => {
    await assert.rejects(asRole(role, () => admin.query('select id_browser from public.contact_messages')), isPermissionDenied);
    await assert.rejects(asRole(role, () => conId(ID_BROWSER)), isPermissionDenied);
    await assert.rejects(asRole(role, () => admin.query('update public.contact_messages set id_browser = null')), isPermissionDenied);
  });
}
