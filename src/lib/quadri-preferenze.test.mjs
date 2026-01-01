import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPreferenze, EVENTO_PREFERENZE, readPreferenze, STORAGE_KEY, VERSION } from './quadri-preferenze.mjs';
import { formatDimensioni, formatPrezzo, metadataLine, saleArea } from './quadro-dettagli.mjs';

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

const throwing = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

test('♡ and cart toggle, are saved by slug under one versioned key, and survive a reload', () => {
  const storage = memoryStorage();
  const prefs = createPreferenze(storage);
  assert.equal(prefs.togglePiace('ulivi'), true);
  assert.equal(prefs.toggleCarrello('ulivi'), true);
  assert.equal(prefs.togglePiace('mare'), true);
  assert.equal(prefs.togglePiace('mare'), false);
  assert.deepEqual(JSON.parse(storage.data[STORAGE_KEY]), { v: VERSION, piace: ['ulivi'], carrello: ['ulivi'], visti: [], diario: [] });
  const again = createPreferenze(storage); // a reload
  assert.equal(again.piace('ulivi'), true);
  assert.equal(again.nelCarrello('ulivi'), true);
  assert.equal(again.piace('mare'), false);
  assert.equal(again.toggleCarrello('ulivi'), false);
  assert.equal(createPreferenze(storage).nelCarrello('ulivi'), false);
});

test('seen paintings (0.3-T9): by slug, in the same entry, once each, kept with ♡ and cart', () => {
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ v: VERSION, piace: ['mare'], carrello: [] }) });
  const prefs = createPreferenze(storage); // an entry written before 0.3-T9
  assert.equal(prefs.visto('ulivi'), false);
  assert.equal(prefs.segnaVisto('ulivi'), true);
  assert.equal(prefs.segnaVisto('ulivi'), false);
  assert.equal(prefs.segnaVisto(''), false);
  prefs.togglePiace('ulivi');
  assert.deepEqual(JSON.parse(storage.data[STORAGE_KEY]), { v: VERSION, piace: ['mare', 'ulivi'], carrello: [], visti: ['ulivi'], diario: [] });
  const again = createPreferenze(storage);
  assert.equal(again.visto('ulivi'), true);
  assert.deepEqual(again.state.visti, ['ulivi']);
  // Without storage, seen lasts for the visit only.
  const none = createPreferenze(throwing);
  assert.equal(none.segnaVisto('x'), true);
  assert.equal(none.visto('x'), true);
});

test('blocked or broken storage: the page still works, in memory', () => {
  const prefs = createPreferenze(throwing);
  assert.equal(prefs.togglePiace('ulivi'), true);
  assert.equal(prefs.piace('ulivi'), true);
  const none = createPreferenze(null);
  assert.equal(none.toggleCarrello('x'), true);
  assert.equal(none.nelCarrello('x'), true);
});

test('unreadable, foreign or old data is ignored', () => {
  for (const raw of ['not json', '[]', '{"v":0,"piace":["a"]}', '{"v":1,"piace":"a","carrello":[1,"b","b",""]}']) {
    const s = memoryStorage({ [STORAGE_KEY]: raw });
    const state = readPreferenze(s);
    assert.equal(state.v, VERSION);
    assert.ok(Array.isArray(state.piace) && Array.isArray(state.carrello));
  }
  assert.deepEqual(readPreferenze(memoryStorage({ [STORAGE_KEY]: '{"v":1,"piace":"a","carrello":[1,"b","b",""]}' })).carrello, ['b']);
});

test('D51 sale area', () => {
  assert.equal(saleArea({ in_vendita: false, stato: 'disponibile' }), null);
  assert.deepEqual(saleArea({ in_vendita: true, stato: 'disponibile', prezzo_eur: 450 }), { kind: 'carrello', prezzo: 450 });
  assert.deepEqual(saleArea({ in_vendita: true, stato: 'disponibile', prezzo_eur: 450, prezzo_visibile: false }), { kind: 'carrello', prezzo: null });
  assert.deepEqual(saleArea({ in_vendita: true, stato: 'disponibile' }), { kind: 'carrello', prezzo: null });
  assert.deepEqual(saleArea({ in_vendita: true, stato: 'riservato', prezzo_eur: 300 }), { kind: 'riservato' });
  assert.deepEqual(saleArea({ in_vendita: true, stato: 'venduto' }), { kind: 'venduto' });
  assert.equal(saleArea({ in_vendita: false, stato: 'venduto' }), null);
});

