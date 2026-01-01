// Core logic for POST /api/richiesta (0.4-T4, ADR-009, D89–D91): a visitor's
// purchase request from the cart drawer on "I miei quadri in vendita". Same
// model as `contact-handler.mjs` — injectable `fetchImpl`, `now`,
// `rateLimiter`, plus `catalogo` — and the same Supabase access (secret key
// held by the Worker, `purchase_requests` open to `service_role` only).
//
// The stored items and the total come from the build-time catalogue
// (`catalogo.generated.mjs`, passed in by `index.js`), never from the request
// body: a visitor can only say *which* paintings, not what they cost (D90).
//
// 0.7-T3 (ADR-015): the visitor may add an offer and a question per painting
// (D215, D252). The row is written by the database function `invia_richiesta`,
// which joins it to the person's last request while Marina has not opened it
// (D251); the browser sends the id of its previous request as `precedente`. A
// painting reserved or sold right now is refused like one no longer for sale.
//
// 0.7-T14 (D300, D301): the cart no longer asks for an offer or a question per
// painting; they are still read, for a request kept by the browser before that.
// `differita` marks a send with nobody at the form (the outbox).
//
// 0.9.1-T11 (D405): only an account whose owner chose its password can send. For
// anyone else the answer is 409 `accesso` (or `chiuso`) and nothing is stored,
// however the request was sent; the account is made before, by /api/account/nuovo.
//
// 0.9-T3 (ADR-018, D360): `invia_richiesta_con_sconti` stores the request and puts
// the account's free discounts on it, unless the buyer keeps them (`usa_sconti`
// false). The browser never sends an amount. Signed in, the answer says what was
// taken off (`sconto`, null when nothing was), so the cart can tell the buyer.
//
// 0.9.1-T6, T10 (D390, D400): the request brings the delivery address, so Marina can weigh
// the shipping before she answers. `invia_richiesta_dove` stores it. It is not in her
// email: she reads it on the site. The answer has the order number (D403).
import { validateRichiesta } from '../lib/richiesta-validation.mjs';
import { honeypotTripped, submittedTooFast } from '../lib/contact-spam-checks.mjs';
import { componiRichiesta, linkPosta, spedisciAllArtista } from './email.mjs';
import { leggiDisponibilita } from './disponibilita-handler.mjs';
import { accountPerInviare } from './account-auth.mjs';
import { improntaConnessione } from './cuori-handler.mjs';
import {
  GLOBAL_CAP_MAX,
  GLOBAL_CAP_WINDOW_MS,
  PROJECT_REF,
  SECRET_ENV_NAME,
  contentTypeOf,
  createMemoryRateLimiter,
  idBrowserValido,
  isForeignOrigin,
  jsonResponse,
  parseContentRangeTotal,
  parseJsonObject,
  pickErrors,
  plainResponse,
  readBodyCapped,
  connessioneDi,
} from './api-common.mjs';

/** Twenty paintings, each with a long question, and the message. */
export const MAX_BODY_RICHIESTA = 64 * 1024;

// A separate limiter instance from the contact form's: a visitor who wrote
// to the artist can still send a request, and vice versa.
const sharedRateLimiter = createMemoryRateLimiter();
/** Items and total for the stored row: what they are and cost from the catalogue only, the offer and the question from the visitor. */
export function buildItems(quadri, catalogo) {
  const items = quadri
    .map(({ slug, offerta_eur, domanda }) => {
      const { numero, titolo, prezzo_eur } = catalogo[slug];
      return { slug, numero, titolo, prezzo_eur, ...(offerta_eur ? { offerta_eur } : {}), ...(domanda ? { domanda } : {}) };
    })
    .sort((a, b) => a.numero - b.numero);
  const priced = items.every((item) => typeof item.prezzo_eur === 'number');
  const total = priced ? Math.round(items.reduce((sum, item) => sum + item.prezzo_eur * 100, 0)) / 100 : null;
  return { items, total };
}

/** True when a send with this browser id is stored, by itself or joined to an earlier request (D251); throws when that cannot be known. */
async function giaInviata({ fetchImpl, base, secret, idBrowser }) {
  const res = await fetchImpl(`${base}/purchase_requests?or=(id_browser.eq.${idBrowser},id_browser_uniti.cs.{${idBrowser}})&select=id&limit=1`, {
    headers: { apikey: secret },
  });
  const righe = res.ok ? await res.json() : null;
  if (!Array.isArray(righe)) throw new Error('lookup');
  return righe.length > 0;
}

