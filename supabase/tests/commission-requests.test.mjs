// 0.5-T4: proves the commission_requests migration's access model and CHECK
// constraints against a real Postgres, not just reads the SQL. Needs a
// throwaway Postgres (see `npm run test:db` / the `db-tests` CI job) — never
// point this at dev or prod, it drops and recreates the tables.
//
// Same harness as purchase-requests.test.mjs: the Supabase roles are created
// here, and the admin connection plays the API's connecting user, switching
// into a role with SET LOCAL ROLE inside a transaction that is rolled back.
// Plain Postgres has no `storage` schema, which also proves the migration's
// bucket insert is guarded.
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

const insertSql = `insert into public.commission_requests
  (name, email, risposte, tecnica, tecnica_altra, stima_eur, stima, consegna, cap, comune, entro, foto_path, anteprima_path)
  values ($1, $2, $3::jsonb, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)`;

function insertParams(o = {}) {
  const v = {
    name: 'Maria',
    email: 'maria@example.com',
    risposte: { forma: 'orizzontale', misura: 'media', tecnica: 'olio' },
    tecnica: 'olio',
    tecnicaAltra: null,
    stimaEur: 310,
    stima: { totale: 310, da: false, provvisorio: true },
    consegna: 'mano',
    cap: '01100',
    comune: 'Viterbo',
    entro: true,
    fotoPath: '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.jpg',
    anteprimaPath: null,
    ...o,
  };
  return [
    v.name,
    v.email,
    JSON.stringify(v.risposte),
    v.tecnica,
    v.tecnicaAltra,
    v.stimaEur,
    JSON.stringify(v.stima),
    v.consegna,
    v.cap,
    v.comune,
    v.entro,
    v.fotoPath,
    v.anteprimaPath,
  ];
}

test('row level security is enabled and forced', async () => {
  const { rows } = await admin.query(
    `select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.commission_requests'::regclass`,
  );
  assert.equal(rows[0].relrowsecurity, true);
  assert.equal(rows[0].relforcerowsecurity, true);
});

test('has an index on created_at', async () => {
  const { rows } = await admin.query(
    `select indexdef from pg_indexes where schemaname = 'public' and tablename = 'commission_requests'`,
  );
  assert.ok(rows.some((r) => /\(created_at\)/i.test(r.indexdef)), 'expected an index on created_at');
});

for (const role of ['anon', 'authenticated']) {
  test(`${role} cannot select`, async () => {
    await assert.rejects(asRole(role, () => admin.query('select * from public.commission_requests')), isPermissionDenied);
  });

  test(`${role} cannot insert`, async () => {
    await assert.rejects(asRole(role, () => admin.query(insertSql, insertParams())), isPermissionDenied);
  });

  test(`${role} cannot update`, async () => {
    await assert.rejects(asRole(role, () => admin.query("update public.commission_requests set status = 'read'")), isPermissionDenied);
  });

  test(`${role} cannot delete`, async () => {
    await assert.rejects(asRole(role, () => admin.query('delete from public.commission_requests')), isPermissionDenied);
  });
}

test('service_role can insert and select', async () => {
  await asRole('service_role', async () => {
    await admin.query(insertSql, insertParams());
    const { rows } = await admin.query('select * from public.commission_requests');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'new');
    assert.equal(rows[0].stima_eur, '310.00');
    assert.equal(rows[0].entro, true);
    assert.equal(rows[0].risposte.misura, 'media');
    assert.equal(rows[0].foto_path, '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.jpg');
  });
});

test('stores a row with a valid anteprima_path, and one without', async () => {
  await asRole('service_role', async () => {
    await admin.query(insertSql, insertParams({ anteprimaPath: '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d-anteprima.jpg' }));
    await admin.query(insertSql, insertParams());
    const { rows } = await admin.query('select anteprima_path from public.commission_requests order by created_at, anteprima_path nulls last');
    assert.deepEqual(rows.map((x) => x.anteprima_path).sort(), ['2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d-anteprima.jpg', null].sort());
  });
});

test('service_role updates only status and the account link, and deletes nothing', async () => {
  await asRole('service_role', () => admin.query("update public.commission_requests set status = 'read'"));
  await assert.rejects(asRole('service_role', () => admin.query("update public.commission_requests set stima_eur = 1")), isPermissionDenied);
  await assert.rejects(asRole('service_role', () => admin.query('delete from public.commission_requests')), isPermissionDenied);
});