test('Italian formatting of price, size and the metadata line', () => {
  assert.equal(formatPrezzo(450), '450 €');
  assert.equal(formatPrezzo(1250), '1.250 €');
  assert.equal(formatPrezzo(99.5), '99,50 €');
  assert.equal(formatDimensioni({ larghezza: 30.5, altezza: 40 }), '30,5 × 40 cm');
  assert.equal(metadataLine({ anno: 2021, tecnica: 'Olio su tela', dimensioni_cm: { larghezza: 70, altezza: 50 } }), '2021 · Olio su tela · 70 × 50 cm');
  assert.equal(metadataLine({ dimensioni_cm: { larghezza: 30, altezza: 30 }, forma: 'tondo' }), 'diametro 30 cm');
  assert.equal(metadataLine({ tecnica: 'Olio su tela' }), 'Olio su tela'); // 08: no year, no size
  assert.equal(metadataLine({}), '');
});

test('cart removal and emptying (0.4-T4): saved, only the cart is touched, safe without storage', () => {
  const storage = memoryStorage();
  const prefs = createPreferenze(storage);
  prefs.toggleCarrello('a');
  prefs.toggleCarrello('b');
  prefs.togglePiace('a');
  prefs.segnaVisto('a');
  assert.equal(prefs.rimuoviDalCarrello('a'), true);
  assert.equal(prefs.rimuoviDalCarrello('a'), false, 'already out');
  assert.equal(prefs.rimuoviDalCarrello('nope'), false);
  assert.deepEqual(JSON.parse(storage.data[STORAGE_KEY]), { v: VERSION, piace: ['a'], carrello: ['b'], visti: ['a'], diario: [] });
  assert.equal(prefs.svuotaCarrello(), true);
  assert.equal(prefs.svuotaCarrello(), false, 'already empty');
  assert.deepEqual(JSON.parse(storage.data[STORAGE_KEY]), { v: VERSION, piace: ['a'], carrello: [], visti: ['a'], diario: [] });
  assert.equal(createPreferenze(storage).nelCarrello('b'), false);

  const none = createPreferenze(throwing);
  none.toggleCarrello('x');
  assert.equal(none.rimuoviDalCarrello('x'), true);
  none.toggleCarrello('y');
  assert.equal(none.svuotaCarrello(), true);
  assert.deepEqual(none.state.carrello, []);
});

// ---- 0.6-T6: re-read and the change event ----

function conFinestra(fn) {
  const before = globalThis.window;
  const finestra = new EventTarget();
  const eventi = [];
  finestra.addEventListener(EVENTO_PREFERENZE, (e) => eventi.push(e.detail.origine));
  globalThis.window = finestra;
  try {
    return fn(eventi);
  } finally {
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  }
}

test('each call re-reads storage: a write from another instance (the account sync) is seen at once', () => {
  const storage = memoryStorage();
  const prefs = createPreferenze(storage);
  assert.equal(prefs.piace('ulivi'), false);
  createPreferenze(storage).sostituisci({ piace: ['ulivi'], carrello: ['mare'], visti: ['ulivi', 'ulivi'] });
  assert.equal(prefs.piace('ulivi'), true);
  assert.equal(prefs.nelCarrello('mare'), true);
  assert.deepEqual(prefs.state.visti, ['ulivi']);
  // A toggle builds on the re-read state, not on a stale copy.
  prefs.togglePiace('mare');
  assert.deepEqual(readPreferenze(storage).piace, ['ulivi', 'mare']);
});

test('every write dispatches the event: locale for the visitor, account for sostituisci', () => {
  conFinestra((eventi) => {
    const prefs = createPreferenze(memoryStorage());
    prefs.togglePiace('ulivi');
    prefs.toggleCarrello('ulivi');
    prefs.rimuoviDalCarrello('ulivi');
    prefs.rimuoviDalCarrello('ulivi'); // nothing to remove: no event
    prefs.segnaVisto('ulivi');
    prefs.toggleCarrello('mare');
    prefs.svuotaCarrello();
    prefs.sostituisci({ piace: [] });
    prefs.sostituisci({ piace: ['mare'] }, 'locale');
    assert.deepEqual(eventi, ['locale', 'locale', 'locale', 'locale', 'locale', 'locale', 'account', 'locale']);
  });
});

test('with throwing storage the memory copy keeps working and is not lost to a re-read', () => {
  conFinestra((eventi) => {
    const prefs = createPreferenze(throwing);
    assert.equal(prefs.togglePiace('ulivi'), true);
    assert.equal(prefs.piace('ulivi'), true);
    assert.deepEqual(eventi, ['locale']);
  });
});

test('pages of the diary (0.9): by id, once each, in one change; a state stored before has none', () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({ v: VERSION, piace: ['a'], carrello: [], visti: [] }));
  const prefs = createPreferenze(storage);
  assert.deepEqual(prefs.state.diario, []);
  assert.equal(prefs.segnaPagine('uno', 'due', 'uno'), true);
  assert.equal(prefs.segnaPagine('due'), false);
  assert.equal(prefs.segnaPagine(), false);
  assert.deepEqual([prefs.state.diario, prefs.state.piace], [['uno', 'due'], ['a']]);
});
