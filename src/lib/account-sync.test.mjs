import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHIAVE_AIUTO,
  CHIAVE_DA_SALVARE,
  CHIAVE_UNITO,
  LIMITI,
  creaSync,
  decidiAvvio,
  dimenticaUnione,
  limita,
  normalizza,
  unisci,
} from './account-sync.mjs';
import { createPreferenze, readPreferenze, STORAGE_KEY, VERSION } from './quadri-preferenze.mjs';

const UTENTE = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => delete data[k],
    data,
  };
}

const vuoto = { piace: [], carrello: [], visti: [], diario: [], aiuto_muro: false };

test('limita: strings only, first of each kept, the most recent max', () => {
  assert.deepEqual(limita(['a', 'b', 'a', 3, '', null, 'c'], 10), ['a', 'b', 'c']);
  assert.deepEqual(limita(['a', 'b', 'c', 'd'], 2), ['c', 'd']);
  assert.deepEqual(limita('a', 2), []);
});

test('normalizza applies the caps 500 / 20 / 2000', () => {
  const tanti = (n) => Array.from({ length: n }, (_, i) => `q-${i}`);
  const n = normalizza({ piace: tanti(600), carrello: tanti(30), visti: tanti(2500), aiuto_muro: 'si' });
  assert.equal(n.piace.length, LIMITI.piace);
  assert.equal(n.carrello.length, LIMITI.carrello);
  assert.equal(n.visti.length, LIMITI.visti);
  assert.equal(n.piace.at(-1), 'q-599');
  assert.equal(n.aiuto_muro, false);
  assert.deepEqual(LIMITI, { piace: 500, carrello: 20, visti: 2000, diario: 500 });
});

test('unisci: the account first, then what only the browser had; the hint if either has it', () => {
  const u = unisci(
    { piace: ['maiko', 'mare'], carrello: ['maiko'], visti: ['maiko'], diario: ['uno'], aiuto_muro: false },
    { piace: ['mare', 'ulivi'], carrello: [], visti: ['ulivi'], diario: ['due', 'uno'], aiuto_muro: true },
  );
  assert.deepEqual(u, { piace: ['maiko', 'mare', 'ulivi'], carrello: ['maiko'], visti: ['maiko', 'ulivi'], diario: ['uno', 'due'], aiuto_muro: true });
  assert.deepEqual(unisci(undefined, undefined), vuoto);
});

test('decidiAvvio: merge at a sign-in, on a device not merged for this user, or after a failed save; else mirror', () => {
  assert.equal(decidiAvvio({ accesso: true, marker: UTENTE, utenteId: UTENTE, daSalvare: false }), 'unisci');
  assert.equal(decidiAvvio({ accesso: false, marker: null, utenteId: UTENTE, daSalvare: false }), 'unisci');
  assert.equal(decidiAvvio({ accesso: false, marker: 'altro', utenteId: UTENTE, daSalvare: true }), 'unisci');
  assert.equal(decidiAvvio({ accesso: false, marker: UTENTE, utenteId: UTENTE, daSalvare: false }), 'rispecchia');
  assert.equal(decidiAvvio({ accesso: false, marker: UTENTE, utenteId: UTENTE, daSalvare: true }), 'unisci');
});

