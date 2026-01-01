// The newsletter and the news about ♡ paintings (0.8-T6, D311, D312, ADR-017):
//   POST /api/novita            ← { email, nome? }: signs up for the letters, at once (D352);
//                                 the first time, an email without an account gets one, with the 5% in it (D386)
//   POST /api/novita/ferma      ← { gettone }, or ?g= from a mail program (RFC 8058): stops;
//                                 `gettone` is a subscription's secret, or a signed email (disiscrizione.mjs)
//   GET, PUT /api/account/novita  the two choices of the profile, { lettera, cuori }
// and the sending, `mandaTutto()`: started by the database's timer with the emails
// of avvisi.mjs, after a letter and after a sign-up. The database decides what
// leaves and how much of the day's 100 emails it may use (`prendi_novita`).
// Nothing personal is logged.
import { NOME_MAX, emailValida } from '../lib/account.mjs';
import { honeypotTripped, submittedTooFast } from '../lib/contact-spam-checks.mjs';
import { componiNovita } from '../lib/novita-email.mjs';
import { uuidValido } from '../lib/posta.mjs';
import { suUnaRiga } from '../lib/testo-visitatore.mjs';
import { verificaAccesso } from './account-auth.mjs';
import { mandaPromemoriaAccount, registraOspite } from './account-provvisorio.mjs';
import { mandaAvvisi } from './avvisi.mjs';
import { mandaAvvisiChat } from './chat.mjs';
import { emailDelGettone } from './disiscrizione.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS } from './email.mjs';
import { creaAccountConSconto } from './sconti-ospite.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseJsonObject, plainResponse, readBodyCapped, connessioneDi } from './api-common.mjs';

/** Groups of at most ten emails sent by one call; the timer comes back in 15 minutes. */
export const LOTTI_MAX = 5;
const RESEND_LOTTO_URL = `${RESEND_URL}/batch`;
const limiteIscrizioni = createMemoryRateLimiter();
const limiteLink = createMemoryRateLimiter({ max: 30 });

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

const servizio = (env) => {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  return secret ? { secret, base: `https://${PROJECT_REF[target]}.supabase.co/rest/v1` } : null;
};

