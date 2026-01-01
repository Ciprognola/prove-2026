// 0.7-T3: guest profiles and closed accounts with an open offer (D219, D220), and
// the limit on updates of one request (D251), against a real Postgres. Same
// throwaway database as the other files: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', 'migrations');
const script = (nome) => readFileSync(path.join(here, '..', 'scripts', nome), 'utf8');
const OSPITI = script('elimina-ospiti-scaduti.sql');
const ACCOUNT = script('elimina-account-chiusi.sql');

let admin;

const quadro = (slug) => ({ slug, numero: 1, titolo: `Titolo ${slug}`, prezzo_eur: 100 });
const invia = async (slug, { email = 'mario@example.com', utente = null, precedente = null, id = randomUUID() } = {}) =>
  (await admin.query('select public.invia_richiesta($1, $2, $3, $4::jsonb, null, null, $5, $6) as r', [id, 'Mario', email, JSON.stringify([quadro(slug)]), utente, precedente])).rows[0].r.richiesta;
const rispondi = async (richiesta, risposta, extra = {}) => {
  const { id } = (await admin.query('select id from public.offerte where richiesta_id = $1', [richiesta])).rows[0];
  await admin.query('select public.rispondi_richiesta($1, $2, null, $3::jsonb)', [randomUUID(), richiesta, JSON.stringify([{ offerta: id, risposta, ...extra }])]);
};
const elimina = async (sql) => Number((await admin.query(sql)).rows[0].eliminati);
const ospiti = async () => (await admin.query('select email from public.profili_ospite order by email')).rows.map((r) => r.email);
const invecchia = (email, giorni) =>
  admin.query('update public.profili_ospite set ultima_offerta_il = now() - make_interval(days => $2) where email = $1', [email, giorni]);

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
  await admin.query('drop schema if exists auth cascade');
  await admin.query('create schema auth');
  await admin.query("create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}', created_at timestamptz default now(), last_sign_in_at timestamptz)");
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
  await admin.query('drop schema if exists auth cascade');
  await admin.end();
});

test('a guest profile goes 30 days after its last offer, unless an offer is still open', async () => {
  await prova(async () => {
    const rifiutata = await invia('a', { email: 'rifiutata@example.com' });
    await rispondi(rifiutata, 'rifiutata', { testo: 'No' });
    const recente = await invia('b', { email: 'recente@example.com' });
    await rispondi(recente, 'rifiutata', { testo: 'No' });
    await invia('c', { email: 'attesa@example.com' });
    const pagabile = await invia('d', { email: 'pagabile@example.com' });
    await rispondi(pagabile, 'accettata');
    const scaduta = await invia('e', { email: 'scaduta@example.com' });
    await rispondi(scaduta, 'accettata');
    await admin.query("update public.offerte set riservata_fino = now() - interval '30 days', pagabile_fino = now() - interval '1 minute' where quadro = 'e'");
    const pagata = await invia('f', { email: 'pagata@example.com' });
    await rispondi(pagata, 'accettata');
    await rispondi(pagata, 'pagata');
    for (const chi of ['rifiutata', 'attesa', 'pagabile', 'scaduta', 'pagata']) await invecchia(`${chi}@example.com`, 31);
    await invecchia('recente@example.com', 29);

    assert.equal(await elimina(OSPITI), 3);
    assert.deepEqual(await ospiti(), ['attesa@example.com', 'pagabile@example.com', 'recente@example.com']);
    const { rows } = await admin.query('select email, ospite_id from public.purchase_requests where id = $1', [rifiutata]);
    assert.deepEqual(rows[0], { email: 'rifiutata@example.com', ospite_id: null }, 'the request stays');
    assert.equal(await elimina(OSPITI), 0);
  });
});

test('an account deleted with an open offer leaves a guest profile until the offer closes (D220)', async () => {
  await prova(async () => {
    const [CON, SENZA, APERTO] = [randomUUID(), randomUUID(), randomUUID()];
    for (const [id, email] of [[CON, 'Con@Example.com'], [SENZA, 'senza@example.com'], [APERTO, 'aperto@example.com']]) {
      await admin.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
      await admin.query('insert into public.profili (id, nome) values ($1, $2)', [id, 'Maria']);
    }
    await admin.query("update public.profili set chiuso_il = now() - interval '31 days' where id <> $1", [APERTO]);
    const aperta = await invia('a', { email: 'altra@example.com', utente: CON });
    await rispondi(await invia('b', { utente: SENZA }), 'rifiutata', { testo: 'No' });
    await invia('c', { utente: APERTO });
    await admin.query("update public.purchase_requests set created_at = now() - interval '40 days'");

    assert.equal(await elimina(ACCOUNT), 2);
    assert.deepEqual(await ospiti(), ['con@example.com'], 'the account email, lower case');
    const { rows } = await admin.query('select utente_id, ospite_id is not null as ospite from public.purchase_requests where id = $1', [aperta]);
    assert.deepEqual(rows[0], { utente_id: null, ospite: true });

    assert.equal(await elimina(OSPITI), 0, 'the offer is open');
    await rispondi(aperta, 'rifiutata', { testo: 'No' });
    assert.equal(await elimina(OSPITI), 1);
  });
});

test('a request can be updated 30 times, then the word `limite`', async () => {
  await prova(async () => {
    const primo = randomUUID();
    const id = await invia('a', { id: primo });
    for (let n = 0; n < 30; n += 1) assert.equal(await invia('a', { precedente: primo }), id);
    await assert.rejects(invia('a', { precedente: primo }), (err) => err.code === 'P0001' && err.message === 'limite');
  });
});

