// The outbox (0.6-T7, D211, ADR-009): a message, a purchase request or a
// commission that cannot reach the site is kept in the browser and sent again
// until it arrives. Every request carries an id made here (`id_browser`), so
// the Worker stores it once however often it is sent.
//
// This file is the rules and the storage, with `fetch`, the clock and
// IndexedDB injected, so it runs under node --test. The page wiring (when to
// send, the popup, the notices) is in posta-in-uscita-client.mjs. Nothing here
// holds visitor-facing text.
//
// A record: { id, tipo: 'messaggio' | 'richiesta' | 'commissione', creataIl,
// visita, utente (the account signed in when it was kept, or null), esito: 'riprova' | 'limite' | 'accesso', tentativi, prossimoTentativo, dati,
// foto?, anteprima?, titoli?, sospesa? }. `prossimoTentativo` is null once the
// automatic attempts are used up, or while it waits for its account (`accesso`,
// 0.9.1-T11); `sospesa` while the page that queued it is
// still writing what belongs to it.
//
// Its own database: the saved painting's one (quadro-salvato.mjs) is left as it
// is. Every IndexedDB call is wrapped, so with no IndexedDB (or private
// browsing, or any error) nothing is kept and nothing throws.

export const NOME_DB = 'casa-di-marina-posta';
export const NOME_STORE = 'uscita';
export const CHIAVE_VISITA = 'casa-di-marina.visita';
export const NOME_LUCCHETTO = 'casa-di-marina-posta';
/** The waits before the first, the second and every later automatic attempt. */
export const ATTESE_MS = [2, 10, 30].map((minuti) => minuti * 60_000);
export const TENTATIVI_MASSIMI = 10;
/**
 * The quick tries after a reconnection whose first try failed. Close together
 * while nothing reaches the site (`rete`); farther apart when it answers with
 * an error, as those tries count for the Worker's rate limit.
 */
export const RIPRESE_MS = { rete: [1, 2, 4, 8, 15, 30, 60].map((s) => s * 1000), errore: [3, 10, 30].map((s) => s * 1000) };
/** The first try after a reconnection gives up sooner: on a phone it often hangs on a line that is not ready. A repeat is safe (one id, stored once). */
export const PRIMA_PROVA_TIMEOUT_MS = 8_000;
export const ATTESA_TOKEN_MS = 2000;
export const INVIO_JSON_TIMEOUT_MS = 20_000;
export const INDIRIZZI = { messaggio: '/api/contact', richiesta: '/api/richiesta' };

/** A lowercase v4 UUID, also where `randomUUID` is missing (older browsers, plain http). */
export function nuovoId(cripto = globalThis.crypto) {
  if (typeof cripto.randomUUID === 'function') return cripto.randomUUID();
  const b = cripto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * What a send means, one table for the three forms. `ok`: stored. `riprova`:
 * it did not get there (network, timeout, 5xx, or an answer the Worker never
 * gives, such as a captive portal's page). `limite`: too many requests, later.
 * `rifiutata`: refused for what it says or where it went (400, 403, 404, 405,
 * 409, 413 and any other 4xx): never sent again.
 * @param {number | 'rete'} stato the HTTP status, or `rete`
 * @returns {'ok' | 'riprova' | 'limite' | 'rifiutata'}
 */
export function classifica(stato) {
  if (stato === 201) return 'ok';
  if (stato === 429) return 'limite';
  if (stato !== 408 && typeof stato === 'number' && stato >= 400 && stato < 500) return 'rifiutata';
  return 'riprova';
}

/**
 * The access token, or null: never throws and never takes longer than
 * `attesaMs`. Offline, loading supabase-js or refreshing an expired token can
 * fail or hang; the request then goes without a token (D210 links it by email).
 * @param {() => Promise<string | null>} token
 */
export async function tokenSicuro(token, { attesaMs = ATTESA_TOKEN_MS } = {}) {
  let timer;
  try {
    const risultato = await Promise.race([
      Promise.resolve().then(token),
      new Promise((resolve) => {
        timer = setTimeout(resolve, attesaMs, null);
      }),
    ]);
    return typeof risultato === 'string' && risultato ? risultato : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One attempt at a JSON request (contact message, purchase request). Never throws.
 * @returns {Promise<{ esito: ReturnType<typeof classifica>, status: number | 'rete', body: any }>}
 */
export async function inviaJson(url, dati, { fetch: doFetch = globalThis.fetch, token = async () => null, timeoutMs = INVIO_JSON_TIMEOUT_MS, attesaTokenMs } = {}) {
  const accesso = await tokenSicuro(token, { attesaMs: attesaTokenMs });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const risposta = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(accesso ? { Authorization: `Bearer ${accesso}` } : {}) },
      body: JSON.stringify(dati),
      signal: controller.signal,
    });
    const body = await risposta.json().catch(() => null);
    return { esito: classifica(risposta.status), status: risposta.status, body };
  } catch {
    return { esito: 'riprova', status: 'rete', body: null };
  } finally {
    clearTimeout(timer);
  }
}

