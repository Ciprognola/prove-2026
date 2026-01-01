// 0.9.1-T8 (D398): a payment confirmed by mistake is taken back. Same throwaway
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
/** The function's word, with the transaction still usable afterwards. */
async function rifiuto(fn) {
  await admin.query('savepoint s');
  const errore = await fn().then(() => null, (e) => [e.message, e.detail].filter(Boolean).join(' '));
  await admin.query('rollback to savepoint s');
  return errore;
}

async function chiedi(quadri, nome = 'anna', utente = ANNA) {
  const items = JSON.stringify(quadri.map((slug, i) => ({ slug, numero: i + 1, titolo: slug, prezzo_eur: 100 })));
  const [{ r }] = await q('select public.invia_richiesta($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), nome, `${nome}@example.com`, items, utente]);
  return { id: r.richiesta, offerte: (await q('select id from public.offerte where richiesta_id = $1 order by quadro', [r.richiesta])).map((o) => o.id) };
}
const rispondi = (r, risposta, extra = {}) =>
  q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, null)', [randomUUID(), r.id, JSON.stringify(r.offerte.map((offerta) => ({ offerta, risposta, ...extra })))]);
const annulla = async (r, { id = randomUUID(), tipo = 'acquisto', offerte = r.offerte, testo = 'Per errore' } = {}) =>
  (await q('select public.annulla_pagamento($1, null, $2, $3, $4, $5) as r', [id, tipo, r.id, offerte, testo]))[0].r;
const offerta = async (id) => (await q('select *, riservata_fino > now() + interval \'71 hours\' as tenuta from public.offerte where id = $1', [id]))[0];
const sposta = (r, stato) => q("select public.aggiorna_spedizione($1, null, 'acquisto', $2, $3, 'spedizione', $4)", [randomUUID(), r.id, r.offerte, stato]);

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
  await q("insert into auth.users (id, email) values ($1, 'anna@example.com')", [ANNA]);
  await q("insert into public.profili (id, nome) values ($1, 'Anna')", [ANNA]);
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('it goes back to what she had decided, with the word of the buyer kept, once per press', async () => {
  await prova(async () => {
    const r = await chiedi(['a']);
    await rispondi(r, 'controproposta', { importo_eur: 80 });
    await q("select public.dichiara_pagamento($1, 'acquisto', $2, 'iban', $3)", [ANNA, r.id, r.offerte]);
    await rispondi(r, 'pagata');
    await sposta(r, 'preparazione');
    const id = randomUUID();
    assert.deepEqual(await annulla(r, { id }), { gia: false, risposte: [id], quadri: ['a'] });
    const o = await offerta(r.offerte[0]);
    assert.deepEqual([o.stato, o.pagata_il, Number(o.importo_eur), o.pagamento_metodo, o.tenuta], ['controproposta', null, 80, 'iban', true]);
    assert.equal((await q('select 1 from public.spedizioni')).length, 0);
    assert.deepEqual(await q("select tipo, testo, email_stato from public.risposte where id = $1", [id]), [{ tipo: 'messaggio', testo: 'Per errore', email_stato: 'da-inviare' }]);
    assert.equal((await annulla(r, { id })).gia, true);
    // Then the money does arrive.
    await rispondi(r, 'pagata');
    assert.equal((await offerta(r.offerte[0])).stato, 'pagata');
  });
});

test('who had 14 days that are over still has 72 hours to pay', async () => {
  await prova(async () => {
    const r = await chiedi(['a']);
    await rispondi(r, 'accettata');
    await rispondi(r, 'pagata');
    await q("update public.offerte set riservata_fino = now() - interval '20 days', pagabile_fino = now() - interval '8 days'");
    await annulla(r);
    const o = await offerta(r.offerte[0]);
    assert.deepEqual([o.stato, o.tenuta], ['accettata', true]);
  });
});

