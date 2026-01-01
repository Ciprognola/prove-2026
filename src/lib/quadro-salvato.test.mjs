import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applicaTono, creaAnteprima, salvaDopoInvio, dimensioniLimitate, eliminaQuadro, entraQuadro, chiaveDi, salvaEdEsci, avvioDelloStudio, stessoQuadro, èRiprendibile, leggiQuadro, quadroDaRiprendere, quadroInviato, ritaglioCover, salvaQuadro, CHIAVE, NOME_DB, NOME_STORE, LATO_MAX, VERSIONE } from './quadro-salvato.mjs';
import { filtroTono } from './tecniche-altre.mjs';

/** A small in-memory IndexedDB: enough of open / transaction / objectStore for the module. */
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
        const db = {
          _creato: false,
          objectStoreNames: { contains: (n) => n === NOME_STORE && db._creato },
          createObjectStore(n) {
            assert.equal(n, NOME_STORE);
            db._creato = true;
          },
          close() {},
          transaction(n) {
            assert.equal(n, NOME_STORE);
            const tx = {};
            tx.objectStore = () => ({
              put: (valore, chiave) =>
                richiesta(() => {
                  if (rompi === 'put') throw new Error('quota');
                  dati.set(chiave, valore);
                  return chiave;
                }),
              getAllKeys: () => richiesta(() => [...dati.keys()].sort()),
              get: (chiave) => richiesta(() => dati.get(chiave)),
              delete: (chiave) => richiesta(() => void dati.delete(chiave)),
            });
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
        };
        r.result = db;
        r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
  return { indexedDB, dati };
}

const anteprima = (extra = {}) => ({ immagine: new Blob(['jpeg']), forma: 'orizzontale', larghezzaCm: 40, altezzaCm: 30, ...extra });

test('grey and sepia in the pixels follow the CSS filters of filtroTono', () => {
  assert.equal(filtroTono('grigio'), 'grayscale(1)');
  assert.equal(filtroTono('seppia'), 'sepia(1)');
  // The Filter Effects matrices, worked out by hand for a test image of pure and mixed colours.
  const prove = [
    { in: [255, 0, 0], grigio: [54, 54, 54], seppia: [100, 89, 69] },
    { in: [0, 255, 0], grigio: [182, 182, 182], seppia: [196, 175, 137] },
    { in: [0, 0, 255], grigio: [18, 18, 18], seppia: [48, 43, 33] },
    { in: [120, 80, 40], grigio: [86, 86, 86], seppia: [116, 103, 81] },
    { in: [255, 255, 255], grigio: [255, 255, 255], seppia: [255, 255, 239] },
  ];
  for (const tono of ['grigio', 'seppia']) {
    const data = new Uint8ClampedArray(prove.flatMap((p) => [...p.in, 200]));
    applicaTono(data, tono);
    prove.forEach((p, i) => {
      p[tono].forEach((v, c) => assert.ok(Math.abs(data[i * 4 + c] - v) <= 2, `${tono} ${p.in}: channel ${c} is ${data[i * 4 + c]}, want ${v}`));
      assert.equal(data[i * 4 + 3], 200, 'alpha is kept');
    });
  }
});

test('no tone leaves the pixels as they are', () => {
  const data = new Uint8ClampedArray([10, 20, 30, 255]);
  applicaTono(data, null);
  assert.deepEqual([...data], [10, 20, 30, 255]);
});

test('the long side is capped at 1200 and never enlarged', () => {
  assert.deepEqual(dimensioniLimitate(2400, 1200), { w: LATO_MAX, h: 600 });
  assert.deepEqual(dimensioniLimitate(900, 1800), { w: 600, h: LATO_MAX });
  assert.deepEqual(dimensioniLimitate(800, 600), { w: 800, h: 600 });
});

test('a painting that was made for another shape is cropped to cover the canvas', () => {
  assert.deepEqual(ritaglioCover(800, 600, 1), { x: 100, y: 0, w: 600, h: 600 });
  assert.deepEqual(ritaglioCover(600, 800, 1), { x: 0, y: 100, w: 600, h: 600 });
  assert.deepEqual(ritaglioCover(800, 600, 4 / 3), { x: 0, y: 0, w: 800, h: 600 });
});

