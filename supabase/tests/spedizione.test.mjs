// 0.9.1-T10 (D400-D403): the order number, the delivery in Marina's answer, the discount
// she raises, the address that comes with the offer and the end of the unlocking, against
// a real Postgres. Same throwaway database as the other files: never point it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const QUESTA = '20261229100000_spedizione.sql';
const [ANNA, BRUNO] = [randomUUID(), randomUUID()];
const NUMERO = /^[B-DF-HJ-NP-TV-XZ2-9]{6}$/;
const CASA = { destinatario: 'Anna Rossi', via: 'Via Roma 1', cap: '01100', citta: 'Viterbo', provincia: 'VT', paese: 'IT', telefono: null, note: 'Citofono Rossi' };

let admin;
let vecchie;
const q = async (sql, valori) => (await admin.query(sql, valori)).rows;

async function prova(fn) {
  await admin.query('begin');
  try {
    await fn();
  } finally {
    await admin.query('rollback');
  }
}
/** The function's word, with the transaction still usable afterwards. */
async function errore(fn) {
  await admin.query('savepoint s');
  const err = await fn().then(() => null, (e) => e);
  await admin.query('rollback to savepoint s');
  return err && [err.message, err.detail].filter(Boolean).join(' ');
}

/** An offer for `prezzi` ({ slug: price }), sent by Anna with her address. */
async function offre(prezzi, { utente = ANNA, email = 'anna@example.com', luogo = { paese: 'IT', citta: 'Viterbo', indirizzo: CASA }, id = randomUUID() } = {}) {
  const items = Object.entries(prezzi).map(([slug, prezzo_eur]) => ({ slug, numero: 1, titolo: slug, prezzo_eur }));
  const [{ r }] = await q('select public.invia_richiesta_dove($1, $2, $3, $4::jsonb, null, null, $5, null, null, true, $6::jsonb) as r', [id, 'Anna', email, JSON.stringify(items), utente, luogo && JSON.stringify(luogo)]);
  const offerte = Object.fromEntries((await q('select quadro, id from public.offerte where richiesta_id = $1', [r.richiesta])).map((o) => [o.quadro, o.id]));
  return { ...r, id: r.richiesta, offerte };
}
const risponde = async (tipo, richiesta, { esiti = null, risposta = null, importo = null, consegna = null, id = randomUUID() }) =>
  (await q('select public.rispondi_con_consegna($1, $2, $3, null, $4, $5::jsonb, $6, $7, $8::jsonb) as r', [id, tipo, richiesta, 'Ok', esiti && JSON.stringify(esiti), risposta, importo, consegna && JSON.stringify(consegna)]))[0].r;
const esiti = (r, risposta, extra = {}) => Object.entries(r.offerte).map(([quadro, offerta]) => ({ offerta, risposta, ...extra[quadro] }));
const corriere = (spedizione_eur) => ({ modo: 'spedizione', spedizione_eur });
const costi = async (r) => Object.fromEntries((await q('select quadro, spedizione_eur::float as costo from public.offerte where richiesta_id = $1 order by quadro', [r.id])).map((o) => [o.quadro, o.costo]));
const consegna = (tipo, r, offerte, stato, modo = 'ritiro') => q('select public.aggiorna_spedizione($1, null, $2, $3, $4, $5, $6, null, null, null, null, null)', [randomUUID(), tipo, r.id, offerte, modo, stato]);
const stati = async (utente = ANNA) => Object.fromEntries((await q('select public.leggi_sconti($1) as r', [utente]))[0].r.map((s) => [s.tipo, s.stato]));
const sblocca = async () => (await q("select public.sblocca_sconti($1, array['x'], array['p1']) as r", [ANNA]))[0].r.nuovi;