test('accepts another painting method with its id', async () => {
  await asRole('service_role', () => admin.query(insertSql, insertParams({ tecnica: 'altra', tecnicaAltra: 'gouache' })));
});

test('accepts a visitor abroad: no CAP, no comune, no distance', async () => {
  await asRole('service_role', () =>
    admin.query(insertSql, insertParams({ consegna: 'estero', cap: null, comune: null, entro: null })),
  );
});

const rejected = [
  ['an empty name', { name: '' }],
  ['a name over 100 characters', { name: 'x'.repeat(101) }],
  ['a malformed email', { email: 'not-an-email' }],
  ['an email over 254 characters', { email: `${'a'.repeat(250)}@example.com` }],
  ['risposte that is not an object', { risposte: ['forma'] }],
  ['risposte over 16 KiB', { risposte: { altro: 'x'.repeat(17000) } }],
  ['tecnica "altra" without tecnica_altra', { tecnica: 'altra', tecnicaAltra: null }],
  ['tecnica_altra on a card technique', { tecnica: 'olio', tecnicaAltra: 'gouache' }],
  ['an empty tecnica_altra', { tecnica: 'altra', tecnicaAltra: '' }],
  ['a tecnica_altra over 60 characters', { tecnica: 'altra', tecnicaAltra: 'x'.repeat(61) }],
  ['a negative estimate', { stimaEur: -1 }],
  ['a stima that is not an object', { stima: [310] }],
  ['an unknown consegna', { consegna: 'drone' }],
  ['a CAP with four digits', { cap: '0110' }],
  ['a CAP with letters', { cap: '0110A' }],
  ['a comune over 100 characters', { comune: 'x'.repeat(101) }],
  ['a foto_path outside the bucket layout', { fotoPath: '../etc/passwd' }],
  ['a foto_path that is not a jpg', { fotoPath: '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.png' }],
  ['a foto_path without the month folder', { fotoPath: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.jpg' }],
  ['an anteprima_path outside the bucket layout', { anteprimaPath: '../etc/passwd' }],
  ['an anteprima_path that is not a jpg', { anteprimaPath: '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d-anteprima.png' }],
  ['an anteprima_path without -anteprima', { anteprimaPath: '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.jpg' }],
];
for (const [label, override] of rejected) {
  test(`rejects ${label}`, async () => {
    await assert.rejects(asRole('service_role', () => admin.query(insertSql, insertParams(override))), isCheckViolation);
  });
}

test('rejects an unknown status', async () => {
  await assert.rejects(
    asRole('service_role', () =>
      admin.query(
        `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path, status)
         values ('Maria', 'maria@example.com', '{}', 'olio', 150, '{}', 'ritiro', '2026-10/0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d.jpg', 'bogus')`,
      ),
    ),
    isCheckViolation,
  );
});

// 0.6-T7 (D211): the id made in the browser, so a retry is stored once.
const ID_BROWSER = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';

const conId = (id, suffisso = 'on conflict (id_browser) do nothing') =>
  admin.query(`${insertSql.replace('anteprima_path)', 'anteprima_path, id_browser)').replace('$13)', '$13, $14)')} ${suffisso}`, [...insertParams(), id]);

test('id_browser: service_role stores a request once, however often it is sent', async () => {
  await asRole('service_role', async () => {
    assert.equal((await conId(ID_BROWSER)).rowCount, 1);
    assert.equal((await conId(ID_BROWSER)).rowCount, 0);
    const { rows } = await admin.query('select id_browser from public.commission_requests');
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
    const { rows } = await admin.query('select count(*)::int as n from public.commission_requests where id_browser is null');
    assert.equal(rows[0].n, 2);
  });
});

test('id_browser: service_role cannot change it', async () => {
  await assert.rejects(
    asRole('service_role', async () => {
      await conId(ID_BROWSER);
      await admin.query('update public.commission_requests set id_browser = $1', ['6a1f9b63-8d2c-4e1f-8b40-3c7d5e9f2a01']);
    }),
    isPermissionDenied,
  );
});

for (const role of ['anon', 'authenticated']) {
  test(`id_browser: ${role} can neither read nor write it`, async () => {
    await assert.rejects(asRole(role, () => admin.query('select id_browser from public.commission_requests')), isPermissionDenied);
    await assert.rejects(asRole(role, () => conId(ID_BROWSER)), isPermissionDenied);
    await assert.rejects(asRole(role, () => admin.query('update public.commission_requests set id_browser = null')), isPermissionDenied);
  });
}