test('creaAnteprima draws the cap-sized, toned picture and encodes a JPEG at 0.85', async () => {
  const chiamate = {};
  const pixels = { data: new Uint8ClampedArray([255, 0, 0, 255]) };
  const canvas = (w, h) => ({
    width: w,
    height: h,
    getContext: () => ({
      drawImage: (...args) => (chiamate.draw = args),
      getImageData: () => pixels,
      putImageData: (p) => (chiamate.put = p),
    }),
    toBlob: (cb, tipo, qualita) => {
      Object.assign(chiamate, { tipo, qualita, w, h });
      cb(new Blob(['x'], { type: tipo }));
    },
  });
  const blob = await creaAnteprima({ width: 3000, height: 2000 }, { aspect: 1.5, tono: 'seppia' }, { creaCanvas: canvas });
  assert.equal(blob.type, 'image/jpeg');
  assert.deepEqual([chiamate.w, chiamate.h, chiamate.tipo, chiamate.qualita], [1200, 800, 'image/jpeg', 0.85]);
  assert.deepEqual([...chiamate.put.data].slice(0, 3).map(Math.round), [100, 89, 69]);
});

test('creaAnteprima returns null on any error', async () => {
  const blob = await creaAnteprima(
    { width: 10, height: 10 },
    { aspect: 1, tono: null },
    {
      creaCanvas: () => {
        throw new Error('no canvas');
      },
    },
  );
  assert.equal(blob, null);
});

test('the record has the right shape and a second save replaces the first', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  const adesso = () => new Date('2026-10-21T10:00:00Z');
  assert.equal(await salvaQuadro(anteprima(), { indexedDB, adesso }), true);
  assert.deepEqual(indexedDB.aperture[0], [NOME_DB, 1]);
  const primo = dati.get(CHIAVE);
  assert.deepEqual(Object.keys(primo).sort(), ['altezzaCm', 'forma', 'immagine', 'larghezzaCm', 'salvatoIl']);
  assert.ok(primo.immagine instanceof Blob);
  assert.equal(primo.salvatoIl, '2026-10-21T10:00:00.000Z');

  assert.equal(await salvaQuadro(anteprima({ forma: 'tondo', larghezzaCm: 50, altezzaCm: 50 }), { indexedDB, adesso }), true);
  assert.equal(dati.size, 1);
  const letto = await leggiQuadro({ indexedDB });
  assert.equal(letto.forma, 'tondo');
  assert.equal(letto.larghezzaCm, 50);

  assert.equal(await eliminaQuadro({ indexedDB }), true);
  assert.equal(await leggiQuadro({ indexedDB }), null);
});

const percorso = () => ({ risposte: { forma: 'tondo', cap: '01100' }, foto: new Blob(['foto'], { type: 'image/jpeg' }), seme: 7 });

test('a version-2 record keeps the journey, the state and the date it was sent; it can be resumed', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  const adesso = () => new Date('2026-10-26T10:00:00Z');
  assert.equal(await salvaQuadro(anteprima({ percorso: percorso() }), { indexedDB, adesso }), true);
  const bozza = dati.get(CHIAVE);
  assert.equal(bozza.versione, VERSIONE);
  assert.equal(bozza.stato, 'bozza');
  assert.equal('inviatoIl' in bozza, false);
  assert.deepEqual(bozza.percorso.risposte, { forma: 'tondo', cap: '01100' });
  assert.ok(bozza.percorso.foto instanceof Blob);
  assert.equal(bozza.percorso.seme, 7);
  assert.equal(èRiprendibile(await leggiQuadro({ indexedDB })), true);

  const inviata = () => new Date('2026-10-27T08:30:00Z');
  assert.equal(await salvaQuadro(anteprima({ percorso: percorso(), stato: 'inviato' }), { indexedDB, adesso: inviata }), true);
  const letto = await leggiQuadro({ indexedDB });
  assert.equal(letto.stato, 'inviato');
  assert.equal(letto.inviatoIl, '2026-10-27T08:30:00.000Z');
  assert.equal(èRiprendibile(letto), true);
});

test('a version-1 record (no journey) is still read, and cannot be resumed', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  dati.set(CHIAVE, { immagine: new Blob(['jpeg']), forma: 'orizzontale', larghezzaCm: 40, altezzaCm: 30, salvatoIl: '2026-10-21T10:00:00.000Z' });
  const letto = await leggiQuadro({ indexedDB });
  assert.equal(letto.forma, 'orizzontale');
  assert.equal(èRiprendibile(letto), false);
  assert.equal(èRiprendibile(null), false);
  assert.equal(èRiprendibile({ ...letto, versione: 2 }), false, 'version 2 without a journey is not resumable');
});

test('a failing write of a version-2 record resolves to false', async () => {
  const { indexedDB } = falsoIndexedDB({ rompi: 'put' });
  assert.equal(await salvaQuadro(anteprima({ percorso: percorso() }), { indexedDB }), false);
});