/** A commission from Anna, by a plain insert as the Worker does. */
async function commissione(extra = {}) {
  const riga = { name: 'Anna', email: 'anna@example.com', utente_id: ANNA, risposte: '{}', tecnica: 'olio', stima_eur: 100, stima: '{}', consegna: 'spedizione', ...extra };
  const campi = Object.keys(riga);
  return (await q(`insert into public.commission_requests (${campi.join(', ')}) values (${campi.map((_, i) => `$${i + 1}`).join(', ')}) returning id, numero`, Object.values(riga)))[0];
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
    if (file === QUESTA) {
      // Two requests from before, answered without a delivery and with no address.
      for (const [id, nome] of [[ANNA, 'Anna'], [BRUNO, 'Bruno']]) {
        await q('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())', [id, `${nome.toLowerCase()}@example.com`]);
        await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
      }
      vecchie = [];
      for (const slug of ['v1', 'v2']) {
        const [{ r }] = await q('select public.invia_richiesta($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), 'Bruno', 'bruno@example.com', JSON.stringify([{ slug, numero: 1, titolo: slug, prezzo_eur: 100 }]), BRUNO]);
        const [o] = await q('select id from public.offerte where richiesta_id = $1', [r.richiesta]);
        await q('select public.rispondi_con_email($1, $2, $3, null, null, $4::jsonb)', [randomUUID(), 'acquisto', r.richiesta, JSON.stringify([{ offerta: o.id, risposta: 'accettata' }])]);
        vecchie.push({ id: r.richiesta, offerte: { [slug]: o.id } });
      }
    }
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('every offer has its own number, the ones from before too, and a second send keeps it (D403)', async () => {
  await prova(async () => {
    const prima = await q('select numero from public.purchase_requests');
    assert.equal(prima.length, 2);
    const id = randomUUID();
    const r = await offre({ a: 100, b: 50 }, { id });
    assert.equal((await offre({ a: 100, b: 50 }, { id })).numero, r.numero);
    const c = await commissione({ numero: 'AAAAAA' });
    const tutti = [...prima.map((x) => x.numero), r.numero, c.numero];
    for (const n of tutti) assert.match(n, NUMERO);
    assert.equal(new Set(tutti).size, 4);
  });
});

test('a request from before is paid as it was: no delivery, no cost, no address (D400, D401)', async () => {
  await prova(async () => {
    const [r] = vecchie;
    const [{ p }] = await q("select public.dichiara_pagamento($1, 'acquisto', $2, 'iban', $3) as p", [BRUNO, r.id, Object.values(r.offerte)]);
    assert.equal(Number(p.importo_eur), 100);
    await risponde('acquisto', r.id, { esiti: esiti(r, 'pagata') });
    await consegna('acquisto', r, Object.values(r.offerte), 'spedita', 'spedizione');
    assert.deepEqual(await q('select consegna_modo, spedizione_eur::float from public.offerte where richiesta_id = $1', [r.id]), [{ consegna_modo: null, spedizione_eur: 0 }]);
  });
});

test('her answer says how it is delivered; one parcel is shared to the cent, and paid with the painting (D401)', async () => {
  await prova(async () => {
    const r = await offre({ a: 100, b: 50, c: 30 });
    const id = randomUUID();
    const dati = { id, esiti: esiti(r, 'accettata', { c: { risposta: 'rifiutata' } }), consegna: corriere(18.51) };
    assert.equal((await risponde('acquisto', r.id, dati)).gia, false);
    assert.deepEqual(await costi(r), { a: 9.26, b: 9.25, c: 0 });
    assert.deepEqual(await q('select consegna from public.risposte where id = $1', [id]), [{ consegna: { modo: 'spedizione', spedizione_eur: 18.51 } }]);
    // The same answer again changes nothing, whatever it says.
    assert.equal((await risponde('acquisto', r.id, { ...dati, consegna: corriere(5) })).gia, true);
    assert.deepEqual(await costi(r), { a: 9.26, b: 9.25, c: 0 });
    const paga = async (...quadri) => Number((await q("select public.dichiara_pagamento($1, 'acquisto', $2, 'paypal', $3) as p", [ANNA, r.id, quadri.map((s) => r.offerte[s])]))[0].p.importo_eur);
    assert.deepEqual([await paga('a'), await paga('a', 'b')], [109.26, 59.25]);
  });
});

test('an answer with a price needs the delivery, and only that one has it (D401)', async () => {
  await prova(async () => {
    const r = await offre({ a: 100 });
    for (const storta of [null, {}, { modo: 'spedizione' }, corriere(-1), corriere(10_000), { modo: 'ritiro', spedizione_eur: 5 }, { modo: 'piccione', spedizione_eur: 0 }]) {
      assert.equal(await errore(() => risponde('acquisto', r.id, { esiti: esiti(r, 'accettata'), consegna: storta })), 'consegna', JSON.stringify(storta));
    }
    assert.equal(await errore(() => risponde('acquisto', r.id, { esiti: esiti(r, 'rifiutata'), consegna: corriere(5) })), 'consegna');
    assert.equal(await errore(() => risponde('acquisto', r.id, { esiti: esiti(r, 'rifiutata') })), null);
    assert.equal(await errore(() => risponde('acquisto', r.id, { esiti: esiti(r, 'accettata'), consegna: { modo: 'mano', spedizione_eur: 0 } })), null);
    const c = await commissione({ recapito: JSON.stringify(CASA) });
    assert.equal(await errore(() => risponde('commissione', c.id, { risposta: 'controproposta', importo: 300 })), 'consegna');
    await risponde('commissione', c.id, { risposta: 'controproposta', importo: 300, consegna: corriere(20.5) });
    const [{ p }] = await q("select public.dichiara_pagamento($1, 'commissione', $2, 'iban') as p", [ANNA, c.id]);
    assert.equal(Number(p.importo_eur), 320.5);
  });
});

test('the discount is raised up to 15%, on the painting only (D402)', async () => {
  await prova(async () => {
    await q("update public.sconti set sbloccato_il = now() where utente_id = $1 and tipo = 'diario'", [ANNA]);
    const r = await offre({ a: 200, b: 50 });
    const sconto = async () => q('select tipi, percento, regalo, sconto_eur::float as sconto, o.quadro, o.offerta_eur::float as offerta from public.sconti_offerta join public.offerte o on o.id = offerta_id');
    assert.deepEqual(await sconto(), [{ tipi: ['diario'], percento: 5, regalo: 0, sconto: 10, quadro: 'a', offerta: 190 }]);
    const con = (extra) => () => risponde('acquisto', r.id, { esiti: esiti(r, 'accettata', extra), consegna: corriere(12) });
    assert.equal(await errore(con({ a: { sconto: 5 } })), 'sconto a', 'not less, nor the same');
    assert.equal(await errore(con({ a: { sconto: 20 } })), 'sconto a');
    assert.equal(await errore(con({ b: { sconto: 15 } })), 'sconto b', 'one painting has it');
    await con({ a: { sconto: 15 } })();
    assert.deepEqual(await sconto(), [{ tipi: ['diario'], percento: 15, regalo: 10, sconto: 30, quadro: 'a', offerta: 170 }]);
    assert.deepEqual(await q("select importo_eur::float as importo, spedizione_eur::float as costo from public.offerte where richiesta_id = $1 and quadro = 'a'", [r.id]), [{ importo: 170, costo: 6 }]);
    assert.equal(await errore(con({ a: { sconto: 15 } })), 'stato a', 'answered');

    // From nothing, all of it is hers; an amount of their own has no price to take it from.
    const nuovo = await offre({ c: 100 }, { utente: BRUNO, email: 'bruno@example.com' });
    await risponde('acquisto', nuovo.id, { esiti: esiti(nuovo, 'accettata', { c: { sconto: 10 } }), consegna: corriere(0) });
    assert.deepEqual((await sconto()).find((s) => s.quadro === 'c'), { tipi: [], percento: 10, regalo: 10, sconto: 10, quadro: 'c', offerta: 90 });
    assert.deepEqual(await stati(BRUNO), { quadri: 'bloccato', newsletter: 'bloccato', diario: 'bloccato' });
  });
});

test('the address comes with a commission, is Marina\'s to read, and follows the account (D400)', async () => {
  await prova(async () => {
    const c = await commissione({ utente_id: null, recapito: JSON.stringify(CASA) });
    assert.deepEqual(await q('select recapito from public.commission_requests where id = $1', [c.id]), [{ recapito: null }]);
    const indirizzo = () => q('select via, note, utente_id from public.indirizzi where commissione_id = $1', [c.id]);
    assert.deepEqual(await indirizzo(), [{ via: 'Via Roma 1', note: 'Citofono Rossi', utente_id: null }]);
    await q('update public.commission_requests set utente_id = $1 where id = $2', [ANNA, c.id]);
    assert.equal((await indirizzo())[0].utente_id, ANNA);
    const togli = () => q("select public.salva_indirizzo($1, 'commissione', $2, null)", [ANNA, c.id]);
    assert.equal(await errore(togli), 'stato', 'she has not answered yet');
    await q("update public.indirizzi set aggiornato_il = now() - interval '90 days'");
    assert.deepEqual(await q('select public.pulisci_indirizzi() as n'), [{ n: 0 }]);
    await risponde('commissione', c.id, { risposta: 'rifiutata' });
    assert.equal(await errore(togli), null);
    assert.deepEqual(await q('select public.pulisci_indirizzi() as n'), [{ n: 1 }]);
  });
});

test('after the first complete order nothing more is unlocked; what was unlocked stays (D402)', async () => {
  for (const modo of ['ritiro', 'mano', 'spedizione']) {
    await prova(async () => {
      await q("update public.sconti set sbloccato_il = now() where utente_id = $1 and tipo = 'quadri'", [ANNA]);
      const r = await offre({ a: 100, b: 50 });
      await q("insert into public.preferenze (id, diario) values ($1, '[\"p1\"]') on conflict (id) do update set diario = excluded.diario", [ANNA]);
      await risponde('acquisto', r.id, { esiti: esiti(r, 'accettata'), consegna: { modo, spedizione_eur: 0 } });
      await risponde('acquisto', r.id, { esiti: esiti(r, 'pagata') });
      const arriva = async (quadro, stato = 'consegnata') => consegna('acquisto', r, [r.offerte[quadro]], stato, modo);
      await arriva('a');
      assert.deepEqual(await stati(), { quadri: 'usato', newsletter: 'bloccato', diario: 'bloccato' }, 'one painting is still to come');
      await arriva('b');
      assert.deepEqual(await stati(), { quadri: 'usato', newsletter: 'chiuso', diario: 'chiuso' });
      assert.deepEqual(await sblocca(), [], 'whatever the page asks');
      assert.deepEqual(await stati(BRUNO), { quadri: 'bloccato', newsletter: 'bloccato', diario: 'bloccato' });
      // A wrong press put right opens it again.
      await arriva('b', 'preparazione');
      assert.deepEqual(await sblocca(), ['diario']);
      await arriva('b');
      assert.deepEqual(await stati(), { quadri: 'usato', newsletter: 'chiuso', diario: 'libero' });
    });
  }
  await prova(async () => {
    const c = await commissione();
    await risponde('commissione', c.id, { risposta: 'accettata', consegna: { modo: 'mano', spedizione_eur: 0 } });
    await risponde('commissione', c.id, { risposta: 'pagata' });
    await consegna('commissione', c, null, 'consegnata', 'mano');
    assert.equal((await stati()).quadri, 'chiuso', 'a commission is an order too');
  });
});

test('only the Worker can answer, and nobody calls the parts (ADR-002)', async () => {
  const puo = async (ruolo) => (await q("select p.proname as n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('numero_ordine', 'metti_numero', 'regala_sconto', 'rispondi_con_consegna', 'sposta_recapito', 'ordine_concluso') and has_function_privilege($1, p.oid, 'execute')", [ruolo])).map((r) => r.n);
  assert.deepEqual(await puo('service_role'), ['rispondi_con_consegna']);
  for (const ruolo of ['anon', 'authenticated']) assert.deepEqual(await puo(ruolo), []);
});