/** A fake Worker: GET/PUT /preferenze keep one row; PUT drops unknown slugs like the real one. */
function finto({ account = vuoto, putOk = true, getOk = true, noti = null } = {}) {
  let riga = normalizza(account);
  const chiamate = [];
  const fetchImpl = async (url, opzioni = {}) => {
    const metodo = opzioni.method ?? 'GET';
    chiamate.push({ url, metodo, body: opzioni.body ? JSON.parse(opzioni.body) : undefined, auth: opzioni.headers?.Authorization });
    if (url === '/api/account/preferenze' && metodo === 'GET') {
      return getOk ? new Response(JSON.stringify(riga)) : new Response('{}', { status: 502 });
    }
    if (url === '/api/account/preferenze' && metodo === 'PUT') {
      if (!putOk) return new Response('{}', { status: 502 });
      const body = JSON.parse(opzioni.body);
      const filtra = (l) => (noti ? l.filter((s) => noti.includes(s)) : l);
      riga = { piace: filtra(body.piace), carrello: filtra(body.carrello), visti: filtra(body.visti), diario: body.diario, aiuto_muro: body.aiuto_muro };
      return new Response(JSON.stringify(riga));
    }
    if (url === '/api/account/collega') return new Response(JSON.stringify({ collegate: 1 }));
    return new Response('{}', { status: 404 });
  };
  return { fetchImpl, chiamate, riga: () => riga };
}

function ambiente(locale = {}, extra = {}) {
  const storage = memoryStorage({
    [STORAGE_KEY]: JSON.stringify({ v: VERSION, piace: [], carrello: [], visti: [], ...locale }),
    ...extra,
  });
  const finestra = new EventTarget();
  const prima = globalThis.window;
  globalThis.window = finestra; // quadri-preferenze dispatches on window
  const prefs = createPreferenze(storage);
  return { storage, finestra, prefs, ripristina: () => (prima === undefined ? delete globalThis.window : (globalThis.window = prima)) };
}

const token = async () => 'tok';

test('at a sign-in: account ∪ browser written to both, the marker set, then POST /collega', async () => {
  const env = ambiente({ piace: ['ulivi'], visti: ['ulivi'] }, { [CHIAVE_AIUTO]: '1' });
  try {
    const w = finto({ account: { piace: ['maiko'], carrello: ['maiko'], visti: [], aiuto_muro: false } });
    const eventi = [];
    env.finestra.addEventListener('casa-di-marina:preferenze', (e) => eventi.push(e.detail.origine));
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: w.fetchImpl, finestra: env.finestra });
    assert.equal(await sync.avvia({ accesso: true }), 'unisci');
    sync.ferma();

    const atteso = { piace: ['maiko', 'ulivi'], carrello: ['maiko'], visti: ['ulivi'], diario: [], aiuto_muro: true };
    assert.deepEqual(w.riga(), atteso);
    const { piace, carrello, visti } = readPreferenze(env.storage);
    assert.deepEqual({ piace, carrello, visti }, { piace: atteso.piace, carrello: atteso.carrello, visti: atteso.visti });
    assert.equal(env.storage.data[CHIAVE_AIUTO], '1');
    assert.equal(env.storage.data[CHIAVE_UNITO], UTENTE);
    assert.equal(env.storage.data[CHIAVE_DA_SALVARE], undefined);
    assert.deepEqual(w.chiamate.map((c) => `${c.metodo} ${c.url}`), ['GET /api/account/preferenze', 'PUT /api/account/preferenze', 'POST /api/account/collega']);
    assert.ok(w.chiamate.every((c) => c.auth === 'Bearer tok'));
    assert.deepEqual(eventi, ['account']); // the scene clients redraw
  } finally {
    env.ripristina();
  }
});

test('the merge writes back what the Worker stored (unknown slugs dropped)', async () => {
  const env = ambiente({ piace: ['ulivi', 'sparito'] });
  try {
    const w = finto({ noti: ['ulivi', 'maiko'] });
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: w.fetchImpl, finestra: env.finestra });
    await sync.avvia({ accesso: true });
    sync.ferma();
    assert.deepEqual(readPreferenze(env.storage).piace, ['ulivi']);
  } finally {
    env.ripristina();
  }
});

