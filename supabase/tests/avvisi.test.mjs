// 0.7-T13 (D295–D297): the guest's account, the email when the 72 hours are over,
// the waiting list, and the same person asking again, against a real Postgres.
// Same throwaway database as the other files: never point it at dev or prod.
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
const PROVE = readFileSync(path.join(here, '..', 'scripts', 'elimina-prove-dev.sql'), 'utf8');
const ACCOUNT = readFileSync(path.join(here, '..', 'scripts', 'elimina-account-dev.sql'), 'utf8');
const AZZERA = readFileSync(path.join(here, '..', 'scripts', 'azzera-prove-dev.sql'), 'utf8');
const PROVA_72 = readFileSync(path.join(here, '..', 'scripts', 'prova-72-ore-dev.sql'), 'utf8');
const OSPITI = readFileSync(path.join(here, '..', 'scripts', 'elimina-ospiti-scaduti.sql'), 'utf8');

let admin;
const q = async (sql, valori) => (await admin.query(sql, valori)).rows;
const quadro = (slug) => ({ slug, numero: 1, titolo: `Titolo ${slug}`, prezzo_eur: 100 });
const TUTTI = ['a', 'b', 'c'];

const invia = async (slugs, email) =>
  (await q('select public.invia_richiesta($1, $2, $3, $4::jsonb) as r', [randomUUID(), 'Mario', email, JSON.stringify([slugs].flat().map(quadro))]))[0].r.richiesta;
const commissione = async (email, nome = 'Mario') =>
  (
    await q(
      `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path)
       values ($1, $2, '{}', 'olio', 100, '{"da": false}', 'spedizione', $3) returning id`,
      [nome, email, `2026-12/${randomUUID()}.jpg`],
    )
  )[0].id;
async function rispondi(richiesta, risposta, extra = {}) {
  const offerte = await q('select id from public.offerte where richiesta_id = $1', [richiesta]);
  return (await q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4) as r', [randomUUID(), richiesta, JSON.stringify(offerte.map((o) => ({ offerta: o.id, risposta, ...extra }))), 'Ok']))[0].r;
}
const chiedi = async (slug, email, accesso = false) => (await q('select public.chiedi_avviso($1, $2, $3, $4) as e', [slug, `Titolo ${slug}`, email, accesso]))[0].e;
const prendi = async (vendita = TUTTI) => q('select * from public.prendi_avvisi($1) order by tipo, email, quadro', [vendita]);
const corto = (righe) => righe.map((r) => `${r.tipo} ${r.quadro} ${r.email}`);
const segna = (righe) => q('select public.segna_avvisi($1)', [righe.map((r) => r.id)]);
const passano72 = (slug, minuti = 1) => q("update public.offerte set riservata_fino = now() - make_interval(mins => $2) where quadro = $1 and stato in ('accettata', 'controproposta')", [slug, minuti]);
const stati = async (slug) => (await q('select r.email, o.stato from public.offerte o join public.purchase_requests r on r.id = o.richiesta_id where quadro = $1 order by r.email collate "C", o.stato', [slug])).map((r) => `${r.email} ${r.stato}`);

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

test('the end of the 72 hours is told once, and again only after a new counteroffer', async () => {
  await prova(async () => {
    const r = await invia(['a', 'b'], 'Uno@Example.com');
    await rispondi(r, 'controproposta', { importo_eur: 90 });
    assert.deepEqual(await prendi(), [], 'still reserved');
    await passano72('a');
    const righe = await prendi();
    assert.deepEqual(corto(righe), ['riserva a uno@example.com']);
    assert.equal(righe[0].nome, 'Mario');
    assert.deepEqual(await prendi(), [], 'taken by the first caller');
    await segna(righe);
    await q("update public.avvisi_quadro set preso_il = now() - interval '1 hour'");
    assert.deepEqual(await prendi(), [], 'sent: never again');

    await rispondi(r, 'controproposta', { importo_eur: 80 });
    assert.deepEqual(await prendi(), []);
    await passano72('a', 2); // another end: one transaction has one now()
    assert.deepEqual(corto(await prendi()), ['riserva a uno@example.com']);
  });
});

