// Sending the commission request from the browser (0.5-T4, D140, D141): the
// name, the email, the journey's answers and the re-encoded photo, as one
// multipart POST to `/api/commissione`. The photo leaves the browser only
// here, when the visitor taps "Invia la richiesta". Pure apart from `fetch`
// and timers, which are injected, so it runs under node --test.
//
// 0.6-T6 (D210): signed in, the request carries the access token, so the
// Worker stores it with the account. `token` is injectable too.
//
// 0.6-T7 (D211): the answer is the outbox's classification (posta-in-uscita.mjs),
// and the request carries the id made in the browser.
import { tokenAccesso } from './account-client.mjs';
import { classifica, tokenSicuro } from './posta-in-uscita.mjs';

export const INVIO_TIMEOUT_MS = 60_000;
// The painted preview travels with the request only when it is at most this large (D164); the Worker applies the same limit.
export const MAX_ANTEPRIMA_BYTES = 1_048_576;

/**
 * @typedef {'ok' | 'dati' | 'riprova' | 'limite' | 'rifiutata' | 'accesso'} StatoInvio
 *   ok: stored · dati: the Worker refused name, email or answers (400)
 *   riprova: it did not get there (network error, timeout, 5xx) · limite: too many requests (429)
 *   accesso: the email has an account, or the account is closed (409, D405, D445); nothing was stored
 *   rifiutata: refused for good (413, a photo the Worker refused, 403, 404, 405, 409):
 *   the photo is prepared in Q2 (D161), so it is never the visitor's to fix at sending
 */

/**
 * The request body: `dati` (JSON), `foto` (the JPEG) and, when there is one and
 * it is small enough, `anteprima` (the painted preview the visitor approved,
 * D164). The price and the delivery check are not taken from here: the Worker computes them (D141);
 * `campagna`: the link that brought the visit (0.9.5-T1);
 * `vista` only says what the page showed, for when the prices have changed since (D272).
 * @param {{ name: string, email: string, risposte: object, indirizzo?: object, website?: string, startedAt: number, idBrowser?: string, precedente?: string | null, vista?: { larghezzaCm: number, altezzaCm: number, totale: number }, differita?: boolean, campagna?: string, foto: Blob, anteprima?: Blob | null }} campi
 */
export function costruisciModulo({ name, email, risposte, indirizzo, website = '', startedAt, idBrowser, precedente = null, vista, differita, campagna, foto, anteprima = null }, FormDataImpl = globalThis.FormData) {
  const modulo = new FormDataImpl();
  modulo.append('dati', JSON.stringify({ name, email, risposte, ...(indirizzo ? { indirizzo } : {}), website, started_at: startedAt, ...(idBrowser ? { id_browser: idBrowser } : {}), ...(precedente ? { precedente } : {}), ...(vista ? { vista } : {}), ...(differita ? { differita } : {}), ...(campagna ? { campagna } : {}) }));
  modulo.append('foto', foto, 'foto.jpg');
  if (anteprima && anteprima.size > 0 && anteprima.size <= MAX_ANTEPRIMA_BYTES) modulo.append('anteprima', anteprima, 'anteprima.jpg');
  return modulo;
}

/**
 * @param {Parameters<typeof costruisciModulo>[0]} campi
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, url?: string, token?: () => Promise<string | null>, attesaTokenMs?: number }} [options]
 * @returns {Promise<{ stato: StatoInvio, campi?: string[], numero?: string, conferma?: boolean }>} `campi`: the names the Worker found wrong, with `dati`; `numero`: the order number, with `ok`; `conferma`: it waits for the button in its email (D445)
 */
export async function inviaCommissione(campi, { fetch: doFetch = globalThis.fetch, timeoutMs = INVIO_TIMEOUT_MS, url = '/api/commissione', token = tokenAccesso, attesaTokenMs } = {}) {
  const accesso = await tokenSicuro(token, { attesaMs: attesaTokenMs });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const init = { method: 'POST', body: costruisciModulo(campi), signal: controller.signal };
    // No Content-Type by hand: the browser sets the multipart boundary.
    if (accesso) init.headers = { Authorization: `Bearer ${accesso}` };
    const response = await doFetch(url, init);
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.status === 400 && body?.errore === 'dati') return { stato: 'dati', campi: Array.isArray(body.campi) ? body.campi.filter((c) => typeof c === 'string') : [] };
    if (response.status === 409 && ['accesso', 'chiuso'].includes(body?.errore)) return { stato: 'accesso' };
    const esito = classifica(response.status);
    // A 201 the Worker did not write is not a success: it is sent again.
    return esito === 'ok' && body?.ok !== true ? { stato: 'riprova' } : { stato: esito, ...(typeof body?.numero === 'string' ? { numero: body.numero } : {}), ...(body?.conferma === true ? { conferma: true } : {}) };
  } catch {
    return { stato: 'riprova' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The copy key shown on the send form for each state (docs/copy-it.md).
 * `riprova` and `limite` show theirs only when the request could not be kept
 * in the browser; kept, the end card says it will be sent (posta.coda.*).
 */
export const TESTO_DELLO_STATO = {
  ok: 'dimmi.invio.ok',
  dati: 'dimmi.invio.errore',
  riprova: 'dimmi.invio.errore',
  limite: 'dimmi.invio.troppi',
  rifiutata: 'dimmi.invio.errore',
};