test('not once it has left, nor what is not paid, nor of another request; nothing is half done', async () => {
  await prova(async () => {
    const r = await chiedi(['a', 'b']);
    await rispondi(r, 'accettata');
    assert.equal(await rifiuto(() => annulla(r)), 'stato a');
    await rispondi(r, 'pagata');
    await sposta({ ...r, offerte: [r.offerte[1]] }, 'spedita');
    assert.equal(await rifiuto(() => annulla(r)), 'stato b');
    assert.equal((await offerta(r.offerte[0])).stato, 'pagata');
    assert.equal(await rifiuto(() => annulla(r, { offerte: [randomUUID()] })), 'non_trovata');
    assert.equal(await rifiuto(() => annulla(r, { offerte: null })), 'risposta');
    assert.equal(await rifiuto(() => annulla(r, { testo: ' ' })), 'testo');
    await annulla(r, { offerte: [r.offerte[0]] });
    assert.deepEqual([(await offerta(r.offerte[0])).stato, (await offerta(r.offerte[1])).stato], ['accettata', 'pagata']);
  });
});

test('who was told that they missed the painting stays out', async () => {
  await prova(async () => {
    const r = await chiedi(['a']);
    const altra = await chiedi(['a'], 'bruno', null);
    await rispondi(r, 'accettata');
    await rispondi(r, 'pagata');
    await annulla(r);
    assert.equal((await offerta(altra.offerte[0])).stato, 'superata');
  });
});

test('a commission too; the browser roles cannot call it', async () => {
  await prova(async () => {
    const colonne = { name: 'Anna', email: 'anna@example.com' };
    const [{ id }] = await q(
      `insert into public.commission_requests (name, email, tecnica, risposte, stima, stima_eur, consegna, cap, foto_path)
       values ($1, $2, 'olio', '{}', '{}', 150, 'ritiro', '00100', '2026-12/' || gen_random_uuid() || '.jpg') returning id`,
      Object.values(colonne),
    );
    const comm = (risposta) => q('select public.rispondi_commissione($1, $2, null, $3)', [randomUUID(), id, risposta]);
    await comm('accettata');
    await comm('pagata');
    assert.deepEqual((await annulla({ id }, { tipo: 'commissione', offerte: null })).quadri, []);
    const [c] = await q('select stato, pagata_il, importo_eur from public.commission_requests where id = $1', [id]);
    assert.deepEqual([c.stato, c.pagata_il, Number(c.importo_eur)], ['accettata', null, 150]);
    for (const ruolo of ['anon', 'authenticated']) {
      const [{ puo }] = await q("select has_function_privilege($1, 'public.annulla_pagamento(uuid, uuid, text, uuid, uuid[], text)', 'execute') as puo", [ruolo]);
      assert.equal(puo, false);
    }
  });
});

test('a commission can be taken back while she paints it, not once it is ready; a painting for sale is never painted (D512)', async () => {
  await prova(async () => {
    const [{ id }] = await q(
      `insert into public.commission_requests (name, email, risposte, tecnica, stima_eur, stima, consegna, foto_path, stato, importo_eur, status, utente_id)
       values ('Anna', 'anna@example.com', '{}', 'acrilico', 100, '{}', 'ritiro', '2026-12/${randomUUID()}.jpg', 'accettata', 100, 'answered', $1) returning id`,
      [ANNA],
    );
    const paga = () => q("select public.rispondi_commissione($1, $2, null, 'pagata', null, null)", [randomUUID(), id]);
    const segna = (stato) => q("select public.aggiorna_spedizione($1, null, 'commissione', $2, null, 'ritiro', $3)", [randomUUID(), id, stato]);
    const riga = async () => (await q('select c.stato, s.stato as passo from public.commission_requests c left join public.spedizioni s on s.commissione_id = c.id where c.id = $1', [id]))[0];
    const togli = () => annulla({ id }, { tipo: 'commissione', offerte: null });
    assert.equal(await rifiuto(() => segna('pittura')), 'stato', 'not before it is paid');
    await paga();
    await segna('pittura');
    assert.deepEqual(await riga(), { stato: 'pagata', passo: 'pittura' });
    await togli();
    assert.deepEqual(await riga(), { stato: 'accettata', passo: null });
    await paga();
    for (const stato of ['preparazione', 'pittura', 'preparazione', 'pronta']) await segna(stato);
    assert.equal(await rifiuto(togli), 'stato');

    const r = await chiedi(['a']);
    await rispondi(r, 'accettata');
    await rispondi(r, 'pagata');
    assert.equal(await rifiuto(() => sposta(r, 'pittura')), 'risposta');
  });
});
