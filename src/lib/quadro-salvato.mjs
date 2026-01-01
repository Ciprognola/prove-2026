// The visitor's finished preview, kept in their browser only (0.5-T5, D148):
// one record in IndexedDB, written by "Salva ed esci" (or after a sent request)
// and read by the hall, which shows it on the easel. Since 0.5.5 (D159) the
// record is the whole journey: the answers and the photo come with the preview
// (version 2), and the studio can resume from it. A version-1 record (a preview
// only) still shows on the easel and cannot be resumed. Since 0.6-T7 (D211) a
// painting whose request waits in the outbox is `in-coda`, holding that
// record's id (`inCoda`), or, since 0.9.2-T3 (D445), one whose offer waits for the button
// in the email sent to `attende`; the record's shape is otherwise the same, so the
// database and the record version do not change. Nothing in this file
// sends anything: the record never leaves the browser. Every IndexedDB call is
// wrapped, so with no IndexedDB (or private browsing, or any error) saving
// and reading quietly give nothing and never throw.

export const NOME_DB = 'casa-di-marina';
export const NOME_STORE = 'quadro';
export const CHIAVE = 'ultimo';
/** Where another account's painting waits, on a device more than one account uses (0.7-T9, D285). */
export const chiaveDi = (utente) => `di:${utente}`;
/** On `window`: the painting shown on this device changed because an account signed in (0.7-T9). */
export const EVENTO_QUADRO = 'casa-di-marina:quadro';
export const LATO_MAX = 1200;
export const QUALITA_JPEG = 0.85;
/** The record's version: 2 holds the journey (D159); a record without one is version 1. */
export const VERSIONE = 2;

// --- The pixels ---------------------------------------------------------------

/**
 * Bakes the grey or sepia tone of another painting method (D136) into RGBA
 * pixels, with the matrices of the CSS filters `grayscale(1)` and `sepia(1)`
 * that the easel shows (filtroTono), so the saved image looks the same.
 * Changes `data` in place; no tone leaves it as it is.
 * @param {Uint8ClampedArray | number[]} data RGBA
 * @param {'grigio' | 'seppia' | null} tono
 */
export function applicaTono(data, tono) {
  if (tono !== 'grigio' && tono !== 'seppia') return data;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (tono === 'grigio') {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      data[i] = data[i + 1] = data[i + 2] = y;
    } else {
      data[i] = 0.393 * r + 0.769 * g + 0.189 * b;
      data[i + 1] = 0.349 * r + 0.686 * g + 0.168 * b;
      data[i + 2] = 0.272 * r + 0.534 * g + 0.131 * b;
    }
  }
  return data;
}

/** The size with the long side at most `max`, never enlarged. */
export function dimensioniLimitate(w, h, max = LATO_MAX) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** The part of a `sw` × `sh` picture that covers a box of this proportion (like object-fit: cover). */
export function ritaglioCover(sw, sh, aspect) {
  if (!(aspect > 0) || sw <= 0 || sh <= 0) return { x: 0, y: 0, w: sw, h: sh };
  if (sw / sh > aspect) {
    const w = sh * aspect;
    return { x: (sw - w) / 2, y: 0, w, h: sh };
  }
  const h = sw / aspect;
  return { x: 0, y: (sh - h) / 2, w: sw, h };
}

/**
 * The finished painting as a JPEG: what the easel shows (the canvas, covering the canvas's proportion),
 * the tone in the pixels, the long side at most 1200 px. A tondo stays rectangular: the round mask is
 * applied where it is shown. Resolves to null when it cannot be made.
 * @param {CanvasImageSource & { width: number, height: number }} sorgente the studio's painting canvas
 * @param {{ aspect: number, tono: 'grigio' | 'seppia' | null }} opzioni
 * @param {{ creaCanvas?: (w: number, h: number) => HTMLCanvasElement }} [env]
 * @returns {Promise<Blob | null>}
 */
export async function creaAnteprima(sorgente, { aspect, tono }, { creaCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }) } = {}) {
  try {
    const crop = ritaglioCover(sorgente.width, sorgente.height, aspect);
    const { w, h } = dimensioniLimitate(crop.w, crop.h);
    const canvas = creaCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sorgente, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
    if (tono === 'grigio' || tono === 'seppia') {
      const pixels = ctx.getImageData(0, 0, w, h);
      applicaTono(pixels.data, tono);
      ctx.putImageData(pixels, 0, 0);
    }
    return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? null), 'image/jpeg', QUALITA_JPEG));
  } catch {
    return null;
  }
}

// --- IndexedDB ----------------------------------------------------------------