// --- The visit -----------------------------------------------------------------

/**
 * This browser session's random id, made at its first page. Without
 * sessionStorage each page gets its own, so what it queued is offered at the next.
 * @param {() => Storage} storage a getter: reading `sessionStorage` itself can throw
 */
export function visitaCorrente(storage, nuovo = nuovoId) {
  try {
    const sessione = storage();
    const salvata = sessione.getItem(CHIAVE_VISITA);
    if (salvata) return salvata;
    const visita = nuovo();
    sessione.setItem(CHIAVE_VISITA, visita);
    return visita;
  } catch {
    return nuovo();
  }
}

export const diVisitaPrecedente = (record, visita) => record.visita !== visita;

/**
 * Whether the popup may list this record (0.7-T9): never another account's to the one signed in, who could read
 * what it is and delete it. It waits for its own account, or for a visit with nobody signed in.
 * @param {{ utente?: string | null }} record
 * @param {string | null} utente
 */
export const siOffre = (record, utente) => !record.utente || !utente || record.utente === utente;

// --- A record's life -----------------------------------------------------------

/** A request just refused by the connection or by the rate limit, to be kept. */
export function nuovoRecord({ id, tipo, visita, utente = null, esito, dati, foto = null, anteprima = null, titoli = null }, ora) {
  return {
    id,
    tipo,
    creataIl: new Date(ora).toISOString(),
    visita,
    utente,
    esito,
    tentativi: 0,
    prossimoTentativo: ora + ATTESE_MS[0],
    dati,
    ...(foto ? { foto } : {}),
    ...(anteprima ? { anteprima } : {}),
    ...(titoli ? { titoli } : {}),
  };
}

/** After an automatic attempt that did not get there: the next wait, or no more of them. */
export function dopoTentativo(record, esito, ora) {
  const tentativi = record.tentativi + 1;
  const attesa = ATTESE_MS[Math.min(tentativi, ATTESE_MS.length - 1)];
  return { ...record, esito, tentativi, prossimoTentativo: tentativi >= TENTATIVI_MASSIMI ? null : ora + attesa };
}

/** After "Invia ora" that did not get there: it belongs to this visit and is sent by itself again. */
export function adotta(record, visita, esito, ora) {
  return { ...record, visita, esito, tentativi: 0, prossimoTentativo: ora + ATTESE_MS[0] };
}

/**
 * Whether the page may send this record by itself now. Only this visit's. A
 * record that waits for the connection does not wait its back-off out when
 * something says it may be back: the `online` event, a page load (`avvio`),
 * the visitor's return to the page or a quick try after those (`ripresa`,
 * 0.6-T8). A rate-limited one always waits.
 * One that waits for its account (0.9.1-T11) goes when someone signs in (`accesso`), and only then.
 * @param {{ visita: string, motivo: 'online' | 'ripresa' | 'avvio' | 'scadenza' | 'accesso', ora: number }} quando
 */