test('with no IndexedDB, or one that throws, saving and reading give nothing and throw nothing', async () => {
  assert.equal(await salvaQuadro(anteprima(), { indexedDB: null }), false);
  assert.equal(await leggiQuadro({ indexedDB: null }), null);
  assert.equal(await eliminaQuadro({ indexedDB: null }), false);
  for (const rompi of ['open', 'put']) {
    const { indexedDB } = falsoIndexedDB({ rompi });
    assert.equal(await salvaQuadro(anteprima(), { indexedDB }), false);
  }
  const lancia = {
    open() {
      throw new Error('SecurityError');
    },
  };
  assert.equal(await salvaQuadro(anteprima(), { indexedDB: lancia }), false);
  assert.equal(await leggiQuadro({ indexedDB: lancia }), null);
  assert.equal(await eliminaQuadro({ indexedDB: lancia }), false);
  assert.equal(await salvaQuadro({ forma: 'x' }, { indexedDB: falsoIndexedDB().indexedDB }), false, 'no image: nothing to save');
});

test('"Salva ed esci" saves, then navigates', async () => {
  const eventi = [];
  const esito = await salvaEdEsci({ salva: async () => (eventi.push('salva'), true), vai: () => eventi.push('vai') });
  assert.equal(esito, true);
  assert.deepEqual(eventi, ['salva', 'vai']);
});

test('"Salva ed esci" stays when the save fails, says false, and throws nothing', async () => {
  const eventi = [];
  const vai = () => eventi.push('vai');
  assert.equal(await salvaEdEsci({ salva: async () => false, vai }), false);
  assert.equal(
    await salvaEdEsci({
      salva: async () => {
        throw new Error('quota');
      },
      vai,
    }),
    false,
  );
  assert.equal(
    await salvaEdEsci({
      salva: () => {
        throw new Error('sync');
      },
      vai,
    }),
    false,
  );
  assert.deepEqual(eventi, []);
});

test('a 201 saves the preview straight away; any other outcome saves nothing', async () => {
  const eventi = [];
  const salva = async () => eventi.push('salva');
  assert.equal(await salvaDopoInvio('ok', salva), true);
  for (const stato of ['dati', 'riprova', 'limite', 'rifiutata']) assert.equal(await salvaDopoInvio(stato, salva), false);
  assert.deepEqual(eventi, ['salva']);
});

test('a failing save after a 201 throws nothing', async () => {
  assert.equal(
    await salvaDopoInvio('ok', async () => {
      throw new Error('quota');
    }),
    false,
  );
});

// --- 0.6-T7 (D211): the painting whose request waits in the outbox -------------

const IN_CODA = '5f0e8a52-7c1b-4d0e-9a3f-2b6c4d8e1f90';
const accodato = () => anteprima({ percorso: percorso(), stato: 'in-coda', inCoda: IN_CODA });

test('a queued painting keeps the outbox id and the whole journey, with no new record version', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  assert.equal(await salvaQuadro(accodato(), { indexedDB }), true);
  const record = dati.get(CHIAVE);
  assert.equal(record.stato, 'in-coda');
  assert.equal(record.inCoda, IN_CODA);
  assert.equal(record.versione, VERSIONE);
  assert.equal('inviatoIl' in record, false);
  assert.equal(èRiprendibile(await leggiQuadro({ indexedDB })), true, 'the studio can still open it');
  assert.deepEqual(indexedDB.aperture[0], [NOME_DB, 1], 'the database version does not change');
});

test('"in-coda" without an id is an ordinary saved painting', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  await salvaQuadro(anteprima({ percorso: percorso(), stato: 'in-coda' }), { indexedDB });
  assert.equal(dati.get(CHIAVE).stato, 'bozza');
});

test('after a later success the queued painting is sent, as of that moment', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  await salvaQuadro(accodato(), { indexedDB });
  const adesso = () => new Date('2026-12-05T09:00:00Z');
  assert.equal(await quadroInviato(IN_CODA, { indexedDB, adesso }), true);
  const record = dati.get(CHIAVE);
  assert.equal(record.stato, 'inviato');
  assert.equal(record.inviatoIl, '2026-12-05T09:00:00.000Z');
  assert.equal(record.richiesta, IN_CODA, 'its request finds the painting again, for the gift-wrap');
  assert.equal('inCoda' in record, false);
  assert.ok(record.percorso.foto instanceof Blob);
});

test('deleted or refused, the queued painting can be resumed again', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  await salvaQuadro(accodato(), { indexedDB });
  assert.equal(await quadroDaRiprendere(IN_CODA, { indexedDB }), true);
  assert.equal(dati.get(CHIAVE).stato, 'bozza');
  assert.equal('inCoda' in dati.get(CHIAVE), false);
});