test('a failed save at the merge: the browser keeps the union and the flag is set; the next load merges again and saves', async () => {
  const env = ambiente({ piace: ['ulivi'] });
  try {
    const giu = finto({ account: { piace: ['maiko'] }, putOk: false });
    const s1 = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: giu.fetchImpl, finestra: env.finestra });
    await s1.avvia({ accesso: true });
    s1.ferma();
    assert.deepEqual(readPreferenze(env.storage).piace, ['maiko', 'ulivi']);
    assert.equal(env.storage.data[CHIAVE_DA_SALVARE], '1');
    assert.equal(env.storage.data[CHIAVE_UNITO], UTENTE);

    const su = finto({ account: { piace: ['maiko'] } });
    const s2 = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: su.fetchImpl, finestra: env.finestra });
    assert.equal(await s2.avvia(), 'unisci');
    s2.ferma();
    assert.deepEqual(su.chiamate.map((c) => c.metodo), ['GET', 'PUT', 'POST']);
    assert.deepEqual(su.riga().piace, ['maiko', 'ulivi']);
    assert.equal(env.storage.data[CHIAVE_DA_SALVARE], undefined);
  } finally {
    env.ripristina();
  }
});

test('two devices that both failed to save, started one after the other: the account ends with the union and both mirror it', async () => {
  const conta = { piace: ['maiko'], carrello: [], visti: [], aiuto_muro: false };
  const account = finto({ account: conta }); // one account behind both devices
  const marcati = { [CHIAVE_UNITO]: UTENTE, [CHIAVE_DA_SALVARE]: '1' };
  const a = ambiente({ piace: ['ulivi'], carrello: ['ulivi'] }, marcati);
  const b = ambiente({ piace: ['mare'], visti: ['mare'] }, marcati);
  try {
    const crea = (env) => creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: account.fetchImpl, finestra: env.finestra });
    const sa = crea(a);
    assert.equal(await sa.avvia(), 'unisci');
    sa.ferma();
    const sb = crea(b);
    assert.equal(await sb.avvia(), 'unisci');
    sb.ferma();

    const unione = { piace: ['maiko', 'ulivi', 'mare'], carrello: ['ulivi'], visti: ['mare'], diario: [], aiuto_muro: false };
    assert.deepEqual(account.riga(), unione);
    for (const env of [a, b]) assert.equal(env.storage.data[CHIAVE_DA_SALVARE], undefined);
    // B mirrored the union at its start; A's next load (flag clear now) mirrors it too.
    const sa2 = crea(a);
    assert.equal(await sa2.avvia(), 'rispecchia');
    sa2.ferma();
    for (const env of [a, b]) {
      const { piace, carrello, visti } = readPreferenze(env.storage);
      assert.deepEqual({ piace, carrello, visti }, { piace: unione.piace, carrello: unione.carrello, visti: unione.visti });
    }
  } finally {
    b.ripristina();
    a.ripristina();
  }
});

test('a later load mirrors: the account replaces the browser, the hint too', async () => {
  const env = ambiente({ piace: ['vecchio'], carrello: ['vecchio'] }, { [CHIAVE_UNITO]: UTENTE, [CHIAVE_AIUTO]: '1' });
  try {
    const w = finto({ account: { piace: ['maiko'], carrello: [], visti: ['maiko'], aiuto_muro: false } });
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: w.fetchImpl, finestra: env.finestra });
    assert.equal(await sync.avvia(), 'rispecchia');
    sync.ferma();
    const { piace, carrello, visti } = readPreferenze(env.storage);
    assert.deepEqual({ piace, carrello, visti }, { piace: ['maiko'], carrello: [], visti: ['maiko'] });
    assert.equal(env.storage.data[CHIAVE_AIUTO], undefined);
    assert.deepEqual(w.chiamate.map((c) => c.metodo), ['GET']);
  } finally {
    env.ripristina();
  }
});

