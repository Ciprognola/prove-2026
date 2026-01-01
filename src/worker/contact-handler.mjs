// Core logic for POST /api/contact (0.2-T17, ADR-009, D35). Kept separate
// from the Worker entry (`index.js`) so it can be unit-tested with plain
// `node --test` — no Workers runtime, no network: the Supabase calls go
// through an injectable `fetchImpl`, the clock through `now`, and the
// per-IP limiter through `rateLimiter`, all defaulted for production use.
//
// `env.TARGET` ('dev' | 'prod') and `env.IS_COMING_SOON` are literals baked
// into the bundle at build time by `scripts/generate-worker-env.mjs` from
// `WORKERS_CI_BRANCH` (see `src/worker/index.js`) — never read from the
// request, so a preview build can never address prod and vice versa.
import { validateContact } from '../lib/contact-validation.mjs';
import { honeypotTripped, submittedTooFast } from '../lib/contact-spam-checks.mjs';
import {
  GLOBAL_CAP_MAX,
  GLOBAL_CAP_WINDOW_MS,
  PROJECT_REF,
  SECRET_ENV_NAME,
  contentTypeOf,
  createMemoryRateLimiter,
  giaRicevuta,
  idBrowserValido,
  esitoInserimento,
  isForeignOrigin,
  jsonResponse,
  parseContentRangeTotal,
  parseJsonObject,
  pickErrors,
  plainResponse,
  readBodyCapped,
  redirectResponse,
  richiestaInserimento,
  connessioneDi,
} from './api-common.mjs';
import { componiContatto, linkPosta, spedisciAllArtista } from './email.mjs';
import { handleRichiesta } from './richiesta-handler.mjs';
import { handleConsegna } from './consegna-handler.mjs';
import { handleCommissione } from './commissione-handler.mjs';
import { handleDisponibilita } from './disponibilita-handler.mjs';
import { handleCuori } from './cuori-handler.mjs';
import { handleOspite } from './ospite-handler.mjs';
import { handleScontiOspite } from './sconti-ospite.mjs';
import { handleConferma } from './account-nuovo.mjs';
import { handleInvio } from './invio-handler.mjs';
import { handlePassword } from './account-provvisorio.mjs';
import { handleAvvisi, handleAvviso } from './avvisi.mjs';
import { handleVisita } from './visite-handler.mjs';
import { handleNovita, handleNovitaAccount } from './novita.mjs';
import { handleAccount } from './account-handler.mjs';
import { handleArtista } from './artista-handler.mjs';
import { accountCollegabile } from './account-auth.mjs';

// Re-exported so existing importers (and the contact tests) keep working.
export {
  GLOBAL_CAP_MAX,
  GLOBAL_CAP_WINDOW_MS,
  MAX_BODY_BYTES,
  RATE_LIMIT_MAX,
  RATE_LIMIT_WINDOW_MS,
  createMemoryRateLimiter,
  parseContentRangeTotal,
} from './api-common.mjs';

const sharedRateLimiter = createMemoryRateLimiter();

/** Top-level entry for everything under /api/*: /api/contact,
 * /api/richiesta, /api/disponibilita, /api/cuori, /api/avviso, /api/avvisi, /api/visita, /api/novita*, /api/consegna, /api/commissione, /api/account/* and /api/artista/*; any other
 * path under the prefix is a plain 404. */
export async function handleApiRequest(request, env, deps = {}) {
  const { pathname } = new URL(request.url);
  // Answers the coming-soon 404 itself, with `Cache-Control: no-store`.
  if (pathname === '/api/commissione') return handleCommissione(request, env, deps);

  if (env.IS_COMING_SOON) {
    return plainResponse(404, 'Not found');
  }

  if (pathname === '/api/contact') return handleContact(request, env, deps);
  if (pathname === '/api/richiesta') return handleRichiesta(request, env, deps);
  if (pathname === '/api/consegna') return handleConsegna(request, env, deps);
  if (pathname === '/api/disponibilita') return handleDisponibilita(request, env, deps);
  if (pathname === '/api/cuori') return handleCuori(request, env, deps);
  // Before the account's own routes: it needs no token (0.7-T3, D219).
  if (pathname === '/api/account/ospite') return handleOspite(request, env, deps);
  // A guest's 5% (0.9-T16): no token either.
  if (pathname === '/api/account/sconti-ospite') return handleScontiOspite(request, env, deps);
  // An account with a temporary password reaches only this (0.7-T13, D295).
  if (pathname === '/api/account/password') return handlePassword(request, env, deps);
  // An offer's email, pressed: the account and the request together (0.9.2-T3, D445).
  if (['/api/account/invio', '/api/account/invio/rimanda', '/api/account/invio/stato'].includes(pathname)) return handleInvio(request, env, deps);
  // The confirmation of an email, for the accounts made before that (0.9.1-T11, D406).
  if (pathname === '/api/account/conferma' || pathname === '/api/account/conferma/rimanda') return handleConferma(request, env, deps);
  if (pathname === '/api/avviso') return handleAvviso(request, env, deps);
  if (pathname === '/api/avvisi') return handleAvvisi(request, env, deps);
  if (pathname === '/api/visita') return handleVisita(request, env, deps);
  if (pathname === '/api/novita' || pathname.startsWith('/api/novita/')) return handleNovita(request, env, deps);
  if (pathname === '/api/account/novita') return handleNovitaAccount(request, env, deps);
  if (pathname.startsWith('/api/account/')) return handleAccount(request, env, deps);
  if (pathname.startsWith('/api/artista/')) return handleArtista(request, env, deps);
  return plainResponse(404, 'Not found');
}

