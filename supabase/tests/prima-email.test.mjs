// 0.9-T4, 0.9.1-T2 (D354, D386): who gets the newsletter's first email, the one with an account.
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
const iscrivi = (email, nome = null) => q('select public.iscrivi(p_email => $1, p_nome => $2)', [email, nome]);
const scegli = (utente, si) => q('select public.scegli_novita($1, $2, null)', [utente, si]);
const ferma = (email) => q("select public.ferma_iscrizione(gettone) from public.iscrizioni where email = $1 and tipo = 'lettera'", [email]);
const coda = async () => (await q("select n.cambi from public.novita_invii n where n.tipo = 'conferma'")).map((r) => r.cambi);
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

test('without an account: one email, with the name, and the 5% for the account made with it', async () => {
  await prova(async () => {
    await iscrivi(' Lia@Example.com ', ' Lia ');
    await iscrivi('bruno@example.com');
    assert.deepEqual(await coda(), [{ nome: 'Lia' }, { nome: null }]);
    const { sconti, nuovi } = await sblocca(await account('lia'));
    assert.deepEqual([nuovi, sconti.map((s) => s.stato)], [['newsletter'], ['bloccato', 'libero', 'bloccato']]);
  });
});

test('with an account there is no email, from the form or from the profile', async () => {
  await prova(async () => {
    await account('anna');
    await iscrivi('anna@example.com');
    await scegli(await account('bruno'), true);
    // Registered and not confirmed yet, or never opened: it has its own email already.
    await account('lia', { confermata: false });
    await iscrivi('lia@example.com');
    await q("insert into auth.users (id, email) values ($1, 'Zoe@example.com')", [randomUUID()]);
    await iscrivi('zoe@example.com');
    assert.deepEqual(await coda(), []);
  });
});

test('no email the second time, also after stopping', async () => {
  await prova(async () => {
    await iscrivi('lia@example.com');
    await iscrivi('lia@example.com');
    assert.equal((await coda()).length, 1);
    await ferma('lia@example.com');
    assert.equal((await coda()).length, 0, 'stopped before it left');
    await iscrivi('lia@example.com');
    assert.equal((await coda()).length, 0, 'coming back is not a first time');
  });
});

test('an email whose 5% was already used gets none, also without its account', async () => {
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

test('nobody but the functions prepares the email', async () => {
  for (const ruolo of ['anon', 'authenticated', 'service_role']) {
    await prova(async () => {
      await admin.query(`set local role ${ruolo}`);
      await assert.rejects(q('select public.prepara_prima_email($1)', [randomUUID()]), /permission denied/);
    });
  }
});