test('only the painting waiting for that id changes; with no storage nothing is thrown', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  assert.equal(await quadroInviato(IN_CODA, { indexedDB }), false, 'no painting');
  await salvaQuadro(accodato(), { indexedDB });
  assert.equal(await quadroInviato('another-id', { indexedDB }), false);
  assert.equal(dati.get(CHIAVE).stato, 'in-coda');
  await salvaQuadro(anteprima({ percorso: percorso() }), { indexedDB });
  assert.equal(await quadroDaRiprendere(IN_CODA, { indexedDB }), false, 'a newer painting replaced it');
  assert.equal(await quadroInviato(IN_CODA, { indexedDB: null }), false);
  assert.equal(await quadroDaRiprendere(IN_CODA, { indexedDB: falsoIndexedDB({ rompi: 'open' }).indexedDB }), false);
});

// --- 0.7-T9: a device more than one account uses ------------------------------

test('one account\'s painting is put aside for it when another signs in, and comes back', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  const env = { indexedDB };
  await salvaQuadro(anteprima({ percorso: percorso(), utente: 'A' }), env);
  assert.equal(await entraQuadro('A', env), false);

  assert.equal(await entraQuadro('B', env), true);
  assert.equal(await leggiQuadro(env), null);
  await salvaQuadro(anteprima({ forma: 'tondo', percorso: percorso(), utente: 'B' }), env);

  assert.equal(await entraQuadro('A', env), true);
  const diA = await leggiQuadro(env);
  assert.equal(diA.utente, 'A');
  assert.equal(diA.forma, 'orizzontale');
  assert.equal(èRiprendibile(diA), true);
  assert.deepEqual([...dati.keys()].sort(), [chiaveDi('B'), CHIAVE]);

  assert.equal(await entraQuadro('B', env), true);
  assert.equal((await leggiQuadro(env)).forma, 'tondo');
});

test('a painting saved while signed out becomes the account\'s at the sign-in, and only that one\'s', async () => {
  const { indexedDB } = falsoIndexedDB();
  const env = { indexedDB };
  await salvaQuadro(anteprima({ percorso: percorso() }), env);
  assert.equal(await entraQuadro('A', env), false);
  assert.equal((await leggiQuadro(env)).utente, 'A');
  assert.equal(await entraQuadro('B', env), true);
  assert.equal(await leggiQuadro(env), null);
});

test('a queued painting put aside is still marked as sent when its request arrives', async () => {
  const { indexedDB, dati } = falsoIndexedDB();
  const env = { indexedDB };
  await salvaQuadro({ ...accodato(), utente: 'A' }, env);
  await entraQuadro('B', env);
  assert.equal(await quadroInviato(IN_CODA, env), true);
  assert.equal(dati.get(chiaveDi('A')).stato, 'inviato');
  assert.equal(await entraQuadro('A', { indexedDB: null }), false);
});

test('every way into the studio opens the painting on its easel (0.9.4-T1)', async () => {
  const { readFile } = await import('node:fs/promises');
  const leggi = (f) => readFile(new URL(f, import.meta.url), 'utf8');
  const { indirizzoDelQuadro } = await import('./ingresso-cavalletto.mjs');
  const quadro = { versione: 2, stato: 'bozza', percorso: { risposte: {}, foto: {} } };
  // Door, tile and swipe share the exit's route; the menu has its own link; a direct address may ask for a new painting.
  const uscita = JSON.stringify(JSON.parse(await leggi('../data/ingresso-uscite.json'))).match(/"route":"(\/dimmi[^"]*)"/)[1];
  const menu = (await leggi('../components/Nav.astro')).match(/href: '(\/dimmi[^']*)'/)[1];
  for (const via of [uscita, menu, indirizzoDelQuadro(quadro), '/dimmi-il-tuo-quadro/', '/dimmi-il-tuo-quadro/?nuovo']) {
    const { search } = new URL(via, 'https://x.it');
    assert.equal(avvioDelloStudio(quadro, search), 'riprendi', via);
    assert.equal(avvioDelloStudio(null, search), search === '?nuovo' ? 'nuovo' : 'scelta', `${via}, nothing saved`);
  }
});

test('a painting that has left for Marina is shown too, and lets a new one begin', () => {
  for (const stato of ['inviato', 'in-coda']) {
    const quadro = { versione: 2, stato, percorso: { risposte: {}, foto: {} } };
    assert.equal(avvioDelloStudio(quadro, ''), 'riprendi');
    assert.equal(avvioDelloStudio(quadro, '?nuovo'), 'nuovo');
  }
  assert.equal(avvioDelloStudio({ immagine: {} }, '?riprendi'), 'scelta', 'a preview alone cannot be resumed');
});

test('stessoQuadro: another save, another state or none is another painting', () => {
  const a = { salvatoIl: '1', stato: 'bozza' };
  assert.ok(stessoQuadro(a, { ...a }) && stessoQuadro(null, null));
  assert.ok(!stessoQuadro(a, { ...a, salvatoIl: '2' }) && !stessoQuadro(a, { ...a, stato: 'inviato' }) && !stessoQuadro(a, null));
});