/** A database function's answer; `codice` on the error is the fixed word it raised, or null. */
async function rpc(nome, corpo, env, fetchImpl) {
  const { secret, base } = servizio(env);
  const res = await fetchImpl(`${base}/rpc/${nome}`, {
    method: 'POST',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const testo = await res.text();
  const dati = testo ? JSON.parse(testo) : null;
  if (!res.ok) throw Object.assign(new Error(nome), { codice: dati?.code === 'P0001' ? dati.message : null });
  return dati;
}

// ---- Sending ----

const intero = (res, nome) => {
  const testo = res.headers.get(nome);
  return testo && /^\d+$/.test(testo) ? Number(testo) : null;
};

/**
 * Sends one group. What Resend's answer means for it: 'inviato', 'rimanda',
 * 'rifiutato' (see `segna_novita`), or null when it may have left: then the same
 * group goes again with the same key, and Resend does not repeat it.
 */
async function spedisciLotto(righe, { env, testi, origin, fetchImpl }) {
  let res;
  try {
    const emails = righe
      .toSorted((a, b) => (a.id < b.id ? -1 : 1))
      .map((riga) => {
        const { to, subject, text, html, headers } = componiNovita(riga, testi, origin);
        return { from: MITTENTE, to: [to], reply_to: env.EMAIL_ARTISTA, subject, text, html, headers };
      });
    res = await fetchImpl(RESEND_LOTTO_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `novita-${righe[0].lotto}` },
      body: JSON.stringify(emails),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    console.error('novita non inviate (errore)');
    return { esito: null };
  }
  if (res.ok) return { esito: 'inviato', giorno: intero(res, 'x-resend-daily-quota'), mese: intero(res, 'x-resend-monthly-quota') };
  console.error(`novita non inviate (${res.status})`);
  if (res.status === 409) {
    // The key was used: either still on its way, or it left and someone stopped the news since then.
    const { name } = await res.json().catch(() => ({}));
    return { esito: name === 'invalid_idempotent_request' ? 'inviato' : null };
  }
  if ([401, 403, 429].includes(res.status)) return { esito: 'rimanda' };
  return { esito: res.status < 500 ? 'rifiutato' : null };
}

/**
 * The first emails of a group (D386): an account for each, with the 5% in it. True when all
 * is done; asked again, an email that has its account by now gets nothing more.
 */
async function preparaAccount(righe, { env, testi, origin, fetchImpl }) {
  let tutti = true;
  for (const { email, cambi } of righe) {
    const nome = cambi?.nome ?? '';
    const esito = (await registraOspite({ email, nome }, env, { fetchImpl }))
      ? await creaAccountConSconto({ email, nome, origin }, env, { fetchImpl, testi, rpc: (nomeRpc, corpo) => rpc(nomeRpc, corpo, env, fetchImpl), quadri: [], pagine: [] })
      : 'errore';
    if (esito === 'errore') tutti = false;
  }
  return tutti;
}

/**
 * One group. A first email that fails comes back alone, so it never holds or loses the
 * others' (`rifiutato`); alone, it is tried again later, six times at most (null).
 */
async function mandaLotto(righe, ctx) {
  const prime = righe.filter((r) => r.tipo === 'conferma');
  const altre = righe.filter((r) => r.tipo !== 'conferma');
  if (prime.length && !(await preparaAccount(prime, ctx))) return { esito: righe.length > 1 ? 'rifiutato' : null };
  return altre.length ? spedisciLotto(altre, ctx) : { esito: 'inviato' };
}

/** Sends the news there is room for. Never throws: what fails is taken again later. */
export async function mandaNovita(env, { fetchImpl, testi, origin }) {
  // Only the site itself: a branch's preview is deleted, and its links with it.
  if (!env.PRINCIPALE || !servizio(env) || !env.RESEND_API_KEY || !env.EMAIL_ARTISTA) return;
  try {
    for (let n = 0; n < LOTTI_MAX; n += 1) {
      const righe = await rpc('prendi_novita', {}, env, fetchImpl);
      if (!righe?.length) return;
      const { esito, giorno = null, mese = null } = await mandaLotto(righe, { env, testi, origin, fetchImpl });
      if (esito) await rpc('segna_novita', { p_lotto: righe[0].lotto, p_esito: esito, p_usate_giorno: giorno, p_usate_mese: mese }, env, fetchImpl);
      if (esito !== 'inviato' && esito !== 'rifiutato') return;
    }
  } catch {
    console.error('novita: giro non riuscito');
  }
}

/** Tells the database what the site publishes now, so it finds what changed for the ♡. Never throws. */
export async function confrontaQuadri(env, { fetchImpl, quadri = {}, catalogo = {} }) {
  if (!env.PRINCIPALE || !env.BUILD_DATA || !servizio(env)) return;
  const p_quadri = Object.fromEntries(
    Object.entries(quadri).map(([slug, { titolo }]) => [slug, { titolo, vendita: Object.hasOwn(catalogo, slug), prezzo: catalogo[slug]?.prezzo_eur ?? null }]),
  );
  try {
    await rpc('confronta_quadri', { p_quadri, p_versione: env.BUILD_DATA }, env, fetchImpl);
  } catch {
    console.error('novita: confronto non riuscito');
  }
}

/** All the emails that depend on time. The comparison first: it leaves out who avvisi.mjs is about to tell. */
export async function mandaTutto(env, deps) {
  await confrontaQuadri(env, deps);
  // People who wrote to each other come before what is only useful.
  await mandaAvvisiChat(env, deps);
  await mandaAvvisi(env, deps);
  await mandaPromemoriaAccount(env, deps);
  await mandaNovita(env, deps);
}

// ---- The visitor ----

async function iscrivi(corpo, ctx) {
  const { request, env, now, fetchImpl, rateLimiter, subito } = ctx;
  // As the contact form: a robot is answered as if all went well.
  if (honeypotTripped(corpo.website) || submittedTooFast(corpo.started_at, now())) return risposta(201, { ok: true });
  if (!emailValida(corpo.email)) return risposta(400, { errore: 'email' });
  const ip = connessioneDi(request);
  if (!rateLimiter.check(ip, now())) return risposta(429, { errore: 'troppi' });
  rateLimiter.record(ip, now());
  await rpc('iscrivi', { p_email: corpo.email.trim(), p_nome: suUnaRiga(corpo.nome).slice(0, NOME_MAX) || null }, env, fetchImpl);
  // After the answer, which says nothing about whether an email leaves.
  subito();
  return risposta(201, { ok: true });
}

/** Starts the sending without waiting for the timer: a first email should come at once. */
const mandaSubito = (request, env, { fetchImpl = globalThis.fetch, waitUntil = () => {}, testi = {} }) =>
  waitUntil(mandaNovita(env, { fetchImpl, testi, origin: new URL(request.url).origin }));

/** The same answer for a link already used or unknown: there is nothing left to stop. */
async function ferma(corpo, { url, env, fetchImpl }) {
  const gettone = url.searchParams.get('g') ?? corpo.gettone;
  if (uuidValido(gettone)) {
    await rpc('ferma_iscrizione', { p_gettone: gettone }, env, fetchImpl);
    return risposta(200, { ok: true });
  }
  // From an email that is not a newsletter: signed, and for both kinds of news (D381).
  const email = await emailDelGettone(gettone, servizio(env).secret);
  if (!email) return risposta(400, { errore: 'dati' });
  await rpc('ferma_email', { p_email: email }, env, fetchImpl);
  return risposta(200, { ok: true });
}

const ROTTE = { '/api/novita': iscrivi, '/api/novita/ferma': ferma };

export async function handleNovita(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now() } = deps;
  const url = new URL(request.url);
  const gestisci = ROTTE[url.pathname];
  if (!gestisci) return plainResponse(404, 'Not found');
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  // A mail program's one-tap stop: a form, from no page of ours, with the secret in the address.
  const daEmail = gestisci === ferma && url.searchParams.has('g');
  if (!daEmail && isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
  if (!daEmail && contentTypeOf(request) !== 'application/json') return risposta(415, { errore: 'formato' });
  const testo = await readBodyCapped(request, 2048);
  if (testo === null) return risposta(413, { errore: 'troppo' });
  const corpo = daEmail ? {} : parseJsonObject(testo);
  if (corpo === null) return risposta(400, { errore: 'dati' });
  if (!servizio(env)) return risposta(503, { errore: 'servizio' });
  if (gestisci !== iscrivi && !daEmail) {
    const ip = connessioneDi(request);
    if (!limiteLink.check(ip, now())) return risposta(429, { errore: 'troppi' });
    limiteLink.record(ip, now());
  }
  try {
    return await gestisci(corpo, { request, url, env, fetchImpl, now, rateLimiter: deps.rateLimiter ?? limiteIscrizioni, subito: () => mandaSubito(request, env, deps) });
  } catch (errore) {
    if (errore?.codice === 'limite') return risposta(429, { errore: 'oggi' });
    console.error('novita: richiesta non riuscita');
    return risposta(502, { errore: 'servizio' });
  }
}

/** GET → { lettera, cuori }; PUT ← one or both of them, true or false. */
export async function handleNovitaAccount(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch } = deps;
  if (isForeignOrigin(request)) return risposta(403, { errore: 'origine' });
  if (!['GET', 'PUT'].includes(request.method)) return risposta(405, { errore: 'metodo' });
  try {
    const utente = await verificaAccesso(request, env, deps, { profilo: true, daConfermare: true });
    if (!utente) return risposta(401, { errore: 'accesso' });
    if (utente.chiuso) return risposta(403, { errore: 'chiuso' });
    // What that email gets is not theirs to read or change yet (0.9.1-T11, D406).
    if (utente.daConfermare) return risposta(409, { errore: 'email' });
    if (request.method === 'GET') return risposta(200, await rpc('leggi_novita', { p_utente: utente.id }, env, fetchImpl));
    if (contentTypeOf(request) !== 'application/json') return risposta(415, { errore: 'formato' });
    const testo = await readBodyCapped(request, 2048);
    if (testo === null) return risposta(413, { errore: 'troppo' });
    const { lettera = null, cuori = null } = parseJsonObject(testo) ?? {};
    const scelte = [lettera, cuori];
    if (scelte.every((s) => s === null) || scelte.some((s) => s !== null && typeof s !== 'boolean')) return risposta(400, { errore: 'dati' });
    const salvate = await rpc('scegli_novita', { p_utente: utente.id, p_lettera: lettera, p_cuori: cuori }, env, fetchImpl);
    if (lettera) mandaSubito(request, env, deps);
    return risposta(200, salvate);
  } catch (errore) {
    if (errore?.codice === 'email') return risposta(409, { errore: 'email' });
    if (errore?.codice === 'non_trovata') return risposta(404, { errore: 'non_trovata' });
    console.error('novita: scelta non riuscita');
    return risposta(502, { errore: 'servizio' });
  }
}