const promessa = (richiesta) =>
  new Promise((resolve, reject) => {
    richiesta.onsuccess = () => resolve(richiesta.result);
    richiesta.onerror = () => reject(richiesta.error ?? new Error('indexedDB request failed'));
  });

function apri(idb) {
  return new Promise((resolve, reject) => {
    const richiesta = idb.open(NOME_DB, 1);
    richiesta.onupgradeneeded = () => {
      if (!richiesta.result.objectStoreNames.contains(NOME_STORE)) richiesta.result.createObjectStore(NOME_STORE);
    };
    richiesta.onsuccess = () => resolve(richiesta.result);
    richiesta.onerror = () => reject(richiesta.error ?? new Error('indexedDB open failed'));
    richiesta.onblocked = () => reject(new Error('indexedDB open blocked'));
  });
}

async function conStore(idb, modo, azione) {
  const db = await apri(idb);
  try {
    const tx = db.transaction(NOME_STORE, modo);
    const fine = new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'));
    });
    const risultato = await azione(tx.objectStore(NOME_STORE));
    await fine;
    return risultato;
  } finally {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
}

const idbDi = (env) => env?.indexedDB ?? globalThis.indexedDB ?? null;

/**
 * Saves the painting, replacing the one before. With a `percorso` (the journey: its answers and the photo as a
 * JPEG Blob) the record is version 2 and can be resumed; without one it is a version-1 preview. Resolves to true
 * when it was written, false otherwise (never throws).
 * @param {{ immagine: Blob, forma: string, larghezzaCm: number, altezzaCm: number, percorso?: { risposte: object, foto: Blob, seme?: number }, stato?: 'bozza' | 'inviato' | 'in-coda', inviatoIl?: string, inCoda?: string, attende?: string, richiesta?: string, utente?: string | null }} anteprima
 *   `richiesta`: the id the browser gave to the sent request, to find it in the account (0.8-T3)
 *   `utente`: the account signed in, whose painting it is (0.7-T9)
 * @param {{ indexedDB?: IDBFactory, adesso?: () => Date }} [env]
 */
export async function salvaQuadro(anteprima, env = {}) {
  try {
    const idb = idbDi(env);
    if (!idb || !anteprima?.immagine) return false;
    const adesso = (env.adesso?.() ?? new Date()).toISOString();
    const record = {
      immagine: anteprima.immagine,
      forma: anteprima.forma,
      larghezzaCm: anteprima.larghezzaCm,
      altezzaCm: anteprima.altezzaCm,
      salvatoIl: adesso,
    };
    if (anteprima.utente) record.utente = anteprima.utente;
    if (anteprima.percorso) {
      record.versione = VERSIONE;
      record.stato = anteprima.stato === 'inviato' ? 'inviato' : anteprima.stato === 'in-coda' && anteprima.inCoda ? 'in-coda' : 'bozza';
      if (record.stato === 'inviato') record.inviatoIl = anteprima.inviatoIl ?? adesso;
      if (record.stato === 'inviato' && anteprima.richiesta) record.richiesta = anteprima.richiesta;
      if (record.stato === 'in-coda') record.inCoda = anteprima.inCoda;
      if (record.stato === 'in-coda' && anteprima.attende) record.attende = anteprima.attende;
      record.percorso = { risposte: anteprima.percorso.risposte, foto: anteprima.percorso.foto };
      if (Number.isFinite(anteprima.percorso.seme)) record.percorso.seme = anteprima.percorso.seme;
    }
    await conStore(idb, 'readwrite', (store) => promessa(store.put(record, CHIAVE)));
    return true;
  } catch {
    return false;
  }
}

/** Whether a saved record holds a whole journey (version 2) that the studio can resume. */
export function èRiprendibile(record) {
  return record?.versione === VERSIONE && Boolean(record.percorso?.risposte) && Boolean(record.percorso?.foto);
}

/**
 * How the studio opens (0.9.4-T1, D480): a painting on the easel is shown at once, whatever the way in. Only one
 * that has left for Marina (`inviato`, `in-coda`) lets "Inizia un quadro nuovo" (`?nuovo`) begin another.
 * @param {object | null} record the saved record
 * @param {string} [ricerca] the address's query
 * @returns {'riprendi' | 'nuovo' | 'scelta'}
 */
export function avvioDelloStudio(record, ricerca = '') {
  const nuovo = new URLSearchParams(ricerca).has('nuovo');
  if (èRiprendibile(record) && !(nuovo && record.stato !== 'bozza')) return 'riprendi';
  return nuovo ? 'nuovo' : 'scelta';
}