test('what is added while the account is being read is kept and saved; what the browser had before is not brought back', async () => {
  const env = ambiente({ piace: ['vecchio'], diario: [] }, { [CHIAVE_UNITO]: UTENTE });
  try {
    const w = finto({ account: { ...vuoto, piace: ['maiko'], visti: ['maiko'] } });
    const fetchImpl = async (url, opzioni) => {
      if (opzioni.method === 'GET') env.prefs.segnaPagine('benvenuto');
      return w.fetchImpl(url, opzioni);
    };
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl, finestra: env.finestra, ritardoMs: 1 });
    assert.equal(await sync.avvia(), 'rispecchia');
    const { piace, diario } = readPreferenze(env.storage);
    assert.deepEqual([piace, diario], [['maiko'], ['benvenuto']]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    sync.ferma();
    assert.deepEqual([w.riga().piace, w.riga().visti, w.riga().diario], [['maiko'], ['maiko'], ['benvenuto']]);
  } finally {
    env.ripristina();
  }
});

test('a local change is saved debounced with the full lists; a failure leaves the flag', async () => {
  const env = ambiente({}, { [CHIAVE_UNITO]: UTENTE });
  try {
    const w = finto();
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: w.fetchImpl, finestra: env.finestra, ritardoMs: 20 });
    await sync.avvia();
    env.prefs.togglePiace('ulivi');
    env.prefs.toggleCarrello('maiko');
    assert.equal(env.storage.data[CHIAVE_DA_SALVARE], '1');
    await new Promise((r) => setTimeout(r, 60));
    const put = w.chiamate.filter((c) => c.metodo === 'PUT');
    assert.equal(put.length, 1);
    assert.deepEqual(put[0].body, { piace: ['ulivi'], carrello: ['maiko'], visti: [], diario: [], aiuto_muro: false });
    assert.equal(env.storage.data[CHIAVE_DA_SALVARE], undefined);
    sync.ferma();

    const giu = finto({ putOk: false });
    const s2 = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: giu.fetchImpl, finestra: env.finestra, ritardoMs: 10 });
    await s2.avvia();
    env.prefs.togglePiace('mare');
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.storage.data[CHIAVE_DA_SALVARE], '1');
    s2.ferma();
  } finally {
    env.ripristina();
  }
});

test('the account\'s own writes do not trigger a save; after ferma nothing is saved', async () => {
  const env = ambiente({}, { [CHIAVE_UNITO]: UTENTE });
  try {
    const w = finto();
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl: w.fetchImpl, finestra: env.finestra, ritardoMs: 10 });
    await sync.avvia();
    env.prefs.sostituisci({ piace: ['maiko'] }, 'account');
    sync.ferma();
    env.prefs.togglePiace('ulivi');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(w.chiamate.map((c) => c.metodo), ['GET']);
  } finally {
    env.ripristina();
  }
});

test('dimenticaUnione removes the marker (sign-out); the browser keeps its lists', () => {
  const storage = memoryStorage({ [CHIAVE_UNITO]: UTENTE, [STORAGE_KEY]: JSON.stringify({ v: VERSION, piace: ['ulivi'], carrello: [], visti: [] }) });
  dimenticaUnione(storage);
  assert.equal(storage.data[CHIAVE_UNITO], undefined);
  assert.deepEqual(readPreferenze(storage).piace, ['ulivi']);
});

test('a closed account (403) stops the sync: no mirror, no later saves', async () => {
  const env = ambiente({ piace: ['ulivi'] }, { [CHIAVE_UNITO]: UTENTE });
  try {
    const chiamate = [];
    const fetchImpl = async (url, opzioni = {}) => {
      chiamate.push(opzioni.method ?? 'GET');
      return new Response(JSON.stringify({ errore: 'chiuso' }), { status: 403 });
    };
    const sync = creaSync({ utenteId: UTENTE, token, prefs: env.prefs, storage: env.storage, fetchImpl, finestra: env.finestra, ritardoMs: 5 });
    await assert.rejects(sync.avvia());
    env.prefs.togglePiace('mare');
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(chiamate, ['GET']);
    assert.deepEqual(readPreferenze(env.storage).piace, ['ulivi', 'mare']);
  } finally {
    env.ripristina();
  }
});
