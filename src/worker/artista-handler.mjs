// The artist area's endpoints, /api/artista/* (0.7-T1, D249, ADR-015): one gate
// for all of them. Every request needs a valid access token, an open account and
// the role `artista` or `gestore`, read from the database at each call, so a role taken away
// in the dashboard stops working at once. Only then a route runs, with the
// secret key.
//
// A task adds its routes in a file of its own (`artista-<nome>.mjs`) and lists
// them in ROTTE. A route:
//   { metodo: 'GET'|'POST'|'PUT', percorso: '/api/artista/…',
//     corpo?: 'json' (default for POST and PUT) | 'grezzo', max?: bytes, ruoli?: ['gestore'], gestisci(ctx) }
// `ruoli` narrows a route to some of the area's roles (D253).
// `ctx`: { request, url, env, deps, utente, body, rest, project, leggi, scrivi, json, now }.
// With `corpo: 'grezzo'` the route reads `request.body` itself (a photo) and
// `max` is checked against Content-Length, which is then required.
// Every answer goes through `risposta()`: JSON, `no-store`.
import { RUOLI_AREA_ARTISTA } from '../lib/area-artista.mjs';
import { ROTTE_CHAT } from './chat.mjs';
import { ROTTE_POSTA } from './artista-posta.mjs';
import { verificaAccesso } from './account-auth.mjs';
import { ROTTE_DIARIO } from './artista-diario.mjs';
import { ROTTE_DIMMI } from './artista-dimmi.mjs';
import { ROTTE_GESTIONE } from './artista-gestione.mjs';
import { ROTTE_NOVITA } from './artista-novita.mjs';
import { ROTTE_QUADRI } from './artista-quadri.mjs';
import { ROTTE_VISITE } from './artista-visite.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, isForeignOrigin, jsonResponse, parseJsonObject, readBodyCapped } from './api-common.mjs';

export const MAX_BODY_ARTISTA = 64 * 1024;

export const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

/** Supabase refused or did not answer; `codice` is the fixed word a database function raised, or null; `quadro` the painting it names. */
export class ErroreSupabase extends Error {
  constructor(codice = null, quadro = null) {
    super(codice ?? 'supabase');
    this.codice = codice;
    this.quadro = quadro;
  }
}

/** The words the functions of 20261222030000_area_artista.sql and 20261222210000_novita.sql raise → HTTP status. */
const STATO_ERRORE = { non_trovata: 404, stato: 409, riservato: 409, venduto: 409, importo: 400, testo: 400, risposta: 400, consegna: 400, sconto: 409, doppia: 409, nessuno: 409, limite: 429 };

const accesso = {
  metodo: 'GET',
  percorso: '/api/artista/accesso',
  gestisci: ({ utente }) => risposta(200, { nome: utente.profilo.nome, ruolo: utente.profilo.ruolo }),
};

/** Every route of the area; each 0.7 task adds its own list here. */
export const ROTTE = [accesso, ...ROTTE_POSTA, ...ROTTE_CHAT, ...ROTTE_QUADRI, ...ROTTE_DIARIO, ...ROTTE_DIMMI, ...ROTTE_VISITE, ...ROTTE_GESTIONE, ...ROTTE_NOVITA];

export async function handleArtista(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rotte = ROTTE } = deps;
  const url = new URL(request.url);

  if (isForeignOrigin(request)) return risposta(403, { errore: 'origine' });

  // The gate comes before the route lookup: without the role, every path answers the same.
  let utente;
  try {
    utente = await verificaAccesso(request, env, deps, { profilo: true });
  } catch {
    return risposta(502, { errore: 'servizio' });
  }
  if (!utente) return risposta(401, { errore: 'accesso' });
  if (utente.chiuso) return risposta(403, { errore: 'chiuso' });
  if (!RUOLI_AREA_ARTISTA.includes(utente.profilo?.ruolo)) return risposta(403, { errore: 'ruolo' });

  const delPercorso = rotte.filter((r) => r.percorso === url.pathname);
  if (delPercorso.length === 0) return risposta(404, { errore: 'percorso' });
  const rotta = delPercorso.find((r) => r.metodo === request.method);
  if (!rotta) return risposta(405, { errore: 'metodo' });

  if (rotta.ruoli && !rotta.ruoli.includes(utente.profilo.ruolo)) return risposta(403, { errore: 'ruolo' });

  let body = null;
  const max = rotta.max ?? MAX_BODY_ARTISTA;
  if (rotta.corpo === 'grezzo') {
    const lunghezza = Number(request.headers.get('Content-Length'));
    if (!Number.isInteger(lunghezza) || lunghezza <= 0 || lunghezza > max) return risposta(413, { errore: 'troppo' });
  } else if (rotta.metodo !== 'GET') {
    if (contentTypeOf(request) !== 'application/json') return risposta(415, { errore: 'formato' });
    const testo = await readBodyCapped(request, max);
    if (testo === null) return risposta(413, { errore: 'troppo' });
    body = parseJsonObject(testo);
    if (body === null) return risposta(400, { errore: 'dati' });
  }

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  const project = `https://${PROJECT_REF[target]}.supabase.co`;

  /** A Supabase call that must succeed: the parsed answer, or null when it is empty. */
  async function json(indirizzo, options) {
    let res;
    try {
      res = await fetchImpl(indirizzo, options);
    } catch {
      throw new ErroreSupabase();
    }
    if (!res.ok) {
      const dettaglio = await res.json().catch(() => null);
      if (dettaglio?.code !== 'P0001' || !Object.hasOwn(STATO_ERRORE, dettaglio.message)) throw new ErroreSupabase();
      throw new ErroreSupabase(dettaglio.message, typeof dettaglio.details === 'string' && dettaglio.details ? dettaglio.details : null);
    }
    const testo = await res.text();
    return testo ? JSON.parse(testo) : null;
  }

  try {
    return await rotta.gestisci({
      request,
      url,
      env,
      deps,
      utente,
      body,
      project,
      rest: `${project}/rest/v1`,
      leggi: { apikey: secret, Accept: 'application/json' },
      scrivi: { apikey: secret, 'Content-Type': 'application/json' },
      json,
      now,
    });
  } catch (errore) {
    if (errore instanceof ErroreSupabase && errore.codice) {
      return risposta(STATO_ERRORE[errore.codice], { errore: errore.codice, ...(errore.quadro ? { quadro: errore.quadro } : {}) });
    }
    // No detail: the log must hold no personal data.
    console.error('artist request failed');
    return risposta(502, { errore: 'servizio' });
  }
}
