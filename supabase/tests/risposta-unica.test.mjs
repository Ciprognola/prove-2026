// 0.9.1-T4 (D389): payment, address and words in one send. Same throwaway
// database as the other files: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const ANNA = randomUUID();
const BRUNO = randomUUID();
const CASA = { destinatario: 'Anna Rossi', via: 'Via Roma 1', cap: '00100', citta: 'Roma', provincia: 'RM', paese: 'IT', telefono: null, note: null };
let admin;
const q = async (sql, dati) => (await admin.query(sql, dati)).rows;

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}
/** A refused call, without losing the open transaction. */
async function rifiuto(fn) {
  await admin.query('savepoint s');
  const errore = await fn().then(() => null, (e) => e.message);
  await admin.query('rollback to savepoint s');
  return errore;
}

const manda = async (utente, r, { id = randomUUID(), tipo = 'acquisto', metodo = null, offerte = null, indirizzo = null, testo = null, scelta = null } = {}) =>
  (await q('select public.rispondi_da_cliente($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9) as r', [id, utente, tipo, r, metodo, offerte, indirizzo && JSON.stringify(indirizzo), testo, scelta]))[0].r;

/** A purchase request with these paintings, all accepted. */
async function accettata(quadri = ['a']) {
  const items = JSON.stringify(quadri.map((slug, i) => ({ slug, numero: i + 1, titolo: slug.toUpperCase(), prezzo_eur: 100 })));
  const [{ r }] = await q("select public.invia_richiesta_con_sconti($1, 'Anna', 'anna@example.com', $2::jsonb, null, null, $3) as r", [randomUUID(), items, ANNA]);
  const offerte = (await q('select id from public.offerte where richiesta_id = $1 order by quadro', [r.richiesta])).map((o) => o.id);
  await q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, null)', [randomUUID(), r.richiesta, JSON.stringify(offerte.map((offerta) => ({ offerta, risposta: 'accettata' })))]);
  return { id: r.richiesta, offerte };
}
/** What is stored: paid offers, addresses, messages. */
const conta = async () =>
  (await q('select (select count(*)::int from public.offerte where pagamento_il is not null) as pagate, (select count(*)::int from public.indirizzi) as indirizzi, (select count(*)::int from public.messaggi_cliente) as messaggi'))[0];

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb not null default '{}')");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    if ((await q('select 1 from pg_roles where rolname = $1', [ruolo])).length === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  for (const [id, nome] of [[ANNA, 'Anna'], [BRUNO, 'Bruno']]) {
    await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, `${nome.toLowerCase()}@example.com`]);
    await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('everything in one send is stored once, and the same send again is no news', async () => {
  await prova(async () => {
    const r = await accettata();
    const tutto = { id: randomUUID(), metodo: 'iban', offerte: r.offerte, indirizzo: CASA, testo: 'Grazie' };
    assert.deepEqual(await manda(ANNA, r.id, tutto), { gia: false, nome: 'Anna', email: 'anna@example.com', pagato: true, importo_eur: 100, quadri: ['A'], indirizzo: true, scritto: true });
    assert.deepEqual(await conta(), { pagate: 1, indirizzi: 1, messaggi: 1 });
    assert.equal((await manda(ANNA, r.id, tutto)).gia, true);
    // Marina has confirmed it meanwhile: the late retry is still the send she has.
    await q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, null)', [randomUUID(), r.id, JSON.stringify([{ offerta: r.offerte[0], risposta: 'pagata' }])]);
    assert.equal((await manda(ANNA, r.id, tutto)).gia, true);
    assert.deepEqual(await conta(), { pagate: 1, indirizzi: 1, messaggi: 1 });
  });
});

test('one part now, the rest later; without words a repeated send is recognised too', async () => {
  await prova(async () => {
    const r = await accettata();
    const nuovo = async (dati) => {
      const { gia, pagato, indirizzo, scritto } = await manda(ANNA, r.id, dati);
      return { gia, pagato, indirizzo, scritto };
    };
    const niente = { gia: true, pagato: false, indirizzo: false, scritto: false };
    assert.deepEqual(await nuovo({ scelta: 'accetta' }), { ...niente, gia: false, scritto: true });
    assert.deepEqual(await nuovo({ indirizzo: CASA }), { ...niente, gia: false, indirizzo: true });
    assert.deepEqual(await nuovo({ indirizzo: CASA }), niente);
    assert.deepEqual(await nuovo({ indirizzo: { ...CASA, via: 'Via Milano 2' }, metodo: 'paypal', offerte: r.offerte }), { ...niente, gia: false, indirizzo: true, pagato: true });
    assert.deepEqual(await nuovo({ metodo: 'paypal', offerte: r.offerte }), niente);
    assert.deepEqual(await conta(), { pagate: 1, indirizzi: 1, messaggi: 1 });
  });
});

test('all or nothing: one wrong part and nothing is stored', async () => {
  await prova(async () => {
    const r = await accettata(['a', 'b']);
    const prima = await conta();
    const buono = { metodo: 'iban', offerte: [r.offerte[0]], indirizzo: CASA, testo: 'x' };
    assert.equal(await rifiuto(() => manda(ANNA, r.id, { ...buono, indirizzo: { ...CASA, cap: '1' } })), 'risposta');
    assert.equal(await rifiuto(() => manda(ANNA, r.id, { ...buono, testo: 'x'.repeat(2001) })) === null, false);
    assert.equal(await rifiuto(() => manda(ANNA, r.id, { scelta: 'accetta', indirizzo: CASA })), 'stato', 'two paintings: which one?');
    assert.equal(await rifiuto(() => manda(ANNA, r.id, { ...buono, offerte: [randomUUID()] })), 'non_trovata');
    assert.equal(await rifiuto(() => manda(BRUNO, r.id, buono)), 'non_trovata');
    assert.deepEqual(await conta(), prima);
    assert.deepEqual((await manda(ANNA, r.id, buono)).quadri, ['A']);
  });
});

test('parts that do not go together, or none at all, are refused', async () => {
  await prova(async () => {
    const r = await accettata();
    for (const storto of [{}, { testo: '  ' }, { offerte: r.offerte, testo: 'x' }, { metodo: 'iban', offerte: r.offerte, scelta: 'accetta' }, { scelta: 'rinuncia', indirizzo: CASA }, { metodo: 'carta', offerte: r.offerte }, { tipo: 'altro', testo: 'x' }]) {
      assert.equal(await rifiuto(() => manda(ANNA, r.id, storto)), 'risposta', JSON.stringify(storto));
    }
    const [{ id }] = await q("insert into public.contact_messages (name, email, message, utente_id) values ('Anna', 'anna@example.com', 'Ciao', $1) returning id", [ANNA]);
    for (const storto of [{ metodo: 'iban' }, { indirizzo: CASA }]) assert.equal(await rifiuto(() => manda(ANNA, id, { tipo: 'messaggio', ...storto })), 'risposta');
    assert.equal((await manda(ANNA, id, { tipo: 'messaggio', testo: 'Ancora io' })).scritto, true);
  });
});

test('no new way in for the browser', async () => {
  assert.deepEqual(await q(readFileSync(path.join(migrationsDir, '..', 'scripts', 'controlla-accessi.sql'), 'utf8')), []);
});