test('an email that did not leave is taken again after ten minutes, five times at most', async () => {
  await prova(async () => {
    await rispondi(await invia('a', 'uno@example.com'), 'accettata');
    await passano72('a');
    for (let n = 0; n < 5; n += 1) {
      assert.equal((await prendi()).length, 1);
      assert.equal((await prendi()).length, 0);
      await q("update public.avvisi_quadro set preso_il = now() - interval '11 minutes'");
    }
    assert.equal((await prendi()).length, 0);
  });
});

test('no email about the 72 hours when it no longer makes sense', async () => {
  await prova(async () => {
    // Declined, paid, not on the site any more, found too late.
    const a = await invia('a', 'uno@example.com');
    await rispondi(a, 'accettata');
    await passano72('a');
    await rispondi(a, 'rifiutata');
    assert.deepEqual(await prendi(), []);
    const b = await invia('b', 'uno@example.com');
    await rispondi(b, 'accettata');
    await passano72('b');
    assert.deepEqual(await prendi(['a', 'c']), []);
    await rispondi(b, 'pagata');
    assert.deepEqual(await prendi(), []);
    await rispondi(await invia('c', 'uno@example.com'), 'accettata');
    await q("update public.offerte set riservata_fino = now() - interval '3 days' where quadro = 'c'");
    assert.deepEqual(await prendi(), []);
  });
});

test('whoever marked the payment as sent is never told the time is over', async () => {
  await prova(async () => {
    await rispondi(await invia('a', 'uno@example.com'), 'accettata');
    await passano72('a');
    await q("update public.offerte set pagamento_il = now() - interval '14 days', pagamento_metodo = 'iban'");
    assert.deepEqual(await prendi(), []);
  });
});

test('the waiting list: only for a reserved painting, one row a person, one email when it is free', async () => {
  await prova(async () => {
    assert.equal(await chiedi('a', 'due@example.com'), 'libero');
    await rispondi(await invia('a', 'uno@example.com'), 'accettata');
    assert.equal(await chiedi('a', ' Due@Example.com '), 'ok');
    assert.equal(await chiedi('a', 'due@example.com'), 'ok');
    assert.equal((await q('select 1 from public.avvisi_quadro')).length, 1);
    assert.deepEqual(await prendi(), [], 'reserved');

    await passano72('a');
    const righe = await prendi();
    assert.deepEqual(corto(righe), ['riserva a uno@example.com', 'ritorno a due@example.com']);
    await segna(righe);
    assert.deepEqual((await q('select tipo from public.avvisi_quadro')).map((r) => r.tipo), ['riserva'], 'the waiting email is deleted once used');
  });
});

test('the waiting list also hears of a decline, and is emptied by a sale', async () => {
  await prova(async () => {
    const a = await invia('a', 'uno@example.com');
    await rispondi(a, 'accettata');
    await chiedi('a', 'due@example.com');
    await rispondi(a, 'rifiutata');
    assert.deepEqual(corto(await prendi()), ['ritorno a due@example.com']);

    const b = await invia('b', 'uno@example.com');
    await rispondi(b, 'accettata');
    await chiedi('b', 'due@example.com');
    await rispondi(b, 'pagata');
    assert.equal(await chiedi('b', 'tre@example.com'), 'venduto');
    assert.deepEqual(await prendi(), []);
    assert.equal((await q("select 1 from public.avvisi_quadro where quadro = 'b'")).length, 0);
  });
});

test('the one it is held for: told only when signed in, and never twice for the same painting', async () => {
  await prova(async () => {
    await rispondi(await invia('a', 'uno@example.com'), 'accettata');
    assert.equal(await chiedi('a', 'uno@example.com', true), 'tuo');
    assert.equal(await chiedi('a', 'uno@example.com'), 'ok', 'a typed email learns nothing');
    await passano72('a');
    assert.deepEqual(corto(await prendi()), ['riserva a uno@example.com']);
  });
});

