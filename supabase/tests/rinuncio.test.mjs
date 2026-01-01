// 0.9.4-T3 (D486): giving up a purchase frees its paintings, also when two people act at the
// same moment. Same throwaway database as the other files: never point it at dev or prod.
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


const PERSONE = { [ANNA]: 'anna@example.com', [BRUNO]: 'bruno@example.com' };
const rinuncia = (r, { id = randomUUID(), utente = ANNA, tipo = 'acquisto', testo = null, su = admin } = {}) =>
  su.query("select public.rispondi_da_cliente($1, $2, $3, $4, null, null, null, $5, 'rinuncia') as r", [id, utente, tipo, r, testo]).then(({ rows }) => rows[0].r);
const paga = (r, offerte, su = admin) => su.query("select public.dichiara_pagamento($1, 'acquisto', $2, 'iban', $3)", [ANNA, r, offerte]);
const risponde = (r, offerte, risposta, su = admin) =>
  su.query('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4)', [randomUUID(), r, JSON.stringify(offerte.map((offerta) => ({ offerta, risposta }))), 'Ciao']);
/** A purchase request; `offerte`: the ids by painting. */
async function richiesta(quadri, utente = ANNA, domanda = undefined) {
  const items = JSON.stringify(quadri.map((slug, i) => ({ slug, numero: i + 1, titolo: slug.toUpperCase(), prezzo_eur: 100, domanda })));
  const [{ r }] = await q('select public.invia_richiesta_con_sconti($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), 'Nome', PERSONE[utente], items, utente]);
  await q("update public.purchase_requests set status = 'read' where id = $1", [r.richiesta]);
  const righe = await q('select quadro, id from public.offerte where richiesta_id = $1', [r.richiesta]);
  return { id: r.richiesta, o: Object.fromEntries(righe.map((x) => [x.quadro, x.id])) };
}
const stati = async (r) => Object.fromEntries((await q('select quadro, stato from public.offerte where richiesta_id = $1 order by quadro', [r.id])).map((x) => [x.quadro, x.stato]));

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

test('all that is not paid is free at once, what still waits for her too, and she has nothing to do', async () => {
  await prova(async () => {
    const r = await richiesta(['a', 'b', 'c'], ANNA, 'Quanto pesa?');
    await risponde(r.id, [r.o.a, r.o.b], 'accettata');
    const id = randomUUID();
    assert.equal((await rinuncia(r.id, { id })).scritto, true);
    assert.deepEqual(await stati(r), { a: 'rinunciata', b: 'rinunciata', c: 'rinunciata' });
    const [resto] = await q('select count(*)::int as n from public.offerte where richiesta_id = $1 and (riservata_fino is not null or pagabile_fino is not null or domanda_chiusa_il is null)', [r.id]);
    assert.equal(resto.n, 0);
    assert.equal((await q('select status from public.purchase_requests where id = $1', [r.id]))[0].status, 'answered');
    assert.equal((await rinuncia(r.id, { id })).gia, true, 'the same press again');
    assert.equal(await rifiuto(() => rinuncia(r.id)), 'stato');
    // Someone else, and the same person again, can have them.
    const b = await richiesta(['a'], BRUNO);
    await risponde(b.id, [b.o.a], 'accettata');
    const ancora = await richiesta(['b']);
    await risponde(ancora.id, [ancora.o.b], 'accettata');
  });
});

test('after "Ho pagato" and after a confirmed payment Marina decides; the rest of the order is free', async () => {
  await prova(async () => {
    const r = await richiesta(['a', 'b', 'c']);
    await risponde(r.id, Object.values(r.o), 'accettata');
    await paga(r.id, [r.o.a]);
    await risponde(r.id, [r.o.b], 'pagata');
    await rinuncia(r.id);
    assert.deepEqual(await stati(r), { a: 'accettata', b: 'pagata', c: 'rinunciata' });
    assert.equal(await rifiuto(() => rinuncia(r.id)), 'stato', 'nothing left to give up');
    assert.equal(await rifiuto(() => rinuncia(r.id, { utente: BRUNO })), 'non_trovata');
  });
});

test('words with it are for her to read; a commission stays hers to close', async () => {
  await prova(async () => {
    const r = await richiesta(['a']);
    await risponde(r.id, [r.o.a], 'accettata');
    await rinuncia(r.id, { testo: 'Scusa' });
    assert.equal((await q('select status from public.purchase_requests where id = $1', [r.id]))[0].status, 'read');
    const [{ id }] = await q(
      `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path, stato, importo_eur, status, utente_id)
       values ('Anna', 'anna@example.com', '{}', 'acrilico', 100, '{}', 'ritiro', '2026-12/${randomUUID()}.jpg', 'accettata', 100, 'answered', $1) returning id`,
      [ANNA],
    );
    await rinuncia(id, { tipo: 'commissione' });
    assert.deepEqual((await q('select stato, status from public.commission_requests where id = $1', [id]))[0], { stato: 'accettata', status: 'read' });
  });
});

test('a commission that is paid and that she is painting cannot be given up (D510, D512)', async () => {
  await prova(async () => {
    const [{ id }] = await q(
      `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path, stato, importo_eur, status, utente_id)
       values ('Anna', 'anna@example.com', '{}', 'acrilico', 100, '{}', 'ritiro', '2026-12/${randomUUID()}.jpg', 'accettata', 100, 'answered', $1) returning id`,
      [ANNA],
    );
    const riga = async () => (await q('select c.stato, c.status, s.stato as passo from public.commission_requests c left join public.spedizioni s on s.commissione_id = c.id where c.id = $1', [id]))[0];
    const segna = (passo) => q("select public.aggiorna_spedizione($1, null, 'commissione', $2, null, 'ritiro', $3)", [randomUUID(), id, passo]);
    await q("select public.rispondi_commissione($1, $2, null, 'pagata', null, null)", [randomUUID(), id]);
    assert.equal(await rifiuto(() => rinuncia(id, { tipo: 'commissione' })), 'stato', 'paid, not begun');
    for (const passo of ['pittura', 'preparazione', 'pronta', 'consegnata']) {
      await segna(passo);
      for (const testo of [null, 'Ho cambiato idea']) assert.equal(await rifiuto(() => rinuncia(id, { tipo: 'commissione', testo })), 'stato', passo);
      assert.deepEqual(await riga(), { stato: 'pagata', status: 'answered', passo });
    }
    assert.equal((await q('select count(*)::int as n from public.messaggi_cliente where commissione_id = $1', [id]))[0].n, 0, 'she is not told of a "rinuncio" that does not count');
  });
});

test('who waits for the painting is told; who gave it up is not', async () => {
  await prova(async () => {
    const r = await richiesta(['a']);
    await risponde(r.id, [r.o.a], 'accettata');
    for (const email of Object.values(PERSONE)) assert.equal((await q("select public.chiedi_avviso('a', 'A', $1) as r", [email]))[0].r, 'ok');
    const pronti = () => q("select tipo, email from public.prendi_avvisi(array['a'])");
    assert.deepEqual(await pronti(), []);
    await rinuncia(r.id);
    assert.deepEqual(await pronti(), [{ tipo: 'ritorno', email: 'bruno@example.com' }]);
  });
});

test('two people at the same moment: the second one waits, then finds what the first one left', async () => {
  const altra = new pg.Client();
  await altra.connect();
  /** `prima` holds its transaction open while `seconda` arrives; answers the error of `seconda`, or null. */
  async function insieme(prima, seconda) {
    await admin.query('begin');
    await prima(admin);
    const dopo = seconda(altra).then(() => null, (e) => e.message);
    let ferma = false;
    for (let i = 0; i < 100 && !ferma; i++) {
      await new Promise((ok) => setTimeout(ok, 20));
      ferma = (await q("select 1 from pg_stat_activity where pid <> pg_backend_pid() and datname = current_database() and wait_event_type = 'Lock'")).length > 0;
    }
    assert.ok(ferma, 'the second one waits');
    await admin.query('commit');
    return dopo;
  }
  try {
    const casi = [
      // [first, second, error of the second, state of the painting]
      ['rinuncia', 'pagata', 'stato', 'rinunciata'],
      ['pagata', 'rinuncia', 'stato', 'pagata'],
      ['rinuncia', 'paga', 'stato', 'rinunciata'],
      ['paga', 'rinuncia', 'stato', 'accettata'],
      ['rinuncia', 'rinuncia', 'stato', 'rinunciata'],
    ];
    for (const [i, [prima, seconda, errore, stato]] of casi.entries()) {
      const r = await richiesta([`gara-${i}`]);
      const offerte = Object.values(r.o);
      await risponde(r.id, offerte, 'accettata');
      const mosse = { rinuncia: (su) => rinuncia(r.id, { su }), paga: (su) => paga(r.id, offerte, su), pagata: (su) => risponde(r.id, offerte, 'pagata', su) };
      assert.equal(await insieme(mosse[prima], mosse[seconda]), errore, `${prima}, ${seconda}`);
      assert.deepEqual(Object.values(await stati(r)), [stato], `${prima}, ${seconda}`);
    }
    // Marina says yes to someone else just as the first buyer gives up: free, then theirs, never both.
    const [a, b] = [await richiesta(['gara']), await richiesta(['gara'], BRUNO)];
    await risponde(a.id, [a.o.gara], 'accettata');
    assert.equal(await insieme((su) => rinuncia(a.id, { su }), (su) => risponde(b.id, [b.o.gara], 'accettata', su)), null);
    assert.deepEqual([await stati(a), await stati(b)], [{ gara: 'rinunciata' }, { gara: 'accettata' }]);
  } finally {
    await altra.end();
  }
});