export function daInviare(record, { visita, motivo, ora }) {
  if (motivo === 'accesso') return record.esito === 'accesso' && !diVisitaPrecedente(record, visita);
  if (diVisitaPrecedente(record, visita) || record.sospesa || record.prossimoTentativo === null) return false;
  return record.prossimoTentativo <= ora || (motivo !== 'scadenza' && record.esito === 'riprova');
}

/** After a try outside the back-off that did not get there: it does not use up the automatic attempts, and the wait starts from the first one. */
export function dopoRipresa(record, esito, ora) {
  return { ...record, esito, prossimoTentativo: ora + ATTESE_MS[0] };
}

/**
 * How long until quick try number `ripresa` (from 0) after a round, or null: none is left, or nothing needs one.
 * @param {{ esito: string, status?: number | 'rete' }[]} eventi the round's attempts
 */
export function prossimaRipresa(eventi, ripresa) {
  const mancate = eventi.filter((e) => e.esito === 'riprova');
  if (mancate.length === 0) return null;
  // A commission's attempt has no status: it counts as an answer, the slower pace.
  const passi = mancate.every((e) => e.status === 'rete') ? RIPRESE_MS.rete : RIPRESE_MS.errore;
  return passi[ripresa] ?? null;
}

/** The time of this visit's next automatic attempt, or null. */
export function prossimaScadenza(records, visita) {
  const tempi = records.filter((r) => !diVisitaPrecedente(r, visita) && !r.sospesa && r.prossimoTentativo !== null).map((r) => r.prossimoTentativo);
  return tempi.length > 0 ? Math.min(...tempi) : null;
}

/**
 * The access token to send a kept request with, or null (0.6-T9). On a shared
 * device someone else may have signed in since: their token would put the
 * request in their profile. So it goes only with the account it was made with
 * or, when it was made signed out (or kept before 0.6-T9), with the account
 * that has the request's own email. Without a token a message is stored all
 * the same and D210 links it by its email; the others wait (0.9.1-T11, D405).
 * @param {{ utente?: string | null, dati?: { email?: string } }} record
 * @param {{ access_token?: string, user?: { id?: string, email?: string } } | null} sessione
 */
export function tokenPerRecord(record, sessione) {
  const token = sessione?.access_token;
  const { id, email } = sessione?.user ?? {};
  if (!token || !id) return null;
  if (record.utente) return record.utente === id ? token : null;
  const pulita = (e) => (typeof e === 'string' ? e.trim().toLowerCase() : '');
  return pulita(email) !== '' && pulita(email) === pulita(record.dati?.email) ? token : null;
}

// --- Sending what is kept --------------------------------------------------------

/** One attempt at a kept record: sent or refused, it goes; otherwise `seResta` says how it stays. */
async function tenta(archivio, record, invia, seResta) {
  let risultato;
  try {
    risultato = await invia(record);
  } catch {
    risultato = { esito: 'riprova' };
  }
  if (risultato.esito === 'ok' || risultato.esito === 'rifiutata') await archivio.togli(record.id);
  else {
    const resta = seResta(record, risultato.esito);
    // Nothing to try until its account is signed in: no attempt is used up (D405).
    await archivio.aggiorna(risultato.esito === 'accesso' ? { ...resta, tentativi: record.tentativi, prossimoTentativo: null } : resta);
  }
  return { ...risultato, record };
}

/**
 * The automatic sender: this visit's due records, one after the other. Each is
 * read again before its turn, as the popup or another tab may have removed it.
 * @returns {Promise<{ record: object, esito: string, status?: number | 'rete', body?: any }[]>} one per attempt
 */
export async function inviaScadute({ archivio, invia, visita, motivo, adesso = Date.now, inLinea = () => true }) {
  const eventi = [];
  const dopo = motivo === 'scadenza' ? dopoTentativo : dopoRipresa;
  const quali = (await archivio.tutti()).filter((r) => daInviare(r, { visita, motivo, ora: adesso() }));
  for (const { id } of quali) {
    if (!inLinea()) break;
    const record = await archivio.leggi(id);
    if (!record || !daInviare(record, { visita, motivo, ora: adesso() })) continue;
    eventi.push(await tenta(archivio, record, invia, (r, esito) => dopo(r, esito, adesso())));
  }
  return eventi;
}

