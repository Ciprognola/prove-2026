import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTESA_TOKEN_MS,
  ATTESE_MS,
  CHIAVE_VISITA,
  NOME_DB,
  NOME_STORE,
  TENTATIVI_MASSIMI,
  adotta,
  aggiornaQuadro,
  classifica,
  creaArchivio,
  daInviare,
  diVisitaPrecedente,
  dopoTentativo,
  inviaJson,
  inviaOra,
  inviaScadute,
  nonPiuInVendita,
  nuovoId,
  nuovoRecord,
  prossimaRipresa,
  prossimaScadenza,
  siOffre,
  tokenPerRecord,
  tokenSicuro,
  visitaCorrente,
} from './posta-in-uscita.mjs';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MINUTO = 60_000;
const ORA = Date.UTC(2026, 11, 4, 9, 0, 0);

/** A small in-memory IndexedDB with one store keyed by `id`: enough for the module. */
function falsoIndexedDB({ rompi = null } = {}) {
  const dati = new Map();
  const richiesta = (fn) => {
    const r = {};
    queueMicrotask(() => {
      try {
        r.result = fn();
        r.onsuccess?.();
      } catch (error) {
        r.error = error;
        r.onerror?.();
      }
    });
    return r;
  };
  let creato = false;
  const indexedDB = {
    aperture: [],
    open(nome, versione) {
      indexedDB.aperture.push([nome, versione]);
      const r = {};
      queueMicrotask(() => {
        if (rompi === 'open') {
          r.error = new Error('boom');
          r.onerror?.();
          return;
        }
        r.result = {
          objectStoreNames: { contains: () => creato },
          createObjectStore(n, opzioni) {
            assert.equal(n, NOME_STORE);
            assert.deepEqual(opzioni, { keyPath: 'id' });
            creato = true;
          },
          close() {},
          transaction() {
            const tx = {};
            tx.objectStore = () => ({
              put: (valore) =>
                richiesta(() => {
                  if (rompi === 'put') throw new Error('quota');
                  dati.set(valore.id, valore);
                  return valore.id;
                }),
              get: (id) => richiesta(() => dati.get(id)),
              getAll: () => richiesta(() => [...dati.values()]),
              delete: (id) => richiesta(() => void dati.delete(id)),
            });
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
        };
        r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
  return { indexedDB, dati };
}

const record = (extra = {}, { ora = ORA, ...campi } = {}) => ({
  ...nuovoRecord({ id: 'a', tipo: 'messaggio', visita: 'v1', esito: 'riprova', dati: { id_browser: 'a', message: 'ciao', started_at: '123', website: '' }, ...campi }, ora),
  ...extra,
});

async function conRecord(...records) {
  const { indexedDB, dati } = falsoIndexedDB();
  const archivio = creaArchivio({ indexedDB });
  for (const r of records) await archivio.aggiungi(r);
  return { archivio, dati, indexedDB };
}

// --- The id ---------------------------------------------------------------------

test('the browser id is a lowercase v4 UUID, also without randomUUID', () => {
  assert.match(nuovoId(), UUID_V4);
  const senza = { getRandomValues: (a) => crypto.getRandomValues(a) };
  assert.match(nuovoId(senza), UUID_V4);
  assert.match(nuovoId({ getRandomValues: (a) => a.fill(0xff) }), UUID_V4);
  assert.notEqual(nuovoId(senza), nuovoId(senza));
});

// --- The classification -----------------------------------------------------------

test('one table classifies every answer (D211)', () => {
  assert.equal(classifica(201), 'ok');
  assert.equal(classifica(429), 'limite');
  for (const s of ['rete', 500, 502, 503, 504, 599, 408, 200, 303]) assert.equal(classifica(s), 'riprova', String(s));
  for (const s of [400, 401, 403, 404, 405, 409, 413, 422]) assert.equal(classifica(s), 'rifiutata', String(s));
});

const risposta = (status, body = { ok: status === 201 }) => ({ status, json: async () => body });

test('a JSON attempt carries the token and tells the status and the body', async () => {
  let visto;
  const esito = await inviaJson('/api/contact', { a: 1 }, {
    token: async () => 'tok',
    fetch: async (url, init) => {
      visto = { url, init };
      return risposta(400, { ok: false, errors: { email: 'email_invalid' } });
    },
  });
  assert.equal(visto.url, '/api/contact');
  assert.equal(visto.init.method, 'POST');
  assert.deepEqual(visto.init.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer tok' });
  assert.equal(visto.init.body, '{"a":1}');
  assert.deepEqual(esito, { esito: 'rifiutata', status: 400, body: { ok: false, errors: { email: 'email_invalid' } } });
});

test('a network error, a timeout and a body that is not JSON never throw', async () => {
  const giu = await inviaJson('/x', {}, { fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
  assert.deepEqual(giu, { esito: 'riprova', status: 'rete', body: null });
  const lento = await inviaJson('/x', {}, {
    timeoutMs: 15,
    fetch: (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
  });
  assert.deepEqual(lento, { esito: 'riprova', status: 'rete', body: null });
  const html = await inviaJson('/x', {}, { fetch: async () => ({ status: 504, json: async () => Promise.reject(new Error('html')) }) });
  assert.deepEqual(html, { esito: 'riprova', status: 504, body: null });
});

// --- The token ------------------------------------------------------------------

test('the token wrapper: a value, none, one that throws, one that hangs: never an error', async () => {
  assert.equal(ATTESA_TOKEN_MS, 2000);
  assert.equal(await tokenSicuro(async () => 'tok'), 'tok');
  assert.equal(await tokenSicuro(async () => null), null);
  assert.equal(await tokenSicuro(async () => undefined), null);
  assert.equal(await tokenSicuro(async () => Promise.reject(new Error('chunk missing'))), null);
  assert.equal(
    await tokenSicuro(() => {
      throw new Error('sync');
    }),
    null,
  );
  assert.equal(await tokenSicuro(() => new Promise(() => {}), { attesaMs: 10 }), null);
});

test('with a token that hangs, the request still goes, without it', async () => {
  let visto;
  await inviaJson('/x', {}, { token: () => new Promise(() => {}), attesaTokenMs: 10, fetch: async (_url, init) => ((visto = init), risposta(201)) });
  assert.deepEqual(visto.headers, { 'Content-Type': 'application/json' });
});

// --- The visit ------------------------------------------------------------------

const sessione = (iniziale = {}) => {
  const m = new Map(Object.entries(iniziale));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)) };
};

test('the visit id is made once per browser session', () => {
  const s = sessione();
  let n = 0;
  const nuovo = () => `v${++n}`;
  assert.equal(visitaCorrente(() => s, nuovo), 'v1');
  assert.equal(visitaCorrente(() => s, nuovo), 'v1');
  assert.equal(s.getItem(CHIAVE_VISITA), 'v1');
  assert.equal(visitaCorrente(() => sessione(), nuovo), 'v2', 'a new session');
});

test('without sessionStorage a visit id is still given', () => {
  const lancia = () => {
    throw new Error('SecurityError');
  };
  assert.equal(visitaCorrente(lancia, () => 'x'), 'x');
});

test('a record of another visit is an earlier one, and is never sent by itself', () => {
  assert.equal(diVisitaPrecedente(record(), 'v1'), false);
  assert.equal(diVisitaPrecedente(record(), 'v2'), true);
  for (const motivo of ['online', 'avvio', 'scadenza']) assert.equal(daInviare(record(), { visita: 'v2', motivo, ora: ORA + 60 * MINUTO }), false, motivo);
});

// --- Back-off -------------------------------------------------------------------

test('a kept request goes with a token only when it is that account\'s (0.6-T9)', () => {
  const maria = { access_token: 'tm', user: { id: 'u-maria', email: 'maria@example.com' } };
  const luca = { access_token: 'tl', user: { id: 'u-luca', email: 'luca@example.com' } };
  const di = (utente, email) => record({}, { utente, dati: { email } });
  // Made signed in: that account only, whatever email was typed.
  assert.equal(tokenPerRecord(di('u-maria', 'maria@example.com'), maria), 'tm');
  assert.equal(tokenPerRecord(di('u-maria', 'altra@example.com'), maria), 'tm');
  assert.equal(tokenPerRecord(di('u-maria', 'maria@example.com'), luca), null);
  assert.equal(tokenPerRecord(di('u-maria', 'luca@example.com'), luca), null);
  // Made signed out: the account with the request's email.
  assert.equal(tokenPerRecord(di(null, ' Maria@Example.com '), maria), 'tm');
  assert.equal(tokenPerRecord(di(null, 'maria@example.com'), luca), null);
  // Kept before 0.6-T9 (no `utente`), no email, no session.
  assert.equal(tokenPerRecord({ dati: { email: 'maria@example.com' } }, maria), 'tm');
  assert.equal(tokenPerRecord({ dati: {} }, { access_token: 't', user: { id: 'u' } }), null);
  assert.equal(tokenPerRecord(di(null, 'maria@example.com'), null), null);
});

test('a new record keeps what it was given and waits 2 minutes', () => {
  const foto = new Blob(['f']);
  const r = record({}, { tipo: 'commissione', foto, anteprima: null });
  assert.equal(r.creataIl, '2026-12-04T09:00:00.000Z');
  assert.equal(r.tentativi, 0);
  assert.equal(r.prossimoTentativo, ORA + 2 * MINUTO);
  assert.equal(r.foto, foto);
  assert.equal('anteprima' in r, false);
  assert.equal('titoli' in r, false);
});

test('the waits are 2, then 10, then 30 minutes; after 10 automatic attempts there are no more', () => {
  assert.deepEqual(ATTESE_MS, [2 * MINUTO, 10 * MINUTO, 30 * MINUTO]);
  assert.equal(TENTATIVI_MASSIMI, 10);
  let r = record();
  const attese = [r.prossimoTentativo - ORA];
  for (let i = 1; i < 10; i++) {
    r = dopoTentativo(r, 'riprova', ORA);
    assert.equal(r.tentativi, i);
    attese.push(r.prossimoTentativo - ORA);
  }
  assert.deepEqual(attese.map((a) => a / MINUTO), [2, 10, 30, 30, 30, 30, 30, 30, 30, 30]);
  r = dopoTentativo(r, 'riprova', ORA);
  assert.equal(r.tentativi, 10);
  assert.equal(r.prossimoTentativo, null);
  assert.equal(daInviare(r, { visita: 'v1', motivo: 'online', ora: ORA + 1e12 }), false);
  assert.equal(prossimaScadenza([r], 'v1'), null);
});

test('a back-off is waited out; the connection coming back sends at once, except after a rate limit', () => {
  const quando = (r, motivo, ora = ORA + MINUTO) => daInviare(r, { visita: 'v1', motivo, ora });
  // 0.6-T8: a page load, a return to the page and the quick tries do not wait the back-off out; the timer does.
  assert.equal(quando(record(), 'avvio'), true);
  assert.equal(quando(record(), 'ripresa'), true);
  assert.equal(quando(record(), 'scadenza'), false);
  assert.equal(quando(record({ esito: 'limite' }), 'ripresa'), false);
  assert.equal(quando(record(), 'scadenza'), false);
  assert.equal(quando(record(), 'scadenza', ORA + 2 * MINUTO), true);
  assert.equal(quando(record(), 'online'), true);
  assert.equal(quando(record({ esito: 'limite' }), 'online'), false);
  assert.equal(quando(record({ esito: 'limite' }), 'avvio', ORA + 2 * MINUTO), true);
  assert.equal(quando(record({ sospesa: true }), 'online', ORA + 60 * MINUTO), false);
});

test('quick tries: close together while nothing reaches the site, farther apart when it answers with an error', () => {
  const rete = { esito: 'riprova', status: 'rete' };
  const errore = { esito: 'riprova', status: 503 };
  assert.deepEqual([0, 1, 2, 6, 7].map((n) => prossimaRipresa([rete], n)), [1000, 2000, 4000, 60_000, null]);
  assert.deepEqual([0, 1, 2, 3].map((n) => prossimaRipresa([rete, errore], n)), [3000, 10_000, 30_000, null]);
  assert.equal(prossimaRipresa([{ esito: 'riprova' }], 0), 3000);
  assert.equal(prossimaRipresa([{ esito: 'ok', status: 201 }, { esito: 'limite', status: 429 }], 0), null);
  assert.equal(prossimaRipresa([], 0), null);
});

test('the next attempt is the earliest of this visit', () => {
  const lista = [record({ id: 'a', prossimoTentativo: ORA + 30 }), record({ id: 'b', prossimoTentativo: ORA + 10 }), record({ id: 'c', visita: 'v0', prossimoTentativo: ORA }), record({ id: 'd', sospesa: true, prossimoTentativo: ORA })];
  assert.equal(prossimaScadenza(lista, 'v1'), ORA + 10);
  assert.equal(prossimaScadenza([], 'v1'), null);
});

test('adopted by "Invia ora", a record belongs to this visit and starts counting again', () => {
  const r = adotta(record({ tentativi: 10, prossimoTentativo: null, visita: 'v0' }), 'v1', 'riprova', ORA);
  assert.deepEqual([r.visita, r.tentativi, r.prossimoTentativo], ['v1', 0, ORA + 2 * MINUTO]);
});

test('a request that waits for its account goes when someone signs in, and only then (0.9.1-T11)', async () => {
  const { archivio, dati } = await conRecord(record());
  let esito = 'accesso';
  const inviati = [];
  const vai = (motivo, visita = 'v1') => inviaScadute({ archivio, invia: async (r) => (inviati.push(motivo), { esito }), visita, motivo, adesso: () => ORA + 60 * MINUTO });
  await vai('online');
  assert.deepEqual([dati.get('a').esito, dati.get('a').tentativi, dati.get('a').prossimoTentativo], ['accesso', 0, null]);
  assert.equal(prossimaScadenza([dati.get('a')], 'v1'), null);
  for (const motivo of ['online', 'ripresa', 'avvio', 'scadenza']) await vai(motivo);
  await vai('accesso', 'v2');
  assert.deepEqual(inviati, ['online']);
  esito = 'ok';
  await vai('accesso');
  assert.equal(dati.size, 0);
});

// --- Sending what is kept ---------------------------------------------------------

test('the same id goes with every retry, and the record goes once it arrives', async () => {
  const { archivio, dati } = await conRecord(record());
  let ora = ORA;
  const visti = [];
  const esiti = ['riprova', 'limite', 'ok'];
  const invia = async (r) => {
    visti.push([r.id, r.dati.id_browser, r.dati.started_at, r.dati.website]);
    return { esito: esiti.shift() };
  };
  for (let i = 0; i < 3; i++) {
    ora += 31 * MINUTO;
    await inviaScadute({ archivio, invia, visita: 'v1', motivo: 'scadenza', adesso: () => ora });
  }
  assert.deepEqual(visti, Array(3).fill(['a', 'a', '123', '']), 'same id, same started_at and honeypot');
  assert.equal(dati.size, 0);
});

test('automatic sending: due records of this visit only, in order, with the new back-off on failure', async () => {
  const { archivio, dati } = await conRecord(
    record({ id: 'b', creataIl: '2026-12-04T09:00:02.000Z' }),
    record({ id: 'a', creataIl: '2026-12-04T09:00:01.000Z' }),
    record({ id: 'vecchio', visita: 'v0' }),
  );
  const inviati = [];
  const eventi = await inviaScadute({ archivio, invia: async (r) => (inviati.push(r.id), { esito: 'riprova' }), visita: 'v1', motivo: 'online', adesso: () => ORA });
  assert.deepEqual(inviati, ['a', 'b']);
  assert.deepEqual(eventi.map((e) => [e.record.id, e.esito]), [['a', 'riprova'], ['b', 'riprova']]);
  // 0.6-T8: a failed try right after the reconnection does not use the automatic attempts up.
  assert.equal(dati.get('a').tentativi, 0);
  assert.equal(dati.get('a').prossimoTentativo, ORA + 2 * MINUTO);
  assert.equal(dati.get('vecchio').tentativi, 0);
  const dopo = ORA + 3 * MINUTO;
  await inviaScadute({ archivio, invia: async () => ({ esito: 'riprova' }), visita: 'v1', motivo: 'scadenza', adesso: () => dopo });
  assert.equal(dati.get('a').tentativi, 1);
  assert.equal(dati.get('a').prossimoTentativo, dopo + 10 * MINUTO);
});

test('a refused record goes and is not sent again; one that throws stays', async () => {
  const { archivio, dati } = await conRecord(record({ id: 'a' }), record({ id: 'b' }));
  await inviaScadute({
    archivio,
    visita: 'v1',
    motivo: 'online',
    adesso: () => ORA,
    invia: async (r) => {
      if (r.id === 'b') throw new Error('boom');
      return { esito: 'rifiutata', status: 409, body: { slugs: ['maiko'] } };
    },
  });
  assert.deepEqual([...dati.keys()], ['b']);
});

test('nothing is sent while offline', async () => {
  const { archivio } = await conRecord(record());
  let chiamate = 0;
  await inviaScadute({ archivio, invia: async () => (chiamate++, { esito: 'ok' }), visita: 'v1', motivo: 'online', adesso: () => ORA, inLinea: () => false });
  assert.equal(chiamate, 0);
});

test('a record removed while another was being sent is skipped, and one deleted in flight stays deleted', async () => {
  const { archivio, dati } = await conRecord(record({ id: 'a' }), record({ id: 'b' }));
  const inviati = [];
  await inviaScadute({
    archivio,
    visita: 'v1',
    motivo: 'online',
    adesso: () => ORA,
    invia: async (r) => {
      inviati.push(r.id);
      await archivio.togli('a');
      await archivio.togli('b');
      return { esito: 'riprova' };
    },
  });
  assert.deepEqual(inviati, ['a']);
  assert.equal(dati.size, 0);
});

test('"Invia ora" sends the earlier records; what does not arrive joins this visit', async () => {
  const { archivio, dati } = await conRecord(record({ id: 'a', visita: 'v0' }), record({ id: 'b', visita: 'v0', prossimoTentativo: null, tentativi: 10 }));
  const eventi = await inviaOra({ archivio, ids: ['a', 'b', 'gone'], invia: async (r) => ({ esito: r.id === 'a' ? 'ok' : 'riprova' }), visita: 'v1', adesso: () => ORA });
  assert.deepEqual(eventi.map((e) => e.esito), ['ok', 'riprova']);
  assert.deepEqual([...dati.keys()], ['b']);
  assert.deepEqual([dati.get('b').visita, dati.get('b').tentativi, dati.get('b').prossimoTentativo], ['v1', 0, ORA + 2 * MINUTO]);
});

test('"Invia ora" while offline tries nothing and keeps the records', async () => {
  const { archivio, dati } = await conRecord(record({ id: 'a', visita: 'v0' }));
  let chiamate = 0;
  const eventi = await inviaOra({ archivio, ids: ['a'], invia: async () => (chiamate++, { esito: 'ok' }), visita: 'v1', adesso: () => ORA, inLinea: () => false });
  assert.equal(chiamate, 0);
  assert.equal(eventi[0].esito, 'riprova');
  assert.equal(dati.get('a').visita, 'v1');
});

test('the saved painting follows its commission only', async () => {
  const fatti = [];
  const quadro = { quadroInviato: async (id) => fatti.push(['inviato', id]), quadroDaRiprendere: async (id) => fatti.push(['riprendi', id]) };
  for (const esito of ['ok', 'rifiutata', 'eliminata', 'riprova', 'limite']) await aggiornaQuadro({ id: esito, tipo: 'commissione' }, esito, quadro);
  await aggiornaQuadro({ id: 'm', tipo: 'messaggio' }, 'ok', quadro);
  await aggiornaQuadro({ id: 'r', tipo: 'richiesta' }, 'eliminata', quadro);
  assert.deepEqual(fatti, [['inviato', 'ok'], ['riprendi', 'rifiutata'], ['riprendi', 'eliminata']]);
});

test('a 409 names the paintings no longer for sale', () => {
  assert.deepEqual(nonPiuInVendita({ status: 409, body: { slugs: ['a', 2, 'b'] } }), ['a', 'b']);
  assert.deepEqual(nonPiuInVendita({ status: 400, body: { slugs: ['a'] } }), []);
  assert.deepEqual(nonPiuInVendita({ status: 409, body: null }), []);
});

// --- Storage ----------------------------------------------------------------------

test('the outbox has its own database; Blobs are kept as Blobs', async () => {
  const foto = new Blob(['foto'], { type: 'image/jpeg' });
  const { archivio, indexedDB } = await conRecord(record({ id: 'c' }, { tipo: 'commissione', foto }));
  assert.deepEqual(indexedDB.aperture[0], [NOME_DB, 1]);
  assert.equal(NOME_DB, 'casa-di-marina-posta');
  assert.notEqual(NOME_DB, 'casa-di-marina');
  assert.equal(NOME_STORE, 'uscita');
  assert.equal((await archivio.leggi('c')).foto, foto);
  assert.equal(await archivio.leggi('nessuno'), null);
});

test('rewriting only touches a record that is still there', async () => {
  const { archivio, dati } = await conRecord();
  assert.equal(await archivio.aggiorna(record()), false);
  assert.equal(dati.size, 0);
});

test('with no IndexedDB, or one that fails, nothing is kept and nothing throws', async () => {
  const lancia = {
    open() {
      throw new Error('SecurityError');
    },
  };
  for (const indexedDB of [null, undefined, lancia, falsoIndexedDB({ rompi: 'open' }).indexedDB, falsoIndexedDB({ rompi: 'put' }).indexedDB]) {
    const archivio = creaArchivio({ indexedDB });
    assert.equal(await archivio.aggiungi(record()), false);
    assert.deepEqual(await archivio.tutti(), []);
    assert.equal(await archivio.leggi('a'), null);
    assert.equal(await archivio.aggiorna(record()), false);
  }
  const senza = creaArchivio({ indexedDB: null });
  assert.equal(await senza.togli('a'), false);
  assert.deepEqual(await inviaScadute({ archivio: senza, invia: async () => ({ esito: 'ok' }), visita: 'v1', motivo: 'online' }), []);
});

test('the popup never lists another account\'s kept request to the one signed in (0.7-T9)', () => {
  assert.equal(siOffre({ utente: 'A' }, 'B'), false);
  assert.equal(siOffre({ utente: 'A' }, 'A'), true);
  assert.equal(siOffre({ utente: 'A' }, null), true);
  assert.equal(siOffre({ utente: null }, 'B'), true);
  assert.equal(siOffre({}, 'B'), true); // kept before 0.6-T9
});
