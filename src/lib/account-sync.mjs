// ♡, cart, the paintings seen and the white-wall hint follow the account
// (0.6-T6, D209, ADR-014). Loaded by account-client.mjs only while signed in
// with an open account. The browser keeps its own copy (quadri-preferenze.mjs
// and the hint key), so the site works as before; this module keeps the two in
// step through the Worker's /api/account/preferenze:
//
// - at a sign-in, or the first load on a device that has not merged this user
//   yet (the marker): account ∪ browser, written to both, then POST /collega;
// - at later loads: the account replaces the browser's lists; if an earlier
//   save failed (the flag), it is the same merge as at a sign-in, so lists
//   saved from other devices meanwhile are not overwritten;
// - on every change of the visitor's (`origine: 'locale'`): the full lists are
//   saved, debounced; the flag is set until the save succeeds.
//
// What another account left on this device is taken away first (0.7-T9,
// account-dispositivo.mjs): the merge only ever sees this account's lists and
// what a signed-out visitor added.
//
// The pure parts (caps, union, the start decision) are exported for tests and
// for the Worker, which applies the same caps.
import { CHIAVE_AIUTO, CHIAVE_DA_SALVARE, CHIAVE_UNITO, annota, entra, leggi, scrivi } from './account-dispositivo.mjs';
import { EVENTO_PREFERENZE } from './quadri-preferenze.mjs';

export { CHIAVE_AIUTO, CHIAVE_DA_SALVARE, CHIAVE_UNITO };

export const LIMITI = { piace: 500, carrello: 20, visti: 2000, diario: 500 };
export const RITARDO_SALVA_MS = 800;

/** Strings only, no duplicates (first one kept), at most `max`: the most recent, at the end. */
export function limita(lista, max) {
  const valori = Array.isArray(lista) ? lista.filter((s) => typeof s === 'string' && s.length > 0) : [];
  const unici = [...new Set(valori)];
  return unici.length > max ? unici.slice(unici.length - max) : unici;
}

/** The five values, cleaned and capped; anything missing is empty or false. */
export function normalizza(liste = {}) {
  return {
    piace: limita(liste.piace, LIMITI.piace),
    carrello: limita(liste.carrello, LIMITI.carrello),
    visti: limita(liste.visti, LIMITI.visti),
    diario: limita(liste.diario, LIMITI.diario),
    aiuto_muro: liste.aiuto_muro === true,
  };
}

/** Account ∪ browser: the account's order first, then what only the browser had; the hint if either has it. */
export function unisci(account, browser) {
  const a = normalizza(account);
  const b = normalizza(browser);
  return normalizza({
    piace: [...a.piace, ...b.piace],
    carrello: [...a.carrello, ...b.carrello],
    visti: [...a.visti, ...b.visti],
    diario: [...a.diario, ...b.diario],
    aiuto_muro: a.aiuto_muro || b.aiuto_muro,
  });
}

/**
 * What to do when the sync starts.
 * @param {{ accesso: boolean, marker: string | null, utenteId: string, daSalvare: boolean }} stato
 *   `accesso`: this page load follows a sign-in (sign-in, email confirmation, new password)
 * @returns {'unisci' | 'rispecchia'}
 */
export function decidiAvvio({ accesso, marker, utenteId, daSalvare }) {
  // After a failed save the account may hold what other devices saved meanwhile:
  // merge, never overwrite it with this browser's lists.
  if (accesso || marker !== utenteId || daSalvare) return 'unisci';
  return 'rispecchia';
}

/** Forgets that this device merged an account (sign-out). */
export function dimenticaUnione(storage) {
  scrivi(storage, CHIAVE_UNITO, null);
}

/**
 * @param {{
 *   utenteId: string,
 *   token: () => Promise<string | null>,
 *   prefs: { state: { piace: string[], carrello: string[], visti: string[], diario: string[] }, sostituisci(liste: object, origine?: string): void },
 *   storage: Storage | null,
 *   fetchImpl?: typeof fetch,
 *   finestra?: EventTarget,
 *   ritardoMs?: number,
 * }} opzioni
 */