/** Whether two readings of the saved painting are the same one, in the same state. */
export function stessoQuadro(a, b) {
  return a?.salvatoIl === b?.salvatoIl && a?.stato === b?.stato;
}

/** The saved painting, or null (none, no IndexedDB, or any error). */
export async function leggiQuadro(env = {}) {
  try {
    const idb = idbDi(env);
    if (!idb) return null;
    const record = await conStore(idb, 'readonly', (store) => promessa(store.get(CHIAVE)));
    return record?.immagine ? record : null;
  } catch {
    return null;
  }
}

/** Deletes the saved painting. Resolves to true when it is gone (or never was), false on an error. */
export async function eliminaQuadro(env = {}) {
  try {
    const idb = idbDi(env);
    if (!idb) return false;
    await conStore(idb, 'readwrite', (store) => promessa(store.delete(CHIAVE)));
    return true;
  } catch {
    return false;
  }
}

/**
 * `utente` signed in on this device (0.7-T9, D285): the painting of another account is put aside for it, this
 * account's own comes back if one was put aside, and one saved while signed out becomes this account's.
 * Resolves to whether the painting shown is another one (or none) now.
 * @param {string} utente
 */
export async function entraQuadro(utente, env = {}) {
  try {
    const idb = idbDi(env);
    if (!idb) return false;
    return await conStore(idb, 'readwrite', async (store) => {
      const attuale = await promessa(store.get(CHIAVE));
      if (attuale?.utente === utente) return false;
      if (attuale && !attuale.utente) {
        await promessa(store.put({ ...attuale, utente }, CHIAVE));
        return false;
      }
      const suo = await promessa(store.get(chiaveDi(utente)));
      if (!attuale && !suo) return false;
      if (attuale) await promessa(store.put(attuale, chiaveDi(attuale.utente)));
      if (suo) {
        await promessa(store.put(suo, CHIAVE));
        await promessa(store.delete(chiaveDi(utente)));
      } else await promessa(store.delete(CHIAVE));
      return true;
    });
  } catch {
    return false;
  }
}

/** Rewrites the painting waiting for the outbox record `id`; another painting is left alone. */
async function cambiaInCoda(id, cambia, env) {
  try {
    const idb = idbDi(env);
    if (!idb) return false;
    return await conStore(idb, 'readwrite', async (store) => {
      // Also one put aside for another account: its request may arrive meanwhile.
      for (const chiave of await promessa(store.getAllKeys())) {
        const record = await promessa(store.get(chiave));
        if (record?.stato !== 'in-coda' || record.inCoda !== id) continue;
        const { inCoda, attende, ...resto } = record;
        await promessa(store.put(cambia(resto), chiave));
        return true;
      }
      return false;
    });
  } catch {
    return false;
  }
}

/** The queued request arrived: the painting is a sent one, as of now (0.6-T7). Resolves to whether it changed. */
export function quadroInviato(id, env = {}) {
  return cambiaInCoda(id, (record) => ({ ...record, stato: 'inviato', richiesta: id, inviatoIl: (env.adesso?.() ?? new Date()).toISOString() }), env);
}

/** The queued request got there and waits for the button in its email (0.9.2-T3, D445). */
export function quadroAspetta(id, email, env = {}) {
  return cambiaInCoda(id, (record) => ({ ...record, stato: 'in-coda', inCoda: id, attende: email }), env);
}

/** The queued request was deleted or refused: the painting is a saved one again, to resume (0.6-T7). */
export function quadroDaRiprendere(id, env = {}) {
  return cambiaInCoda(id, (record) => ({ ...record, stato: 'bozza' }), env);
}

// --- The ending's ways out ----------------------------------------------------

/**
 * "Salva ed esci": saves the painting, and leaves for the hall only when it was saved: a visitor sent to the
 * hall with nothing on the easel would lose the painting. Resolves to whether it left (never throws).
 * @param {{ salva: () => Promise<unknown>, vai: () => void }} opzioni `salva` resolves to true when the record was written
 */
export async function salvaEdEsci({ salva, vai }) {
  let salvato = false;
  try {
    salvato = (await salva()) === true;
  } catch {
    salvato = false;
  }
  if (salvato) vai();
  return salvato;
}

/**
 * After a request was sent: a 201 ("ok") keeps the preview at once, so a visitor who leaves without
 * pressing "Esci" still finds the painting in the hall. Any other outcome saves nothing. Never throws.
 * @param {string} stato the outcome of inviaCommissione
 * @param {() => Promise<unknown>} salva
 */
export async function salvaDopoInvio(stato, salva) {
  if (stato !== 'ok') return false;
  try {
    await salva();
    return true;
  } catch {
    return false;
  }
}