test('twenty open notices for one email, then the word `limite`', async () => {
  await prova(async () => {
    await q("insert into public.avvisi_quadro (tipo, quadro, titolo, email) select 'ritorno', 'x' || n, 'X', 'due@example.com' from generate_series(1, 20) n");
    await rispondi(await invia('a', 'uno@example.com'), 'accettata');
    await assert.rejects(chiedi('a', 'due@example.com'), (err) => err.code === 'P0001' && err.message === 'limite');
  });
});

test('asking again after the 72 hours is no "you missed it" for the same person', async () => {
  await prova(async () => {
    await rispondi(await invia(['a', 'b'], 'uno@example.com'), 'accettata');
    await passano72('a');
    await passano72('b');
    const nuova = await rispondi(await invia('a', 'Uno@example.com'), 'accettata');
    assert.equal(nuova.risposte.length, 1, 'only the answer');
    assert.deepEqual(await stati('a'), ['Uno@example.com accettata', 'uno@example.com scaduta']);

    const altra = await rispondi(await invia('b', 'due@example.com'), 'accettata');
    assert.equal(altra.risposte.length, 2, 'someone else took it: told as before');
    assert.deepEqual(await stati('b'), ['due@example.com accettata', 'uno@example.com superata']);
  });
});

test('a guest account with its temporary password goes with the guest profile, a week after its reminder; one with a chosen password stays', async () => {
  await prova(async () => {
    for (const email of ['provvisorio@example.com', 'scelta@example.com', 'recente@example.com']) {
      await rispondi(await invia('c', email), 'rifiutata');
      await q('insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)', [randomUUID(), email, email[0] === 's' ? {} : { password_provvisoria: '2026-12-29T00:00:00Z' }]);
    }
    await q("update public.profili_ospite set ultima_offerta_il = now() - interval '31 days', promemoria_il = now() - interval '8 days' where email <> 'recente@example.com'");
    assert.equal(Number((await q(OSPITI))[0].eliminati), 2);
    assert.deepEqual((await q('select email from auth.users order by email')).map((r) => r.email), ['recente@example.com', 'scelta@example.com']);
  });
});

test('a request from "Dimmi il tuo quadro" makes one guest profile, kept while it is open (0.9-T15)', async () => {
  await prova(async () => {
    await admin.query('set local role service_role');
    for (const [email, nome] of [['Ada@Example.com', 'Ada'], ['ada@example.com', 'Altra'], [' bea@example.com', null]]) await q('select public.registra_ospite($1, $2)', [email, nome]);
    await admin.query('reset role');
    assert.deepEqual((await q('select email, nome from public.profili_ospite order by email')), [{ email: 'ada@example.com', nome: 'Ada' }, { email: 'bea@example.com', nome: 'bea' }]);

    const id = await commissione('Ada@example.com');
    await q("update public.profili_ospite set ultima_offerta_il = now() - interval '31 days'");
    assert.equal(Number((await q(OSPITI))[0].eliminati), 1, 'only the one with nothing open');
    await q("update public.commission_requests set stato = 'rifiutata' where id = $1", [id]);
    assert.equal(Number((await q(OSPITI))[0].eliminati), 1);
  });
  await prova(async () => {
    await admin.query('set local role anon');
    await assert.rejects(q('select public.registra_ospite($1)', ['a@b.it']), /permission denied/);
  });
});