export async function handleRichiesta(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = sharedRateLimiter, catalogo = {}, waitUntil = () => {}, testi = {} } = deps;

  if (request.method !== 'POST') {
    return plainResponse(405, 'Method not allowed');
  }
  if (isForeignOrigin(request)) {
    return plainResponse(403, 'Forbidden');
  }
  if (contentTypeOf(request) !== 'application/json') {
    return jsonResponse(400, { ok: false, error: 'unsupported_content_type' });
  }

  const bodyText = await readBodyCapped(request, MAX_BODY_RICHIESTA);
  if (bodyText === null) {
    return plainResponse(413, 'Payload too large');
  }
  const fields = parseJsonObject(bodyText);
  if (fields === null) {
    return jsonResponse(400, { ok: false, error: 'malformed_body' });
  }

  // Honeypot and too-fast submissions get a success-shaped response with no
  // insert, as on the contact form: a probe can't tell "dropped" from "kept".
  // Signed in there is nothing to fill in, so a quick send is a real one (0.8-T9).
  const accesso = honeypotTripped(fields.website) ? null : await accountPerInviare(request, env, deps);
  if (!accesso || (submittedTooFast(fields.started_at, now()) && !accesso.account)) {
    return jsonResponse(201, { ok: true });
  }

  const clientIp = connessioneDi(request);
  if (!rateLimiter.check(clientIp, now())) {
    return jsonResponse(429, { ok: false, error: 'rate_limited' });
  }
  rateLimiter.record(clientIp, now());

  const { valid, errors, values } = validateRichiesta(fields, { luogoFacoltativo: fields.differita === true });
  if (!valid) {
    return jsonResponse(400, { ok: false, errors: pickErrors(errors) });
  }

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  const base = `https://${PROJECT_REF[target]}.supabase.co/rest/v1`;

  // 0.6-T7 (D211): a request sent again is already here: nothing to store,
  // nothing to email. Asked before the catalogue, so a painting sold since the
  // first send cannot refuse a request that is already stored.
  const idBrowser = idBrowserValido(fields.id_browser);
  if (idBrowser && secret) {
    try {
      if (await giaInviata({ fetchImpl, base, secret, idBrowser })) return jsonResponse(201, { ok: true });
    } catch {
      console.error('richiesta lookup threw');
      return jsonResponse(502, { ok: false, error: 'upstream_error' });
    }
  }

  if (!secret) {
    return plainResponse(503, 'Request storage is not configured in this environment yet.');
  }

  // D405. Not known is not refused: the browser tries again.
  if (accesso.errore) return accesso.errore === 'servizio' ? jsonResponse(502, { ok: false, error: 'upstream_error' }) : jsonResponse(409, { ok: false, error: accesso.errore });
  const { account } = accesso;
  // 0.9-T8: an account buys with its own email, whatever the body says. Marina answers there.
  values.email = account.email;

  // D91: only paintings that are for sale and `disponibile` at build time.
  const missing = values.quadri.map((q) => q.slug).filter((slug) => !Object.hasOwn(catalogo, slug));
  if (missing.length > 0) {
    return jsonResponse(409, { ok: false, error: 'non_disponibili', slugs: missing });
  }

  const { items, total } = buildItems(values.quadri, catalogo);

  let esito;
  try {
    // D216: reserved or sold since the page was opened. `stati` lets the drawer say which.
    const stati = await leggiDisponibilita({ fetchImpl, base, secret, ora: now() });
    const tenuti = values.quadri.map((q) => q.slug).filter((slug) => Object.hasOwn(stati, slug));
    if (tenuti.length > 0) {
      return jsonResponse(409, {
        ok: false,
        error: 'non_disponibili',
        slugs: tenuti,
        stati: Object.fromEntries(tenuti.map((slug) => [slug, stati[slug]])),
      });
    }

    const sinceGlobalCap = new Date(now() - GLOBAL_CAP_WINDOW_MS).toISOString();
    const countRes = await fetchImpl(
      `${base}/purchase_requests?select=id&created_at=gte.${encodeURIComponent(sinceGlobalCap)}&limit=1`,
      { headers: { apikey: secret, Prefer: 'count=exact' } },
    );
    const count = parseContentRangeTotal(countRes.headers.get('Content-Range'));
    if (count !== null && count >= GLOBAL_CAP_MAX) {
      return jsonResponse(429, { ok: false, error: 'rate_limited' });
    }

    const res = await fetchImpl(`${base}/rpc/invia_richiesta_dove`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_id_browser: idBrowser ?? crypto.randomUUID(),
        p_nome: values.name,
        p_email: values.email,
        p_items: items,
        p_messaggio: values.message,
        p_pagina: values.page,
        p_utente: account.id,
        p_precedente: idBrowserValido(fields.precedente),
        // Only next to a discount, and only for the warning in the inbox (D244).
        p_connessione: clientIp !== 'unknown' ? await improntaConnessione(clientIp, secret, 'sconti') : null,
        p_usa: fields.usa_sconti !== false,
        p_luogo: values.luogo,
      }),
    });
    esito = await res.json().catch(() => null);
    // The request was updated too many times without being opened.
    if (!res.ok && esito?.code === 'P0001' && esito.message === 'limite') return jsonResponse(429, { ok: false, error: 'rate_limited' });
    if (!res.ok || !esito?.richiesta) {
      console.error('richiesta insert failed upstream');
      return jsonResponse(502, { ok: false, error: 'upstream_error' });
    }
  } catch {
    console.error('richiesta insert threw');
    return jsonResponse(502, { ok: false, error: 'upstream_error' });
  }
  // A parallel retry stored it first: it sends the email.
  if (esito.gia) return jsonResponse(201, { ok: true });
  const aggiornata = esito.aggiornata === true;
  const sconto = esito.sconto ?? null;

  // D154: the artist's email goes out after the answer, never instead of the stored row.
  waitUntil(
    spedisciAllArtista(env, () => ({ ...componiRichiesta(values, items, total, testi, { aggiornata, sconto, numero: esito.numero, link: linkPosta(new URL(request.url).origin, 'acquisto', esito.richiesta) }), replyTo: values.email }), { fetchImpl, testi }),
  );
  const detto = sconto && { titolo: sconto.titolo, percento: sconto.percento, prezzo_eur: sconto.prezzo_eur, sconto_eur: sconto.sconto_eur, totale_eur: sconto.totale_eur };
  return jsonResponse(201, { ok: true, numero: esito.numero, ...(aggiornata ? { aggiornata } : {}), sconto: detto });
}
