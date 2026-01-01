// 0.8-T6 (D311, D312, ADR-017): sign-ups, letters, the news about ♡ paintings and
// the room left to the other emails, against a real Postgres. Same throwaway
// database as the other files: never point it at dev or prod.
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
const PROVE = readFileSync(path.join(here, '..', 'scripts', 'elimina-prove-novita-dev.sql'), 'utf8');
const [ANNA, BRUNO] = [randomUUID(), randomUUID()];
const VERSIONE = '2026-12-22T10:00:00Z';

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
async function errore(fn) {
  await admin.query('savepoint s');
  const err = await fn().then(() => null, (e) => e);
  await admin.query('rollback to savepoint s');
  return err?.message ?? null;
}

const iscrivi = (email) => q('select public.iscrivi($1)', [email]);
const riga = async (email, tipo = 'lettera') => (await q('select * from public.iscrizioni where email = $1 and tipo = $2', [email, tipo]))[0];
const ferma = (gettone) => q('select public.ferma_iscrizione($1)', [gettone]);
const scegli = (utente, lettera, cuori) => uno('select public.scegli_novita($1, $2, $3)', [utente, lettera, cuori]);
const prendi = () => q('select * from public.prendi_novita()');
const segna = (righe, esito = 'inviato', giorno = null, mese = null) => q('select public.segna_novita($1, $2, $3, $4)', [righe[0].lotto, esito, giorno, mese]);
const coda = async () => Number(await uno('select count(*) from public.novita_invii'));
/** Sends all there is room for; the emails sent. */
async function svuotaCoda() {
  const tutte = [];
  for (let righe = await prendi(); righe.length > 0; righe = await prendi()) {
    tutte.push(...righe);
    await segna(righe);
  }
  return tutte;
}
const iscritti = (n, stato = 'attiva') =>
  q("insert into public.iscrizioni (tipo, email, stato, origine, attivata_il) select 'lettera', 'p' || g || '@example.com', $2, 'sito', now() from generate_series(1, $1) g", [n, stato]);
const invia = (id = randomUUID(), oggetto = 'Primavera', testo = 'Ciao a tutti') => uno('select public.invia_lettera($1, null, $2, $3)', [id, oggetto, testo]);
const lettera = async (id) => (await uno('select public.riepilogo_novita()')).lettere.find((l) => l.id === id);

const quadro = (vendita = true, prezzo = 100) => ({ titolo: 'T', vendita, prezzo });
const confronta = (quadri, versione = VERSIONE) =>
  q('select public.confronta_quadri($1::jsonb, $2)', [JSON.stringify(Object.fromEntries(Object.entries(quadri).map(([slug, d]) => [slug, { ...d, titolo: `Titolo ${slug}` }]))), versione]);
const piace = (utente, slugs) => q('insert into public.preferenze (id, piace) values ($1, $2::jsonb) on conflict (id) do update set piace = excluded.piace', [utente, JSON.stringify(slugs)]);
const passaMezzora = () => q("update public.novita_invii set pronto_il = pronto_il - interval '31 minutes'");
const cambi = (righe) => righe.map((r) => `${r.email} ${r.cambi.map((c) => `${c.quadro}:${c.cambio}:${c.da}>${c.prezzo}`).join(' ')}`).sort();

