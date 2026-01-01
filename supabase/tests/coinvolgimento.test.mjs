// 0.8-T1 (ADR-016): shipments, the gift-wrap, the ♡ count and the site's counts,
// against a real Postgres. Same throwaway database as the other files: never point
// it at dev or prod.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { svuota } from './svuota.mjs';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const [ANNA, BRUNO] = [randomUUID(), randomUUID()];
const RETE = 'a'.repeat(64);

let admin;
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

async function richiesta(slugs, risposta = 'pagata') {
  const items = slugs.map((slug) => ({ slug, numero: 1, titolo: slug, prezzo_eur: 100 }));
  const id = (await q('select public.invia_richiesta($1, $2, $3, $4::jsonb, null, null, $5) as r', [randomUUID(), 'Anna', 'anna@example.com', JSON.stringify(items), ANNA]))[0].r.richiesta;
  const offerte = (await q('select id from public.offerte where richiesta_id = $1 order by quadro', [id])).map((o) => o.id);
  for (const r of risposta === 'pagata' ? ['accettata', 'pagata'] : [risposta]) {
    await q('select public.rispondi_richiesta($1, $2, null, $3::jsonb, $4)', [randomUUID(), id, JSON.stringify(offerte.map((offerta) => ({ offerta, risposta: r }))), 'Ok']);
  }
  return { id, offerte };
}
const muovi = async (r, dati = {}) => {
  const d = { id: randomUUID(), tipo: 'acquisto', offerte: r.offerte, modo: 'spedizione', stato: 'spedita', corriere: null, codice: null, link: null, oggetto: null, corpo: null, ...dati };
  return (await q('select public.aggiorna_spedizione($1, null, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) as r', [d.id, d.tipo, r.id, d.offerte, d.modo, d.stato, d.corriere, d.codice, d.link, d.oggetto, d.corpo]))[0].r;
};
const cuore = (quadro, browser, piace = true, rete = RETE) => q('select public.metti_cuore($1, $2, $3, $4)', [quadro, browser, rete, piace]);
const cuori = async () => Object.fromEntries((await q('select * from public.conta_cuori()')).map((r) => [r.quadro, r.cuori]));
const conta = (...voci) => q('select public.conta($1::jsonb)', [JSON.stringify(voci.map(([tipo, chiave]) => ({ tipo, chiave })))]);
const conteggi = async () => Object.fromEntries((await q('select tipo, chiave, n from public.conteggi')).map((r) => [`${r.tipo} ${r.chiave}`, r.n]));

before(async () => {
  admin = new pg.Client();
  await admin.connect();
  await svuota(admin);
  await admin.query("create schema auth; create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}')");
  for (const [ruolo, opzioni] of [['anon', ''], ['authenticated', ''], ['service_role', 'bypassrls']]) {
    const { rowCount } = await admin.query('select 1 from pg_roles where rolname = $1', [ruolo]);
    if (rowCount === 0) await admin.query(`create role ${ruolo} nologin noinherit ${opzioni}`);
  }
  await admin.query('grant usage on schema public to anon, authenticated, service_role');
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await admin.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  for (const [id, nome] of [[ANNA, 'Anna'], [BRUNO, 'Bruno']]) {
    await q('insert into auth.users (id, email) values ($1, $2)', [id, `${nome.toLowerCase()}@example.com`]);
    await q('insert into public.profili (id, nome) values ($1, $2)', [id, nome]);
  }
});

after(async () => {
  await svuota(admin);
  await admin.end();
});

test('a shipment moves for the paintings that travel together, once per tap', async () => {
  await prova(async () => {
    const r = await richiesta(['a', 'b']);
    const id = randomUUID();
    const email = { oggetto: 'Il tuo quadro è partito', corpo: 'Ciao Anna' };
    assert.deepEqual(await muovi(r, { id, corriere: ' BRT ', codice: 'X1', ...email }), { gia: false, risposta: id });
    assert.deepEqual(await muovi(r, { id, ...email }), { gia: true, risposta: id });
    assert.deepEqual(await q('select distinct modo, stato, corriere, codice from public.spedizioni'), [{ modo: 'spedizione', stato: 'spedita', corriere: 'BRT', codice: 'X1' }]);
    assert.equal((await q('select 1 from public.spedizioni_eventi')).length, 2);
    assert.deepEqual(await q("select id, richiesta_id, email_stato from public.risposte where tipo = 'spedizione'"), [{ id, richiesta_id: r.id, email_stato: 'da-inviare' }]);

    // One arrives first; a wrong tap can be put right; no email unless there is a text.
    assert.deepEqual(await muovi(r, { offerte: [r.offerte[0]], stato: 'consegnata' }), { gia: false, risposta: null });
    await muovi(r, { offerte: [r.offerte[0]], stato: 'preparazione' });
    assert.deepEqual((await q('select stato from public.spedizioni order by stato')).map((s) => s.stato), ['preparazione', 'spedita']);
    assert.equal((await q("select 1 from public.risposte where tipo = 'spedizione'")).length, 1);
  });
});