/** "Invia ora": the chosen records now. Offline nothing is tried, and they stay for this visit to send. */
export async function inviaOra({ archivio, ids, invia, visita, adesso = Date.now, inLinea = () => true }) {
  const eventi = [];
  for (const id of ids) {
    const record = await archivio.leggi(id);
    if (!record) continue;
    const prova = inLinea() ? invia : async () => ({ esito: 'riprova', status: 'rete' });
    eventi.push(await tenta(archivio, record, prova, (r, esito) => adotta(r, visita, esito, adesso())));
  }
  return eventi;
}

/**
 * The saved painting follows its commission: sent, it becomes a sent request;
 * refused or deleted, it can be resumed again.
 * @param {{ id: string, tipo: string }} record
 * @param {'ok' | 'rifiutata' | 'eliminata' | 'riprova' | 'limite' | 'conferma'} esito `conferma`: it waits for the button in its email (D445)
 * @param {{ quadroInviato: (id: string) => Promise<unknown>, quadroDaRiprendere: (id: string) => Promise<unknown>, quadroAspetta: (id: string, email: string) => Promise<unknown> }} quadro
 */
export async function aggiornaQuadro(record, esito, quadro) {
  if (record.tipo !== 'commissione') return;
  if (esito === 'ok') await quadro.quadroInviato(record.id);
  else if (esito === 'conferma') await quadro.quadroAspetta(record.id, record.dati.email);
  else if (esito === 'rifiutata' || esito === 'eliminata') await quadro.quadroDaRiprendere(record.id);
}

/** The slugs a 409 names as no longer for sale; [] otherwise. */
export function nonPiuInVendita({ status, body }) {
  return status === 409 && Array.isArray(body?.slugs) ? body.slugs.filter((s) => typeof s === 'string') : [];
}

// --- IndexedDB -------------------------------------------------------------------

const promessa = (richiesta) =>
  new Promise((resolve, reject) => {
    richiesta.onsuccess = () => resolve(richiesta.result);
    richiesta.onerror = () => reject(richiesta.error ?? new Error('indexedDB request failed'));
  });

function apri(idb) {
  return new Promise((resolve, reject) => {
    const richiesta = idb.open(NOME_DB, 1);
    richiesta.onupgradeneeded = () => {
      if (!richiesta.result.objectStoreNames.contains(NOME_STORE)) richiesta.result.createObjectStore(NOME_STORE, { keyPath: 'id' });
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
    // Handled here too: a failing request rejects both, and only one is awaited.
    fine.catch(() => {});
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

/**
 * The kept requests. Blobs (the photo, the preview) are stored as they are.
 * Every method resolves, with false, null or [] when there is no storage.
 * @param {{ indexedDB?: IDBFactory | null }} [env]
 */
export function creaArchivio(env = {}) {
  async function con(modo, azione, altrimenti) {
    try {
      const idb = 'indexedDB' in env ? env.indexedDB : globalThis.indexedDB;
      if (!idb) return altrimenti;
      return await conStore(idb, modo, azione);
    } catch {
      return altrimenti;
    }
  }
  return {
    /** @returns {Promise<boolean>} written */
    aggiungi: (record) => con('readwrite', async (store) => (await promessa(store.put(record)), true), false),
    /** Rewrites a record that is still there; one removed meanwhile stays removed. */
    aggiorna: (record) =>
      con(
        'readwrite',
        async (store) => {
          if (!(await promessa(store.get(record.id)))) return false;
          await promessa(store.put(record));
          return true;
        },
        false,
      ),
    leggi: (id) => con('readonly', async (store) => (await promessa(store.get(id))) ?? null, null),
    /** Oldest first. */
    tutti: () => con('readonly', async (store) => (await promessa(store.getAll())).sort((a, b) => a.creataIl.localeCompare(b.creataIl)), []),
    togli: (id) => con('readwrite', async (store) => (await promessa(store.delete(id)), true), false),
  };
}