async function riserva(slug, email) {
  const items = [{ slug, numero: 1, titolo: slug, prezzo_eur: 100 }];
  const { richiesta } = await uno('select public.invia_richiesta($1, $2, $3, $4::jsonb)', [randomUUID(), 'Mario', email, JSON.stringify(items)]);
  const offerta = await uno('select id from public.offerte where richiesta_id = $1', [richiesta]);
  const rispondi = (risposta) => q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4)', [randomUUID(), richiesta, JSON.stringify([{ offerta, risposta }]), 'Ok']);
  await rispondi('accettata');
  return { rispondi, scade: () => q("update public.offerte set riservata_fino = now() - interval '1 minute' where id = $1", [offerta]) };
}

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
  for (const [id, nome] of [[ANNA, 'Anna'], [BRUNO, 'Bruno']]) {
    await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, `${nome}@example.com`]);
    await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('a sign-up counts at once, queues only its first email, and stops with its link', async () => {
  await prova(async () => {
    await iscrivi(' Lia@Example.com ');
    const r = await riga('lia@example.com');
    assert.deepEqual([r.stato, r.origine, await coda()], ['attiva', 'sito', 1]);
    assert.ok(r.consenso_il && r.attivata_il);
    assert.equal((await invia()).destinatari, 1);
    await ferma(r.gettone);
    await ferma(r.gettone);
    assert.equal(await coda(), 0, 'a letter still waiting is not sent either');
    assert.equal((await riga('lia@example.com')).stato, 'fermata');
    assert.equal(await errore(() => invia(randomUUID(), 'Estate')), 'nessuno');
  });
});

test('"Disiscriviti" of an email that is not news stops both kinds for that address only', async () => {
  await prova(async () => {
    await iscrivi('lia@example.com');
    await iscrivi('ugo@example.com');
    await q("select public.ferma_email(' Lia@Example.com ')");
    await q("select public.ferma_email('nessuno@example.com')");
    assert.equal((await riga('lia@example.com')).stato, 'fermata');
    assert.equal((await riga('ugo@example.com')).stato, 'attiva');
    assert.equal(await coda(), 1, 'what waited for her does not leave');
  });
});

test('signing up again changes nothing; one that stopped comes back, or is forgotten after 30 days', async () => {
  await prova(async () => {
    await iscrivi('lia@example.com');
    await q("update public.iscrizioni set consenso_il = now() - interval '2 days'");
    const prima = await riga('lia@example.com');
    await iscrivi('lia@example.com');
    assert.deepEqual(await riga('lia@example.com'), prima);
    await ferma(prima.gettone);
    await iscrivi('lia@example.com');
    const dopo = await riga('lia@example.com');
    assert.equal(dopo.stato, 'attiva');
    assert.ok(dopo.consenso_il > prima.consenso_il, 'a new consent, with its own moment');
    await ferma(prima.gettone);
    await q("update public.iscrizioni set aggiornata_il = now() - interval '31 days'");
    await prendi();
    assert.equal(await uno('select count(*)::int from public.iscrizioni'), 0);
  });
});

test('a hundred sign-ups a day on the whole site, also for an email already known; the profile is not counted', async () => {
  await prova(async () => {
    await scegli(ANNA, true, true);
    for (let n = 0; n < 100; n += 1) await iscrivi(`n${n}@example.com`);
    assert.equal(await errore(() => iscrivi('altra@example.com')), 'limite');
    assert.equal(await errore(() => iscrivi('n1@example.com')), 'limite');
    assert.equal(await errore(() => scegli(BRUNO, true, null)), null);
    await q("update public.iscrizioni set consenso_il = now() - interval '25 hours'");
    await iscrivi('altra@example.com');
  });
});

test('the profile: two separate choices, both off, on without another email, gone with the account', async () => {
  await prova(async () => {
    assert.deepEqual(await uno('select public.leggi_novita($1)', [ANNA]), { lettera: false, cuori: false });
    assert.deepEqual(await scegli(ANNA, null, true), { lettera: false, cuori: true });
    assert.deepEqual(await scegli(ANNA, true, null), { lettera: true, cuori: true });
    const { consenso_il, stato } = await riga('anna@example.com', 'cuori');
    assert.ok(consenso_il && stato === 'attiva');
    assert.equal(await coda(), 1, 'only the first email, for the letters');
    assert.deepEqual(await scegli(ANNA, false, null), { lettera: false, cuori: true });

    await scegli(BRUNO, true, true);
    await q('update public.profili set chiuso_il = now() where id = $1', [ANNA]);
    assert.deepEqual((await q('select distinct email from public.iscrizioni')).map((r) => r.email), ['bruno@example.com']);
    assert.equal(await errore(() => scegli(ANNA, true, null)), 'non_trovata');
    await q('delete from auth.users where id = $1', [BRUNO]);
    await q('delete from public.profili where id = $1', [BRUNO]);
    assert.equal(await uno('select count(*)::int from public.iscrizioni'), 0);
  });
});