test('a commission has its shipment too', async () => {
  await prova(async () => {
    // The columns this test does not care about: dropped with the transaction.
    const vuoti = await q("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'commission_requests' and is_nullable = 'NO' and column_default is null");
    for (const { column_name } of vuoti) await admin.query(`alter table public.commission_requests alter column ${column_name} drop not null`);
    const [c] = await q("insert into public.commission_requests (name, email, utente_id, stato, importo_eur, pagata_il) values ('Anna', 'anna@example.com', $1, 'pagata', 200, now()) returning id", [ANNA]);
    await muovi(c, { tipo: 'commissione', offerte: null, modo: 'ritiro', stato: 'pronta', oggetto: 'È pronto', corpo: 'Ciao' });
    await muovi(c, { tipo: 'commissione', offerte: null, modo: 'ritiro', stato: 'consegnata' });
    assert.deepEqual(await q('select stato from public.spedizioni where commissione_id = $1', [c.id]), [{ stato: 'consegnata' }]);
    assert.equal((await q('select 1 from public.spedizioni_eventi')).length, 2);
    assert.equal(await errore(() => muovi(c, { tipo: 'commissione', modo: 'ritiro', stato: 'pronta', offerte: [randomUUID()] })), 'risposta');

    const apri = async (utente) => (await q("select public.apri_regalo($1, 'commissione', $2) as r", [utente, c.id]))[0].r;
    assert.deepEqual([await apri(BRUNO), await apri(ANNA), await apri(ANNA)], [false, true, false]);
  });
});

test('a shipment is refused when it cannot be', async () => {
  await prova(async () => {
    const r = await richiesta(['a']);
    const altra = await richiesta(['b'], 'accettata');
    assert.equal(await errore(() => muovi(altra)), 'stato b');
    assert.equal(await errore(() => muovi({ id: r.id, offerte: altra.offerte })), 'non_trovata');
    assert.equal(await errore(() => muovi({ id: randomUUID(), offerte: r.offerte })), 'non_trovata');
    for (const dati of [{ modo: 'ritiro' }, { stato: 'pronta' }, { stato: 'persa' }, { modo: 'ritiro', stato: 'pronta', codice: 'X1' }, { link: 'http://example.com' }, { codice: '<b>' }, { oggetto: 'solo' }, { offerte: null }, { offerte: [] }]) {
      assert.equal(await errore(() => muovi(r, dati)), 'risposta', JSON.stringify(dati));
    }
    assert.equal((await q('select 1 from public.spedizioni')).length, 0);
  });
});

const CASA = { destinatario: 'Anna Rossi', via: 'Via Roma 1', cap: '01100', citta: 'Viterbo', provincia: 'VT', telefono: '+39 333 1234567' };
const scrivi = (x, dati = CASA, utente = ANNA) => q("select public.salva_indirizzo($1, 'acquisto', $2, $3::jsonb)", [utente, x.id, dati && JSON.stringify(dati)]);
const indirizzi = async () => (await q('select via from public.indirizzi order by via')).map((r) => r.via);
const pulisci = async () => (await q('select public.pulisci_indirizzi() as n'))[0].n;

test('the address: only the buyer writes it, while there is something to deliver', async () => {
  await prova(async () => {
    const r = await richiesta(['a'], 'accettata');
    await scrivi(r);
    await scrivi(r, { ...CASA, via: 'Via Milano 2' });
    assert.deepEqual(await indirizzi(), ['Via Milano 2']);
    assert.equal(await errore(() => scrivi(r, CASA, BRUNO)), 'non_trovata');
    assert.equal(await errore(() => scrivi(r, null, BRUNO)), 'non_trovata');
    for (const dati of [{ ...CASA, cap: '1' }, { ...CASA, via: ' ' }, { ...CASA, provincia: '' }, { ...CASA, telefono: 'chiamami' }, { ...CASA, paese: 'Italia' }, {}]) {
      assert.equal(await errore(() => scrivi(r, dati)), 'risposta', JSON.stringify(dati));
    }
    assert.equal(await errore(() => scrivi(r, { ...CASA, paese: 'FR', cap: '75001', provincia: '' })), null);
    // Marina counts on it until it has left (0.9.1-T10, D400).
    assert.equal(await errore(() => scrivi(r, null)), 'stato');

    assert.equal(await errore(async () => scrivi(await richiesta(['b'], 'rifiutata'))), 'stato');
    const partito = await richiesta(['c']);
    await scrivi(partito);
    await muovi(partito);
    assert.equal(await errore(() => scrivi(partito)), 'stato', 'on its way');
    await scrivi(partito, null);
    assert.deepEqual(await indirizzi(), ['Via Milano 2'], 'the other one stays');
  });
});