export function creaSync({ utenteId, token, prefs, storage, fetchImpl = globalThis.fetch, finestra = globalThis.window, ritardoMs = RITARDO_SALVA_MS }) {
  let pronto = false;
  let cambiatoPrima = false;
  let inizio = normalizza(); // the browser's lists when the first run started
  let timer = 0;
  let fermo = false;
  let allineato = false; // the first run worked: saving the full lists overwrites nothing unseen

  async function chiama(method, path, body) {
    const t = await token();
    if (!t) throw new Error('sessione');
    const headers = { Authorization: `Bearer ${t}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const risposta = await fetchImpl(`/api/account/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    // 403: the account was closed (elsewhere): no more syncing on this page.
    if (risposta.status === 403) ferma();
    if (!risposta.ok) throw Object.assign(new Error(path), { status: risposta.status });
    return risposta.json();
  }

  const locale = () => ({ ...prefs.state, aiuto_muro: leggi(storage, CHIAVE_AIUTO) === '1' });

  /** Only what was added since: what the browser had before may have been taken away on another device. */
  function aggiunteDa(prima) {
    const ora = normalizza(locale());
    const nuove = (lista) => ora[lista].filter((s) => !prima[lista].includes(s));
    return { piace: nuove('piace'), carrello: nuove('carrello'), visti: nuove('visti'), diario: nuove('diario') };
  }

  /**
   * Writes the account's lists into the browser; the scene clients redraw on the event.
   * What was added here while the first run was going on stays, and is saved after it (0.9-T4):
   * the first page of the diary is read before the account has answered.
   */
  function rispecchia(liste) {
    const n = cambiatoPrima ? unisci(liste, aggiunteDa(inizio)) : normalizza(liste);
    scrivi(storage, CHIAVE_AIUTO, n.aiuto_muro ? '1' : null);
    prefs.sostituisci(n, 'account');
    annota(storage, utenteId);
  }

  async function salva(liste) {
    scrivi(storage, CHIAVE_DA_SALVARE, '1');
    const salvate = await chiama('PUT', 'preferenze', normalizza(liste));
    scrivi(storage, CHIAVE_DA_SALVARE, null);
    return salvate;
  }

  function programma() {
    clearTimeout(timer);
    scrivi(storage, CHIAVE_DA_SALVARE, '1');
    timer = setTimeout(() => {
      if (!fermo) salva(locale()).catch(() => {});
    }, ritardoMs);
  }

  /** Stops listening (sign-out, account closed). A pending save is dropped; the flag keeps it for later. */
  function ferma() {
    fermo = true;
    clearTimeout(timer);
    finestra?.removeEventListener(EVENTO_PREFERENZE, suCambio);
  }

  /** Saves now what still waits for its turn (before a sign-out); quiet when it fails: the flag stays. */
  async function salvaSubito() {
    if (fermo || leggi(storage, CHIAVE_DA_SALVARE) !== '1') return;
    clearTimeout(timer);
    await (allineato ? salva(locale()) : avvia()).catch(() => {});
  }

  function suCambio(event) {
    if (fermo || event.detail?.origine !== 'locale') return;
    if (pronto) programma();
    else cambiatoPrima = true;
  }

  /** @param {{ accesso?: boolean }} [opzioni] */
  async function avvia({ accesso = false } = {}) {
    if (fermo) return null;
    entra(storage, prefs, utenteId);
    inizio = normalizza(locale());
    finestra?.addEventListener(EVENTO_PREFERENZE, suCambio);
    const modo = decidiAvvio({ accesso, marker: leggi(storage, CHIAVE_UNITO), utenteId, daSalvare: leggi(storage, CHIAVE_DA_SALVARE) === '1' });
    try {
      if (modo === 'unisci') {
        const account = await chiama('GET', 'preferenze');
        const unione = unisci(account, locale());
        let salvate = unione;
        try {
          salvate = await salva(unione);
        } catch {
          /* the flag stays: the next load merges and saves again */
        }
        if (!fermo) {
          rispecchia(salvate);
          scrivi(storage, CHIAVE_UNITO, utenteId);
        }
        await chiama('POST', 'collega', {}).catch(() => {});
      } else {
        const account = await chiama('GET', 'preferenze');
        if (!fermo) rispecchia(account);
      }
      allineato = true;
      return modo;
    } finally {
      pronto = true;
      if (cambiatoPrima && !fermo) programma();
    }
  }

  return {
    avvia,
    salvaSubito,
    ferma,
  };
}