test('the profile sees a sign-up of the footer, closing the account ends it, and an email not confirmed is refused', async () => {
  await prova(async () => {
    await iscrivi('anna@example.com');
    assert.deepEqual(await uno('select public.leggi_novita($1)', [ANNA]), { lettera: true, cuori: false });
    await q('update public.profili set chiuso_il = now() where id = $1', [ANNA]);
    assert.equal(await riga('anna@example.com'), undefined);
    await q('update auth.users set email_confirmed_at = null where id = $1', [BRUNO]);
    assert.equal(await errore(() => scegli(BRUNO, true, true)), 'email');
  });
});

test('a letter leaves once, to who is signed up, and she sees how many it reached', async () => {
  await prova(async () => {
    await iscritti(12);
    await q("update public.iscrizioni set stato = 'fermata' where email = 'p12@example.com'");
    const id = randomUUID();
    await q('select public.salva_lettera($1, null, $2, $3)', [id, 'Bozza', '']);
    assert.equal(await errore(() => invia(id, 'Titolo', '  ')), 'testo');
    assert.deepEqual(await invia(id), { gia: false, destinatari: 11 });
    assert.deepEqual(await invia(id), { gia: true, destinatari: 11 });
    assert.equal(await errore(() => invia(randomUUID())), 'doppia');
    assert.equal(await errore(() => q("select public.salva_lettera($1, null, 'x', 'y')", [id])), 'stato');
    assert.equal(await errore(() => q('select public.elimina_lettera($1)', [id])), 'stato');
    const primo = await prendi();
    assert.deepEqual([primo.length, primo[0].oggetto, primo[0].testo], [10, 'Primavera', 'Ciao a tutti']);
    await segna(primo);
    assert.deepEqual([(await lettera(id)).consegnate, (await lettera(id)).in_coda], [10, 1]);
    const emails = [...primo, ...(await svuotaCoda())].map((r) => r.email);
    assert.equal(new Set(emails).size, 11);
    assert.deepEqual([(await lettera(id)).consegnate, (await lettera(id)).in_coda, await coda()], [11, 0, 0]);
  });
});

test('news leaves room: 40 letters a day, 50 in all, less when the account has used 75', async () => {
  await prova(async () => {
    await iscritti(70);
    await invia();
    assert.equal((await svuotaCoda()).length, 40);
    // The first emails of who signs up (0.9-T4).
    await q("insert into public.novita_invii (iscrizione_id, tipo, cambi) select id, 'conferma', '{}' from public.iscrizioni limit 15");
    const righe = await svuotaCoda();
    assert.deepEqual([righe.length, new Set(righe.map((r) => r.tipo))], [10, new Set(['conferma'])]);
    assert.equal(await errore(() => q('select public.conta_prova($1)', [randomUUID()])), 'limite');
    // The next day the rest goes, first emails before letters.
    await q("update public.novita_lotti set preso_il = preso_il - interval '1 day'");
    const domani = await prendi();
    assert.deepEqual(domani.map((r) => r.tipo).sort(), [...Array(5).fill('conferma'), ...Array(5).fill('lettera')]);
    // Many request emails today: Resend says so with the first answer.
    await segna(domani, 'inviato', 70, 400);
    assert.equal((await prendi()).length, 5);
  });
  await prova(async () => {
    await iscritti(20);
    await invia();
    await segna(await prendi(), 'inviato', 75, 400);
    assert.equal((await prendi()).length, 0);
  });
  await prova(async () => {
    await iscritti(20);
    await invia();
    await segna(await prendi(), 'inviato', 10, 2500);
    assert.equal((await prendi()).length, 0);
  });
});