export async function handleContact(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = sharedRateLimiter, waitUntil = () => {}, testi = {} } = deps;

  if (request.method !== 'POST') {
    return plainResponse(405, 'Method not allowed');
  }

  const url = new URL(request.url);

  if (isForeignOrigin(request)) {
    return plainResponse(403, 'Forbidden');
  }

  const contentType = contentTypeOf(request);
  const isJson = contentType === 'application/json';
  const isForm = contentType === 'application/x-www-form-urlencoded';
  if (!isJson && !isForm) {
    return plainResponse(400, 'Unsupported content type');
  }

  const bodyText = await readBodyCapped(request);
  if (bodyText === null) {
    return plainResponse(413, 'Payload too large');
  }

  const fields = isJson ? parseJsonObject(bodyText) : Object.fromEntries(new URLSearchParams(bodyText));
  if (fields === null) {
    return plainResponse(400, 'Malformed body');
  }

  // `richiesta`: the support ticket just opened, for who can follow it on the site (D411).
  const respondSuccess = (richiesta = null) =>
    isJson ? jsonResponse(201, { ok: true, ...(richiesta ? { richiesta } : {}) }) : redirectResponse(`${url.origin}/contatti?inviato=1`);
  const respondError = (status, body, formQuery = 'errore=1') =>
    isJson ? jsonResponse(status, body) : redirectResponse(`${url.origin}/contatti?${formQuery}`);

  // Honeypot and too-fast submissions get a success-shaped response with no
  // insert: a timing or honeypot probe should never be able to tell "this
  // got silently dropped" apart from "this was accepted".
  if (honeypotTripped(fields.website)) {
    return respondSuccess();
  }
  if (submittedTooFast(fields.started_at, now())) {
    return respondSuccess();
  }

  const clientIp = connessioneDi(request);
  if (!rateLimiter.check(clientIp, now())) {
    return respondError(429, { ok: false, error: 'rate_limited' }, 'errore=limite');
  }
  rateLimiter.record(clientIp, now());

  const { valid, errors, values } = validateContact(fields);
  if (!valid) {
    return respondError(400, { ok: false, errors: pickErrors(errors) });
  }

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) {
    return plainResponse(503, 'Contact storage is not configured in this environment yet.');
  }

  const base = `https://${PROJECT_REF[target]}.supabase.co/rest/v1`;
  // 0.6-T7 (D211): the id made in the browser; the no-JS form sends none.
  const idBrowser = isJson ? idBrowserValido(fields.id_browser) : null;
  // 0.6-T6 (D210): a valid token of an open account links the request; a token problem never refuses it.
  const account = await accountCollegabile(request, env, deps);
  const utenteId = account?.id ?? null;
  // As in the cart (0.9-T8): an account writes with its own email. Marina answers there.
  if (account) values.email = account.email;

  let nuovo = null;
  try {
    // A message sent again is already here: nothing to store, nothing to email.
    if (idBrowser && (await giaRicevuta({ fetchImpl, base, tabella: 'contact_messages', secret, idBrowser }))) {
      return respondSuccess();
    }
    const sinceGlobalCap = new Date(now() - GLOBAL_CAP_WINDOW_MS).toISOString();
    const countRes = await fetchImpl(
      `${base}/contact_messages?select=id&created_at=gte.${encodeURIComponent(sinceGlobalCap)}&limit=1`,
      { headers: { apikey: secret, Prefer: 'count=exact' } },
    );
    const total = parseContentRangeTotal(countRes.headers.get('Content-Range'));
    if (total !== null && total >= GLOBAL_CAP_MAX) {
      return respondError(429, { ok: false, error: 'rate_limited' }, 'errore=limite');
    }

    const insert = richiestaInserimento({
      base,
      tabella: 'contact_messages',
      secret,
      idBrowser,
      riga: {
        name: values.name,
        email: values.email,
        message: values.message,
        page: values.page,
        ...(utenteId ? { utente_id: utenteId } : {}),
      },
    });
    const insertRes = await fetchImpl(insert.url, insert.options);
    if (!insertRes.ok) {
      console.error('contact insert failed upstream');
      return respondError(502, { ok: false, error: 'upstream_error' });
    }
    // A parallel retry stored it first: it sends the email.
    const { doppione, id } = await esitoInserimento(insertRes, idBrowser);
    if (doppione) return respondSuccess();
    nuovo = id;
  } catch {
    console.error('contact insert threw');
    return respondError(502, { ok: false, error: 'upstream_error' });
  }

  // D154: the artist's email goes out after the answer, never instead of the stored row.
  waitUntil(
    spedisciAllArtista(env, () => ({ ...componiContatto(values, testi, linkPosta(new URL(request.url).origin, 'messaggio', nuovo)), replyTo: values.email }), { fetchImpl, testi }),
  );
  return respondSuccess(account ? nuovo : null);
}