test('the test data of dev goes, a real request stays, also one named like a test', async () => {
  await prova(async () => {
    const come = async (nome, email) => q('select public.invia_richiesta($1, $2, $3, $4::jsonb)', [randomUUID(), nome, email, JSON.stringify([quadro('a')])]);
    await come('TEST 0.7-T3', 'delivered@resend.dev');
    await come('TEST Bianchi', 'bianchi@example.com');
    await come('Mario', 'uno@example.com');
    await commissione('delivered@resend.dev', 'TEST 0.9-T15');
    await commissione('uno@example.com');
    await q("insert into auth.users (id, email) values ($1, 'delivered@resend.dev'), ($2, 'uno@example.com')", [randomUUID(), randomUUID()]);
    assert.equal(Object.values((await q(PROVE))[0])[0], 'Test data deleted: 1 requests, 1 commissions, 0 messages, 0 notices, 1 guest profiles, 1 accounts');
    assert.equal((await q('select 1 from public.foto_da_togliere')).length, 1, 'the photo of the commission goes from the Storage too');
    assert.deepEqual((await q('select email from public.commission_requests')).map((r) => r.email), ['uno@example.com']);
    assert.deepEqual((await q('select email from public.purchase_requests order by email')).map((r) => r.email), ['bianchi@example.com', 'uno@example.com']);
    assert.equal((await q('select 1 from auth.users')).length, 1);
  });
});

test('deleting test accounts: a normal one with all it sent, the artist one only for the named paintings', async () => {
  await prova(async () => {
    const [cliente, artista] = [randomUUID(), randomUUID()];
    await q("insert into auth.users (id, email) values ($1, 'Cliente@example.com'), ($2, 'artista@example.com'), ($3, 'uno@example.com')", [cliente, artista, randomUUID()]);
    await q("insert into public.profili (id, nome, ruolo) values ($1, 'Cliente', 'utente'), ($2, 'Marina', 'artista')", [cliente, artista]);
    for (const [slug, email] of [['a', 'cliente@example.com'], ['b', 'artista@example.com'], ['c', 'artista@example.com'], ['b', 'uno@example.com']]) {
      await rispondi(await invia(slug, email), 'rifiutata'); // read, so the next one is not joined to it
    }
    // psql fills the variables and runs its own transaction; here the test's one is around it.
    await q("insert into public.iscrizioni (tipo, email, stato, origine, attivata_il) values ('lettera', 'cliente@example.com', 'attiva', 'sito', now())");
    const sql = ACCOUNT.replaceAll(":'account'", "'cliente@example.com, Artista@example.com,nessuno@example.com'").replaceAll(":'quadri'", "'b'").replace(/^\\if[^]*?^\\endif$/m, '').replace(/^begin;$/m, '');
    const righe = (await admin.query(sql)).filter((r) => r.command === 'SELECT').flatMap((r) => r.rows.map((x) => x.format)).filter(Boolean);
    assert.deepEqual(righe, [
      'Account 1: deleted',
      'Account 2: kept, its role is artista',
      'Account 3: no account with this email',
      'Deleted: 2 purchase requests, 0 commissions, 0 messages, 0 notices, 1 newsletter sign-ups, 1 guest profiles',
      'Left for b: 1 requests, of which reserved or sold: 0',
    ]);
    assert.deepEqual((await q('select email from auth.users order by email')).map((r) => r.email), ['artista@example.com', 'uno@example.com']);
    assert.deepEqual((await q("select items -> 0 ->> 'slug' as slug, email from public.purchase_requests order by 1")).map((r) => `${r.slug} ${r.email}`), ['b uno@example.com', 'c artista@example.com']);
  });
});