test('a group in doubt is the same group again, later and later, then given up', async () => {
  await prova(async () => {
    await iscritti(3);
    const id = randomUUID();
    await invia(id);
    const primo = await prendi();
    assert.equal((await prendi()).length, 0, 'taken by one caller');
    const dopo = (minuti) => q("update public.novita_invii set preso_il = now() - make_interval(mins => $1)", [minuti]);
    for (const attesa of [10, 20, 40, 80, 160]) {
      await dopo(attesa - 1);
      assert.equal((await prendi()).length, 0);
      await dopo(attesa + 1);
      const ancora = await prendi();
      assert.deepEqual([ancora[0].lotto, ancora.map((r) => r.id).sort()], [primo[0].lotto, primo.map((r) => r.id).sort()]);
    }
    await dopo(1000);
    assert.equal((await prendi()).length, 0);
    assert.deepEqual([(await lettera(id)).perse, await coda()], [3, 0]);
    assert.equal(await uno('select sum(quante)::int from public.novita_lotti'), 3, 'counted once');
  });
});

test('refused for now waits an hour and takes no room; refused for its content is tried alone', async () => {
  await prova(async () => {
    await iscritti(3);
    const id = randomUUID();
    await invia(id);
    await segna(await prendi(), 'rimanda');
    assert.deepEqual([(await prendi()).length, await uno('select count(*)::int from public.novita_lotti')], [0, 0]);
    await q("update public.novita_invii set pronto_il = now() - interval '1 minute'");
    await segna(await prendi(), 'rifiutato');
    const [primo] = [await prendi()];
    assert.equal(primo.length, 1);
    await segna(primo, 'rifiutato');
    for (let n = 0; n < 2; n += 1) {
      const righe = await prendi();
      assert.equal(righe.length, 1);
      await segna(righe);
    }
    const { perse, consegnate, in_coda } = await lettera(id);
    assert.deepEqual([perse, consegnate, in_coda], [1, 2, 0]);
  });
});

test('♡ news: on sale, free again, lower price; the first run and what is new say nothing', async () => {
  await prova(async () => {
    await scegli(ANNA, null, true);
    await piace(ANNA, ['a', 'b', 'c', 'd']);
    await piace(BRUNO, ['a', 'b', 'c']); // a ♡, but never asked for news
    const { scade } = await riserva('b', 'altro@example.com');
    await confronta({ a: quadro(false), b: quadro(), c: quadro(true, 200) });
    assert.equal(await coda(), 0);
    await scade();
    await confronta({ a: quadro(), b: quadro(), c: quadro(true, 150), d: quadro() });
    assert.equal((await prendi()).length, 0, 'half an hour passes first');
    await passaMezzora();
    const righe = await prendi();
    assert.deepEqual(cambi(righe), ['anna@example.com a:vendita:100>100 b:libero:100>100 c:prezzo:200>150']);
    await segna(righe);
    await confronta({ a: quadro(), b: quadro(), c: quadro(true, 150), d: quadro() });
    assert.equal(await coda(), 0, 'never twice for the same change');
  });
});

test('♡ news: a higher price, a sale, a painting taken away or an older site are no news', async () => {
  await prova(async () => {
    await scegli(ANNA, null, true);
    await piace(ANNA, ['a', 'b', 'c']);
    await confronta({ a: quadro(), b: quadro(), c: quadro() });
    await confronta({ a: quadro(true, 120), b: quadro(false) }, '2026-12-22T11:00:00Z');
    assert.equal(await coda(), 0);
    await confronta({ a: quadro(true, 90), b: quadro(), c: quadro() }); // built before the last one
    await confronta({}, '2026-12-22T12:00:00Z');
    assert.equal(await coda(), 0);
    await confronta({ a: quadro(true, 120), b: quadro(false), c: quadro() }, '2026-12-22T12:00:00Z');
    await passaMezzora();
    assert.deepEqual(cambi(await prendi()), ['anna@example.com c:vendita:100>100'], 'back on the site and for sale');
  });
});

