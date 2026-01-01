import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIAVE_AIUTO, CHIAVE_DA_SALVARE, CHIAVE_DI, CHIAVE_HA_ACCOUNT, CHIAVE_UNITO, annota, entra, haAccount, leggiDi, segnaAccount } from './account-dispositivo.mjs';
import { creaSync, dimenticaUnione } from './account-sync.mjs';
import { EVENTO_PREFERENZE, STORAGE_KEY, VERSION, createPreferenze, readPreferenze } from './quadri-preferenze.mjs';

const vuoto = { piace: [], carrello: [], visti: [], diario: [], aiuto_muro: false };

/** One browser with its storage, and the accounts behind /api/account/, wired as account-client.mjs does. */
function dispositivo(iniziale = {}) {
  const data = { ...iniziale };
  const storage = {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => void (data[k] = String(v)),
    removeItem: (k) => void delete data[k],
  };
  const finestra = new EventTarget();
  globalThis.window = finestra;
  const prefs = createPreferenze(storage);
  const conti = {};
  const stato = { utente: null, sync: null, rete: true };
  finestra.addEventListener(EVENTO_PREFERENZE, (e) => {
    if (e.detail.origine === 'locale') annota(storage, stato.utente);
  });
  const fetchImpl = async (url, { method = 'GET', body, headers } = {}) => {
    if (!stato.rete) throw new TypeError('offline');
    const chi = headers.Authorization.slice(7);
    if (url.endsWith('/collega')) return new Response('{}');
    if (method === 'PUT') conti[chi] = JSON.parse(body);
    return new Response(JSON.stringify(conti[chi] ?? vuoto));
  };
  return {
    data, storage, prefs, conti, stato,
    async accedi(utente) {
      stato.utente = utente;
      stato.sync = creaSync({ utenteId: utente, token: async () => utente, prefs, storage, fetchImpl, finestra, ritardoMs: 5 });
      await stato.sync.avvia({ accesso: true }).catch(() => {});
    },
    async esci() {
      await stato.sync.salvaSubito();
      entra(storage, prefs, stato.utente);
      stato.sync.ferma();
      stato.utente = null;
      dimenticaUnione(storage);
    },
    /** The session is gone without a sign-out: nothing runs. */
    scade() {
      stato.sync.ferma();
      stato.utente = null;
    },
    piace: () => readPreferenze(storage).piace,
    carrello: () => readPreferenze(storage).carrello,
  };
}

test('A signs out, B signs in: B gets nothing of A\'s, and A finds it all again', async () => {
  const d = dispositivo();
  await d.accedi('A');
  d.prefs.togglePiace('everest');
  d.prefs.toggleCarrello('maiko');
  d.prefs.segnaVisto('everest');
  d.prefs.segnaPagine('uno');
  await d.esci(); // at once: the save was still waiting
  assert.deepEqual(d.piace(), ['everest']); // D234: they stay on the device after a sign-out
  await d.accedi('B');
  assert.deepEqual(d.conti.B, vuoto);
  assert.deepEqual([d.piace(), d.carrello()], [[], []]);
  d.prefs.togglePiace('mare');
  await d.esci();
  await d.accedi('A');
  assert.deepEqual(d.conti.A, { piace: ['everest'], carrello: ['maiko'], visti: ['everest'], diario: ['uno'], aiuto_muro: false });
  assert.deepEqual(d.conti.B.piace, ['mare']);
});

test('a signed-out visitor\'s ♡ and cart join the account at the sign-in, also after someone else\'s sign-out', async () => {
  const d = dispositivo();
  d.prefs.togglePiace('ulivi');
  await d.accedi('A');
  assert.deepEqual(d.conti.A.piace, ['ulivi']);
  await d.esci();
  d.prefs.togglePiace('mare');
  d.prefs.toggleCarrello('maiko');
  await d.accedi('B');
  assert.deepEqual([d.conti.B.piace, d.conti.B.carrello], [['mare'], ['maiko']]);
  assert.deepEqual(d.conti.A.piace, ['ulivi']);
});

test('taken off and put back while signed out, a painting is the visitor\'s own choice', async () => {
  const d = dispositivo();
  await d.accedi('A');
  d.prefs.togglePiace('everest');
  await d.esci();
  d.prefs.togglePiace('everest');
  d.prefs.togglePiace('everest');
  await d.accedi('B');
  assert.deepEqual(d.conti.B.piace, ['everest']);
});

test('an expired session: what is there stays A\'s, what comes after is the visitor\'s', async () => {
  const d = dispositivo();
  await d.accedi('A');
  d.prefs.togglePiace('everest');
  d.scade();
  d.prefs.togglePiace('mare');
  await d.accedi('B');
  assert.deepEqual(d.conti.B.piace, ['mare']);
});

test('B\'s first sync fails: A\'s part is gone already, and B\'s own choices are B\'s', async () => {
  const d = dispositivo({ [CHIAVE_AIUTO]: '1' });
  await d.accedi('A');
  d.prefs.togglePiace('everest');
  await d.esci();
  d.stato.rete = false;
  await d.accedi('B');
  assert.deepEqual(d.piace(), []);
  assert.equal(d.data[CHIAVE_AIUTO], undefined);
  d.prefs.togglePiace('mare');
  d.stato.rete = true;
  await d.esci(); // merges, as the first run never worked
  assert.deepEqual(d.conti.B.piace, ['mare']);
  await d.accedi('C');
  assert.deepEqual(d.conti.C, vuoto);
});

test('a device signed in before 0.7-T9 has only the marker: its lists are that account\'s', () => {
  const liste = JSON.stringify({ v: VERSION, piace: ['everest'], carrello: [], visti: [] });
  const d = dispositivo({ [CHIAVE_UNITO]: 'A', [CHIAVE_DA_SALVARE]: '1', [STORAGE_KEY]: liste });
  assert.equal(leggiDi(d.storage).utente, 'A');
  assert.equal(entra(d.storage, d.prefs, 'B'), true);
  assert.deepEqual(d.piace(), []);
  assert.equal(d.data[CHIAVE_DA_SALVARE], undefined);
  assert.equal(leggiDi(d.storage).utente, 'B');
});

test('the browser remembers that its visitor has an account, and nothing about whose (0.7-T16)', async () => {
  const d = dispositivo();
  assert.equal(haAccount(d.storage), false);
  segnaAccount(d.storage);
  assert.equal(haAccount(d.storage), true);
  assert.equal(d.data[CHIAVE_HA_ACCOUNT], '1');
  segnaAccount(d.storage, false);
  assert.equal(haAccount(d.storage), false);
  segnaAccount(null);
  assert.equal(haAccount(null), false);
});

test('unreadable or missing storage never throws', () => {
  const d = dispositivo({ [CHIAVE_DI]: '{no' });
  assert.equal(leggiDi(d.storage), null);
  assert.equal(entra(null, createPreferenze(null), 'A'), false);
  annota(null, null);
});

test('a device whose note was written before 0.9 keeps whose lists they were; the pages read since are nobody\'s yet', () => {
  const { storage, prefs } = dispositivo({
    [CHIAVE_DI]: JSON.stringify({ utente: 'A', piace: ['everest'], carrello: [], visti: [], aiuto_muro: false }),
    [STORAGE_KEY]: JSON.stringify({ v: VERSION, piace: ['everest'], carrello: [], visti: [] }),
  });
  prefs.segnaPagine('uno');
  assert.equal(entra(storage, prefs, 'B'), true);
  const { piace, diario } = readPreferenze(storage);
  assert.deepEqual({ piace, diario }, { piace: [], diario: ['uno'] });
});