test('a clean start for the next test on dev: what testers sent goes, sales included, and the accounts with a role stay', async () => {
  const esegui = async (tutto) => {
    const sql = AZZERA.replaceAll(":'tutto'", `'${tutto}'`).replace(/^\\if[^]*?^\\endif$/m, '').replace(/^begin;$/m, '').replaceAll(' on commit drop', '');
    return (await admin.query(sql)).filter((r) => r.command === 'SELECT').flatMap((r) => r.rows.map((x) => x.format)).filter(Boolean);
  };
  for (const tutto of [false, true]) {
    await prova(async () => {
      const [artista, tag, estraneo] = [randomUUID(), randomUUID(), randomUUID()];
      await q("insert into auth.users (id, email) values ($1, 'Artista@example.com'), ($2, 'artista+test4@example.com'), ($3, 'estraneo+test@example.com')", [artista, tag, estraneo]);
      await q("insert into public.profili (id, nome) values ($1, 'Artista'), ($2, 'Test'), ($3, 'Estraneo') on conflict do nothing", [artista, tag, estraneo]);
      await q("update public.profili set ruolo = 'artista' where id = $1", [artista]);
      const venduta = await invia(['a'], 'artista+test4@example.com');
      await rispondi(venduta, 'accettata');
      await rispondi(venduta, 'pagata');
      await rispondi(await invia(['b'], 'artista@example.com'), 'accettata');
      await rispondi(await invia(['c'], 'estraneo+test@example.com'), 'accettata');
      await commissione('uno@resend.dev', 'TEST Uno');
      await chiedi('b', 'estraneo+test@example.com');
      const righe = await esegui(tutto);
      assert.deepEqual(righe.slice(0, 6), [
        'Found: 3 purchase requests, 2 of them from testers',
        'Found: 1 commissions, 1 of them from testers',
        'Found: 0 messages, 0 of them from testers',
        `Not from a tester: purchase requests on ${new Date().toISOString().slice(0, 10)}, person 1`,
        'Found: 3 reserved or sold paintings (a pagata, b accettata, c accettata), 0 shipments, 1 notices',
        'Accounts: 1 with a role stay, 1 other people stay, 1 made for a test go',
      ]);
      assert.equal(righe[7], 'Deleted: 1 accounts');
      assert.equal(righe[8], tutto
        ? 'Left: 0 purchase requests, 0 commissions, 0 messages, 0 reserved or sold paintings, 0 shipments, 0 notices'
        : 'Left: 1 purchase requests, 0 commissions, 0 messages, 1 reserved or sold paintings, 0 shipments, 1 notices');
      assert.deepEqual((await q('select id from auth.users')).map((r) => r.id).sort(), [artista, estraneo].sort());
      assert.equal((await q('select 1 from public.foto_da_togliere')).length, 1);
      assert.doesNotMatch(righe.join('\n'), /@/);
    });
  }
});

test('the Worker reaches the notices only through the functions, the browser not at all', async () => {
  await prova(async () => {
    await admin.query('set local role service_role');
    await q('select public.chiedi_avviso($1, $1, $2)', ['a', 'due@example.com']);
    await prendi();
    await q("update public.profili_ospite set account_creato_il = now() where email = 'nessuno'");
    await assert.rejects(q('select * from public.avvisi_quadro'), /permission denied/);
  });
  for (const ruolo of ['anon', 'authenticated']) {
    await prova(async () => {
      await admin.query(`set local role ${ruolo}`);
      await assert.rejects(prendi(), /permission denied/);
    });
  }
});

test('whether an email has an account: only the Worker may ask', async () => {
  await prova(async () => {
    await q("insert into auth.users (id, email) values ($1, 'anna@example.com')", [randomUUID()]);
    await admin.query('set local role service_role');
    const ha = async (email) => (await q('select public.email_con_account($1) as r', [email]))[0].r;
    assert.deepEqual([await ha(' Anna@Example.com '), await ha('anna@example.co')], [true, false]);
    for (const ruolo of ['anon', 'authenticated']) {
      await admin.query('savepoint s');
      await admin.query(`set local role ${ruolo}`);
      await assert.rejects(ha('anna@example.com'), { code: '42501' });
      await admin.query('rollback to savepoint s');
    }
  });
});

test('the trial of the 72-hour email: due at once, to the test address, and deleted with the test data', async () => {
  await prova(async () => {
    await admin.query(PROVA_72.replaceAll(":'quadro'", "'a'").replace(/^(begin|commit);$/gm, ''));
    const righe = await prendi();
    assert.deepEqual(corto(righe), ['riserva a delivered@resend.dev']);
    await segna(righe);
    await q(PROVE);
    assert.equal((await q('select 1 from public.avvisi_quadro')).length, 0);
  });
});
