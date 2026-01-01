// 0.9-T4 (D354, D361): the first email of the newsletter, with the code of the 5%.
// Same throwaway database as the other files: never point it at dev or prod.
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
const account = async (nome, { confermata = true, id = randomUUID() } = {}) => {
  await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)', [id, `${nome}@example.com`, confermata ? new Date() : null]);
  await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
  return id;
};
const iscrivi = (email) => q('select public.iscrivi($1)', [email]);
const scegli = (utente, si) => q('select public.scegli_novita($1, $2, null)', [utente, si]);
const ferma = (email) => q("select public.ferma_iscrizione(gettone) from public.iscrizioni where email = $1 and tipo = 'lettera'", [email]);
const coda = async () => (await q("select n.cambi from public.novita_invii n where n.tipo = 'conferma'")).map((r) => r.cambi);
const codice = (utente) => uno("select codice from public.sconti where utente_id = $1 and tipo = 'newsletter'", [utente]);
const sblocca = (utente) => uno("select public.sblocca_sconti($1, '{q}', '{p}')", [utente]);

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
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('without an account: the code of the email is the one the account gets later, for who confirms that email', async () => {
  await prova(async () => {
    await iscrivi(' Lia@Example.com ');
    const [c] = await coda();
    assert.match(c.codice, /^MARINA-/);
    assert.equal(c.con_account, false);
    const lia = await account('lia');
    const { sconti, nuovi } = await sblocca(lia);
    assert.deepEqual([nuovi, sconti[1].codice, sconti[1].stato], [['newsletter'], c.codice, 'libero']);
    // The other two are the account's own, and so is everything of another account.
    assert.equal(await uno('select count(distinct codice)::int from public.sconti where utente_id = $1', [lia]), 3);
    assert.notEqual(await codice(await account('bruno')), c.codice);
  });
});

test('with an account: its own code, from the form or from the profile, once', async () => {
  await prova(async () => {
    const anna = await account('anna');
    await iscrivi('anna@example.com');
    await scegli(anna, true);
    assert.deepEqual(await coda(), [{ codice: await codice(anna), con_account: true }]);
    assert.equal(await uno("select codice is null from public.iscrizioni where email = 'anna@example.com'"), true);
    const bruno = await account('bruno');
    await scegli(bruno, true);
    assert.deepEqual((await coda()).at(-1), { codice: await codice(bruno), con_account: true });
  });
  await prova(async () => {
    const lia = await account('lia', { confermata: false });
    await iscrivi('lia@example.com');
    assert.deepEqual(await coda(), [{ codice: await codice(lia), con_account: false }]);
  });
});

test('no email the second time, nor to who already had the 5%', async () => {
  await prova(async () => {
    await iscrivi('lia@example.com');
    await iscrivi('lia@example.com');
    assert.equal((await coda()).length, 1);
    await ferma('lia@example.com');
    assert.equal((await coda()).length, 0, 'stopped before it left');
    await iscrivi('lia@example.com');
    assert.equal((await coda()).length, 0, 'coming back is not a first time');
  });
  await prova(async () => {
    const anna = await account('anna');
    await scegli(anna, true);
    await sblocca(anna);
    // Stopped, and forgotten after 30 days: the row is new, the discount is not.
    await q('delete from public.iscrizioni');
    await iscrivi('anna@example.com');
    assert.equal((await coda()).length, 0);
  });
});

test('a new account with an email whose 5% was already used gets no email', async () => {
  await prova(async () => {
    const anna = await account('anna');
    await scegli(anna, true);
    await sblocca(anna);
    const items = [{ slug: 'q', numero: 1, titolo: 'Q', prezzo_eur: 100 }];
    const { sconto } = await uno("select public.invia_richiesta_con_sconti($1, 'Anna', 'anna@example.com', $2::jsonb, null, null, $3)", [randomUUID(), JSON.stringify(items), anna]);
    assert.deepEqual(sconto.tipi, ['newsletter']);
    await q('delete from public.profili where id = $1', [anna]);
    await q('delete from auth.users where id = $1', [anna]);
    await iscrivi('anna@example.com');
    assert.equal((await coda()).length, 0);
  });
});

test('a code already taken is never given twice, so registering cannot fail', async () => {
  await prova(async () => {
    await iscrivi('lia@example.com');
    const lia = await account('lia');
    await q("update auth.users set email = 'nuova@example.com' where id = $1", [lia]);
    const altra = await account('lia');
    assert.notEqual(await codice(altra), await codice(lia));
  });
});

test('nobody but the functions prepares the email', async () => {
  for (const ruolo of ['anon', 'authenticated', 'service_role']) {
    await prova(async () => {
      await admin.query(`set local role ${ruolo}`);
      await assert.rejects(q('select public.prepara_prima_email($1)', [randomUUID()]), /permission denied/);
    });
  }
});
