// 0.7-T4: the publishing Action's own queries against a real Postgres. Same
// throwaway database as the other files: never point it at dev or prod.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { codaDi } from '../../scripts/pubblica-contenuti.mjs';
import { svuota } from './svuota.mjs';

const migrazioni = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
let admin;
let coda;

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('create schema if not exists auth; create table if not exists auth.users (id uuid primary key, email text)');
  for (const file of readdirSync(migrazioni).sort()) await admin.query(readFileSync(path.join(migrazioni, file), 'utf8'));
  const { host, port, user, password, database } = admin;
  coda = codaDi(`postgres://${encodeURIComponent(user)}:${encodeURIComponent(password ?? '')}@${host.startsWith('/') ? 'localhost' : host}:${port}/${database}`, { tipi: ['quadro'] });
});
after(() => admin.end());

const aggiungi = async (tipo, chiave, creato, dati = {}) =>
  (await admin.query('insert into public.modifiche_contenuti (tipo, chiave, dati, creato_il) values ($1, $2, $3, $4) returning id', [tipo, chiave, dati, creato])).rows[0].id;
const leggi = async (id) => (await admin.query('select stato, esito, commit_sha from public.modifiche_contenuti where id = $1', [id])).rows[0];

test('takes the waiting changes oldest first, closes them, and puts back only what is open', async () => {
  const seconda = await aggiungi('quadro', 'b', '2026-12-22T10:01:00Z', { titolo: '\'; drop table x; --' });
  const prima = await aggiungi('quadro', 'a', '2026-12-22T10:00:00Z');
  const altra = await aggiungi('impostazioni-dimmi', 'configuratore', '2026-12-22T09:00:00Z');
  const righe = await coda.prendi();
  assert.deepEqual(righe.map((r) => r.id), [prima, seconda]);
  assert.equal(righe[1].dati.titolo, '\'; drop table x; --');
  assert.equal((await leggi(altra)).stato, 'in-attesa', 'a kind the script does not know stays');
  assert.equal((await coda.prendi()).length, 2, 'a run that broke leaves its changes to the next one');

  const sha = 'a'.repeat(40);
  await coda.chiudi(prima, 'pubblicata', { sha });
  await coda.rimetti([prima, seconda]);
  assert.deepEqual(await leggi(prima), { stato: 'pubblicata', esito: null, commit_sha: sha });
  assert.equal((await leggi(seconda)).stato, 'in-attesa');
  await coda.chiudi(seconda, 'rifiutata', { esito: 'x'.repeat(5000) });
  assert.equal((await leggi(seconda)).esito.length, 2000);
  assert.deepEqual(await coda.prendi(), []);
});

test('the queue takes the diary\'s changes and no kind it does not know (0.9-T12)', async () => {
  for (const tipo of ['diario', 'diario-nuovo', 'diario-ordine']) await aggiungi(tipo, 'ordine', '2026-12-22T11:00:00Z');
  await assert.rejects(aggiungi('altro', 'ordine', '2026-12-22T11:00:00Z'), /modifiche_contenuti_tipo_check/);
});