test('an account whose email nobody confirmed goes 30 days after its last sign-in, only if it sent nothing (0.9.1-T11)', async () => {
  await prova(async () => {
    const DA_CONFERMARE = { email_da_confermare: '2026-12-23T10:00:00Z' };
    const account = async (email, { meta = DA_CONFERMARE, creato = 40, entrato = null } = {}) => {
      const id = randomUUID();
      await admin.query('insert into auth.users (id, email, raw_app_meta_data, created_at, last_sign_in_at) values ($1, $2, $3, now() - make_interval(days => $4), now() - make_interval(days => $5))', [id, email, JSON.stringify(meta), creato, entrato]);
      await admin.query('insert into public.profili (id, nome) values ($1, $2) on conflict do nothing', [id, 'Maria']);
      return id;
    };
    await account('mai-entrata@example.com');
    await account('entrata-una-volta@example.com', { entrato: 31 });
    await account('entra-ancora@example.com', { entrato: 2 });
    await account('confermata@example.com', { meta: {}, entrato: 300 });
    await invia('a', { email: 'ha-inviato@example.com', utente: await account('ha-inviato@example.com', { entrato: 31 }) });

    assert.equal(await elimina(OSPITI), 2);
    const { rows } = await admin.query('select email from auth.users order by email');
    assert.deepEqual(rows.map((r) => r.email), ['confermata@example.com', 'entra-ancora@example.com', 'ha-inviato@example.com']);
  });
});

test('an account with a temporary password: one reminder after 23 days, then it goes with its newsletter (0.9.6-T3)', async () => {
  await prova(async () => {
    const PROVVISORIA = { password_provvisoria: '2027-01-01' };
    const ospite = async (email, meta, giorni) => {
      await admin.query('insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)', [randomUUID(), email, JSON.stringify(meta)]);
      await admin.query('select public.registra_ospite($1, $2)', [email, 'Mario']);
      await admin.query('select public.iscrivi($1, $2)', [email, 'Mario']);
      await invecchia(email, giorni);
    };
    const prendi = async () => (await admin.query('select id, email, lettera, scade_il from public.prendi_promemoria_account() order by email')).rows;
    const newsletter = async () => (await admin.query('select email from public.iscrizioni order by email')).rows.map((r) => r.email);
    await ospite('presto@example.com', PROVVISORIA, 22);
    await ospite('ora@example.com', PROVVISORIA, 24);
    await ospite('sua@example.com', {}, 24);
    await ospite('aperta@example.com', PROVVISORIA, 24);
    await invia('a', { email: 'aperta@example.com' });
    await invecchia('aperta@example.com', 24);

    const [uno, ...altri] = await prendi();
    assert.deepEqual([uno.email, uno.lettera, altri.length], ['ora@example.com', true, 0]);
    assert.ok(uno.scade_il > new Date(Date.now() + 6.9 * 864e5), 'at least a week from the reminder');
    assert.deepEqual(await prendi(), [], 'one caller only');
    await admin.query("update public.profili_ospite set promemoria_preso_il = now() - interval '11 minutes' where id = $1", [uno.id]);
    assert.equal((await prendi()).length, 1, 'again when it did not leave');
    await admin.query('select public.segna_promemoria_account($1)', [uno.id]);
    await admin.query("update public.profili_ospite set promemoria_preso_il = now() - interval '11 minutes'");
    assert.deepEqual(await prendi(), [], 'told once');

    // Told only yesterday: the promised week is kept.
    await invecchia('ora@example.com', 31);
    await admin.query("update public.profili_ospite set promemoria_il = now() - interval '1 day' where id = $1", [uno.id]);
    assert.equal(await elimina(OSPITI), 0);
    await admin.query("update public.profili_ospite set promemoria_il = now() - interval '8 days' where id = $1", [uno.id]);
    await invecchia('sua@example.com', 31);
    assert.equal(await elimina(OSPITI), 2, 'the account, and the guest profile of who chose a password');
    const { rows } = await admin.query('select email from auth.users order by email');
    assert.deepEqual(rows.map((r) => r.email), ['aperta@example.com', 'presto@example.com', 'sua@example.com']);
    assert.deepEqual(await newsletter(), ['aperta@example.com', 'presto@example.com', 'sua@example.com']);

    // Never told, because no email could leave: not for ever.
    await invecchia('presto@example.com', 39);
    assert.equal(await elimina(OSPITI), 0);
    await invecchia('presto@example.com', 41);
    assert.equal(await elimina(OSPITI), 1);
  });
});

test('whether an account still waits for its owner to choose a password: only the Worker may ask (0.9.1-T11)', async () => {
  await prova(async () => {
    for (const [email, meta] of [['popup@example.com', { password_provvisoria: '2027-01-01' }], ['sua@example.com', {}], ['nuova@example.com', { email_da_confermare: '2026-12-23' }]]) {
      await admin.query('insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)', [randomUUID(), email, JSON.stringify(meta)]);
    }
    const senza = async (email) => (await admin.query('select public.account_senza_password($1) as r', [email])).rows[0].r;
    await admin.query('set local role service_role');
    assert.deepEqual([await senza(' Popup@Example.com '), await senza('sua@example.com'), await senza('nuova@example.com'), await senza('nessuno@example.com')], [true, false, false, false]);
    for (const ruolo of ['anon', 'authenticated']) {
      await admin.query('savepoint s');
      await admin.query(`set local role ${ruolo}`);
      await assert.rejects(senza('popup@example.com'), { code: '42501' });
      await admin.query('rollback to savepoint s');
    }
  });
});