test('the address goes with the account, and when it is no longer needed', async () => {
  await prova(async () => {
    const vecchio = (giorni) => q("update public.indirizzi set aggiornato_il = now() - make_interval(days => $1)", [giorni]);
    const r = await richiesta(['a']);
    await scrivi(r);
    await vecchio(300);
    assert.equal(await pulisci(), 0, 'paid and still to deliver');
    await muovi(r);
    await q("update public.spedizioni set aggiornata_il = now() - interval '40 days'");
    assert.equal(await pulisci(), 0, 'on its way');
    await muovi(r, { stato: 'consegnata' });
    assert.equal(await pulisci(), 0, 'just delivered');
    await q("update public.spedizioni set aggiornata_il = now() - interval '31 days'");
    assert.equal(await pulisci(), 1);

    const scaduta = await richiesta(['b'], 'accettata');
    await scrivi(scaduta);
    await q("update public.offerte set pagabile_fino = now() where quadro = 'b'");
    await vecchio(29);
    assert.equal(await pulisci(), 0);
    await vecchio(31);
    assert.equal(await pulisci(), 1, 'never paid');

    // Paid and still to deliver: only the link to the account goes (0.9-T8, D371). The unpaid one's goes whole.
    await scrivi(await richiesta(['c']), { ...CASA, via: 'Via Da Consegnare 1' });
    await scrivi(await richiesta(['d'], 'accettata'));
    const fatta = await richiesta(['e']);
    await scrivi(fatta);
    await muovi(fatta, { stato: 'consegnata' });
    await q('delete from auth.users where id = $1', [ANNA]);
    assert.deepEqual(await q('select via, utente_id from public.indirizzi'), [{ via: 'Via Da Consegnare 1', utente_id: null }]);
    await vecchio(300);
    assert.equal(await pulisci(), 0, 'still to deliver');
    await vecchio(366);
    assert.equal(await pulisci(), 1, 'a year at most');
    assert.equal((await q("select 1 from public.offerte where quadro = 'c'")).length, 1, 'the request stays');
  });
});

test('the gift is unwrapped once, by its owner, only when paid', async () => {
  await prova(async () => {
    const r = await richiesta(['a']);
    const altra = await richiesta(['b'], 'accettata');
    const apri = async (utente, x) => (await q("select public.apri_regalo($1, 'acquisto', $2, $3) as r", [utente, x.id, x.offerte]))[0].r;
    assert.equal(await apri(BRUNO, r), false);
    assert.equal(await apri(ANNA, altra), false);
    assert.equal(await apri(ANNA, r), true);
    assert.equal(await apri(ANNA, r), false);
  });
});

test('the buyer can say that it arrived, also without a profile (0.9.2-T7, D461)', async () => {
  await prova(async () => {
    const r = await richiesta(['a', 'b']);
    await muovi(r, { corriere: 'brt', codice: 'X1' });
    // As the Worker calls it from POST /api/account/regalo.
    const arrivata = (autore, offerta) => q("select public.aggiorna_spedizione(p_id => $1, p_autore => $2, p_tipo => 'acquisto', p_richiesta => $3, p_offerte => $4, p_modo => 'spedizione', p_stato => 'consegnata', p_corriere => 'brt', p_codice => 'X1', p_link => null)", [randomUUID(), autore, r.id, [offerta]]);
    await arrivata(ANNA, r.offerte[0]);
    assert.deepEqual((await q('select stato, corriere from public.spedizioni order by stato')), [{ stato: 'consegnata', corriere: 'brt' }, { stato: 'spedita', corriere: 'brt' }]);
    await arrivata(null, r.offerte[1]);
    assert.deepEqual(await q('select distinct stato from public.spedizioni'), [{ stato: 'consegnata' }]);
    assert.equal((await q("select 1 from public.risposte where tipo = 'spedizione'")).length, 0, 'no email');
  });
});

test('♡: an account counts while it stays, a signed-out one for 24 hours', async () => {
  await prova(async () => {
    const browser = randomUUID();
    await q(`insert into public.preferenze (id, piace) values ($1, '["a", "b", "a"]'), ($2, '["a"]')`, [ANNA, BRUNO]);
    await cuore('a', browser);
    await cuore('a', browser);
    assert.deepEqual(await cuori(), { a: 3, b: 1 });
    await cuore('a', browser, false);
    assert.deepEqual(await cuori(), { a: 2, b: 1 });

    await cuore('b', browser);
    await q("update public.cuori_ospiti set creato_il = now() - interval '23 hours'");
    await cuore('b', browser); // again: it does not last longer
    assert.equal((await cuori()).b, 2);
    await q("update public.cuori_ospiti set creato_il = now() - interval '24 hours'");
    assert.equal((await cuori()).b, 1);
    await cuore('a', browser);
    assert.equal((await q('select 1 from public.cuori_ospiti')).length, 1, 'the old row is deleted');

    await q('select public.togli_cuori($1)', [browser]);
    await q('update public.profili set chiuso_il = now() where id = $1', [BRUNO]);
    assert.deepEqual(await cuori(), { a: 1, b: 1 });
  });
});