test('♡ news: what is put right within the half hour is not told, and later changes join', async () => {
  await prova(async () => {
    await scegli(ANNA, null, true);
    await piace(ANNA, ['a', 'b', 'c']);
    const [prima, sbaglio, dopo] = ['10', '11', '12'].map((h) => `2026-12-22T${h}:00:00Z`);
    await confronta({ a: quadro(), b: quadro(), c: quadro(false) }, prima);
    await confronta({ a: quadro(true, 10), b: quadro(true, 80), c: quadro() }, sbaglio);
    await confronta({ a: quadro(), b: quadro(true, 70), c: quadro(true, 90) }, dopo);
    assert.equal(await coda(), 1);
    await passaMezzora();
    assert.deepEqual(cambi(await prendi()), ['anna@example.com b:prezzo:100>70 c:vendita:100>90']);
  });
  await prova(async () => {
    await scegli(ANNA, null, true);
    await piace(ANNA, ['a']);
    await confronta({ a: quadro(false) });
    await confronta({ a: quadro() });
    await riserva('a', 'altro@example.com');
    await passaMezzora();
    assert.deepEqual([await prendi(), await coda()], [[], 0], 'reserved meanwhile');
  });
});

test('♡ news: not to who is told by another email, nor to who was just told no', async () => {
  await prova(async () => {
    await scegli(ANNA, null, true);
    await scegli(BRUNO, null, true);
    await piace(ANNA, ['a', 'b']);
    await piace(BRUNO, ['a', 'b']);
    const a = await riserva('a', 'Anna@example.com');
    const b = await riserva('b', 'bruno@example.com');
    await q("select public.chiedi_avviso('b', 'B', 'anna@example.com')");
    await confronta({ a: quadro(), b: quadro() });
    await a.scade();
    await b.rispondi('rifiutata');
    await confronta({ a: quadro(), b: quadro() });
    await passaMezzora();
    assert.deepEqual(cambi(await prendi()), ['bruno@example.com a:libero:100>100']);
  });
});

test('a trial counts once, ten a day', async () => {
  await prova(async () => {
    const id = randomUUID();
    for (const prova of [id, id, ...Array.from({ length: 9 }, () => randomUUID())]) await q('select public.conta_prova($1)', [prova]);
    assert.equal(await errore(() => q('select public.conta_prova($1)', [randomUUID()])), 'limite');
  });
});

test('the test data of dev goes, a real person stays', async () => {
  await prova(async () => {
    await iscrivi('delivered@resend.dev');
    await iscrivi('lia@example.com');
    await q("select public.salva_lettera($1, null, 'TEST 0.8-T6', 'x')", [randomUUID()]);
    await q("select public.salva_lettera($1, null, 'Primavera', 'x')", [randomUUID()]);
    const righe = (await admin.query(PROVE)).flatMap((r) => r.rows).map((r) => r.format);
    assert.equal(righe.at(-1), 'Test news deleted: 1 sign-ups, 1 letters');
    assert.ok(righe.includes('Test sign-up delivered@resend.dev (lettera): attiva, 1 waiting to leave'));
    assert.doesNotMatch(righe.join(' '), /lia@example|Primavera/);
  });
});

test('the Worker uses the functions and nothing else, the browser not even those', async () => {
  await prova(async () => {
    await admin.query('set local role service_role');
    await iscrivi('lia@example.com');
    await prendi();
    await scegli(ANNA, true, true);
    await uno('select public.riepilogo_novita()');
    for (const tabella of ['iscrizioni', 'lettere', 'novita_invii', 'novita_lotti', 'quadri_noti']) {
      assert.match(await errore(() => q(`select 1 from public.${tabella}`)), /permission denied/);
    }
  });
  for (const ruolo of ['anon', 'authenticated']) {
    await prova(async () => {
      await admin.query(`set local role ${ruolo}`);
      assert.match(await errore(() => iscrivi('lia@example.com')), /permission denied/);
      assert.match(await errore(() => prendi()), /permission denied/);
    });
  }
});