test('♡: false clicks from one connection stop', async () => {
  await prova(async () => {
    for (let n = 0; n < 5; n += 1) await cuore('a', randomUUID());
    assert.equal(await errore(() => cuore('a', randomUUID())), 'limite');
    await cuore('a', randomUUID(), true, 'b'.repeat(64));
    for (let n = 0; n < 55; n += 1) await cuore(`q${n}`, randomUUID());
    assert.equal(await errore(() => cuore('altro', randomUUID())), 'limite');
  });
});

test('the counts are totals per day; what is not valid is left out', async () => {
  await prova(async () => {
    await conta(['pagina', 'home'], ['quadro', 'everest'], ['pagina', 'home']);
    await conta(['pagina', 'home'], ['pagina', '<b>'], ['persona', 'anna'], ['provenienza', 'www.facebook.com']);
    await q('select public.conta(null)');
    await conta(...Array.from({ length: 11 }, (_, n) => ['pagina', `p${n}`]));
    assert.deepEqual(await conteggi(), { 'pagina home': 2, 'quadro everest': 1, 'provenienza www.facebook.com': 1 });

    await q("insert into public.conteggi (giorno, tipo, chiave, n) values ('2020-01-01', 'pagina', 'home', 5), ('2020-01-02', 'pagina', 'home', 2), ('2020-01-02', 'pagina', 'ingresso', 9)");
    assert.deepEqual((await q("select public.leggi_conteggi('2020-01-01', '2020-01-02') as r"))[0].r, {
      totali: [{ tipo: 'pagina', chiave: 'ingresso', n: 9 }, { tipo: 'pagina', chiave: 'home', n: 7 }],
      giorni: [{ giorno: '2020-01-01', tipo: 'pagina', n: 5 }, { giorno: '2020-01-02', tipo: 'pagina', n: 11 }],
    });
    assert.deepEqual((await q("select public.leggi_conteggi('2019-01-01', '2019-01-02') as r"))[0].r, { totali: [], giorni: [] });
  });
});

test('invented keys cannot fill the table', async () => {
  await prova(async () => {
    await q("insert into public.conteggi (giorno, tipo, chiave) select (now() at time zone 'Europe/Rome')::date, 'campagna', 'c' || n from generate_series(1, 300) n");
    await conta(['campagna', 'nuova'], ['campagna', 'c1']);
    await conta(['campagna', 'nuova2']);
    const c = await conteggi();
    assert.deepEqual([c['campagna altro'], c['campagna c1'], c['campagna nuova']], [2, 2, undefined]);
  });
});

test('a stored request counts itself, and a fault in the counts loses no request', async () => {
  await prova(async () => {
    await richiesta(['a']);
    assert.deepEqual(await conteggi(), { 'richiesta acquisto': 1 });
    await admin.query('alter table public.conteggi rename to conteggi_guasti');
    await richiesta(['b']);
    assert.equal((await q('select 1 from public.purchase_requests')).length, 2);
  });
});

test('the Worker uses the functions and reads the shipments; the browser reaches nothing', async () => {
  await prova(async () => {
    const r = await richiesta(['a']);
    await admin.query('set local role service_role');
    await muovi(r);
    await cuore('a', randomUUID());
    await cuori();
    await conta(['pagina', 'home']);
    await scrivi(r, null);
    await q('select stato from public.spedizioni');
    await q('select via from public.indirizzi');
    for (const sql of ["update public.spedizioni set stato = 'consegnata'", 'select * from public.cuori_ospiti', 'select * from public.conteggi', "update public.indirizzi set via = 'x'", 'select public.pulisci_indirizzi()', 'update public.offerte set regalo_aperto_il = now()']) {
      assert.match(await errore(() => q(sql)), /permission denied/);
    }
    for (const ruolo of ['anon', 'authenticated']) {
      await admin.query(`reset role; set local role ${ruolo}`);
      for (const sql of ['select * from public.conta_cuori()', "select public.conta('[]')", 'select * from public.spedizioni', 'select * from public.indirizzi', "select public.leggi_conteggi('2020-01-01', '2020-01-02')"]) {
        assert.match(await errore(() => q(sql)), /permission denied/);
      }
    }
  });
});
