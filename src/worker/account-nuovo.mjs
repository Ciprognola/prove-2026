// The account a request needs, made in the same place (0.9.1-T11, D405, D406, ADR-015).
//   POST /api/account/nuovo              { nome, email, password } → 201; the browser then signs in
//   POST /api/account/conferma           { token } → 200; the email's link, by who is signed in
//   POST /api/account/conferma/rimanda   the same email again
//
// The visitor chooses the password here and sends the request at once, so nobody has
// proved yet that the email is theirs. Until then the account carries the mark
// `email_da_confermare` in `app_metadata`, which only the secret key writes and every
// token shows. With it the account sees what it sent itself and nothing else: no older
// request of that email is joined to it, no role, no newsletter (`verificaAccesso`
// refuses it wherever it is not expected).
//
// The mark goes when both are true: someone signed in to the account, and they read
// that inbox. The link alone is not enough: a stranger who presses it by mistake would
// open the account to whoever typed their email. The email's real owner, who does not
// know the password, chooses a new one with "Password dimenticata": that link proves the
// inbox, and Supabase Auth ends the sessions opened with the old password.
import { NOME_MAX, PASSWORD_MAX, PASSWORD_MIN, componi, emailValida, linkConferma } from '../lib/account.mjs';
import { suUnaRiga } from '../lib/testo-visitatore.mjs';
import { accessoRichiesto } from './accesso-richiesto.mjs';
import { verificaAccesso } from './account-auth.mjs';
import { registraOspite } from './account-provvisorio.mjs';
import { inviaEmail, TIMEOUT_MS, salutoSicuro, vestiPerPersona } from './email.mjs';
import { GLOBAL_CAP_MAX, GLOBAL_CAP_WINDOW_MS, PROJECT_REF, SECRET_ENV_NAME, connessioneDi, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseContentRangeTotal, parseJsonObject, readBodyCapped } from './api-common.mjs';

/** Every `email.conferma.*` key the code reads. */
export const CHIAVI_CONFERMA = ['oggetto', 'saluto', 'saluto_senza_nome', 'testo', 'link', 'dopo', 'estraneo', 'firma'].map((k) => `email.conferma.${k}`);

const limiteNuovi = createMemoryRateLimiter();
/** The same email again: per account. */
const limiteRimanda = createMemoryRateLimiter({ max: 3, windowMs: 60 * 60 * 1000 });

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

const progetto = (env) => {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  return { secret: env[SECRET_ENV_NAME[target]], url: `https://${PROJECT_REF[target]}.supabase.co` };
};

/** Signs "this email, of this account": it changes with either, and stops being of use once confirmed. */
export async function firmaConferma({ id, email }, secret) {
  const enc = new TextEncoder();
  const chiave = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const firma = await crypto.subtle.sign('HMAC', chiave, enc.encode(`conferma-email:${id}:${email.toLowerCase()}`));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares without telling by its time how much is right. */
function uguali(a, b) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  let diverse = 0;
  for (let i = 0; i < b.length; i += 1) diverse |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diverse === 0;
}

export function componiConferma({ nome, email, link }, testi) {
  const tx = (chiave, valori) => componi(testi[`email.conferma.${chiave}`], valori);
  const saluto = salutoSicuro(nome, testi['email.conferma.saluto'], testi['email.conferma.saluto_senza_nome']);
  const blocchi = [saluto, tx('testo', { email }), tx('link', { link }), tx('dopo'), tx('estraneo'), tx('firma')];
  return { subject: tx('oggetto'), text: `${blocchi.join('\n\n')}\n` };
}

/** Never throws: the account is there anyway, and its page can ask for the email again. */
async function mandaConferma({ id, nome, email, origin }, env, { fetchImpl, testi }) {
  const { secret } = progetto(env);
  try {
    if (!env.RESEND_API_KEY) throw new Error('chiave');
    const link = linkConferma(origin, await firmaConferma({ id, email }, secret));
    const vestita = await vestiPerPersona({ to: email, ...componiConferma({ nome, email, link }, testi) }, env, testi, origin);
    if (!(await inviaEmail({ apiKey: env.RESEND_API_KEY, to: email, replyTo: env.EMAIL_ARTISTA, ...vestita }, { fetchImpl }))) throw new Error('email');
    return true;
  } catch (errore) {
    // Only the reason: no email in the log.
    console.error(`conferma non inviata (${errore instanceof Error ? errore.message : 'errore'})`);
    return false;
  }
}

/** The body of a JSON POST of this site, or the answer that refuses it. */
async function leggiCorpo(request) {
  if (request.method !== 'POST') return { rifiuto: risposta(405, { errore: 'metodo' }) };
  if (isForeignOrigin(request)) return { rifiuto: risposta(403, { errore: 'origine' }) };
  if (contentTypeOf(request) !== 'application/json') return { rifiuto: risposta(415, { errore: 'formato' }) };
  const testo = await readBodyCapped(request, 2048);
  if (testo === null) return { rifiuto: risposta(413, { errore: 'troppo' }) };
  const corpo = parseJsonObject(testo);
  return corpo ? { corpo } : { rifiuto: risposta(400, { errore: 'dati' }) };
}

/**
 * 409 `accesso`: the email has an account; `senza_password` when nobody has chosen its
 * password yet (the 5% popup, the newsletter), so the browser offers the link to do it.
 */
export async function handleNuovo(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = limiteNuovi, rateLimiterAccesso, waitUntil = () => {}, testi = {} } = deps;
  const { corpo, rifiuto } = await leggiCorpo(request);
  if (rifiuto) return rifiuto;
  const nome = suUnaRiga(corpo.nome);
  const { password } = corpo;
  if (nome.length < 1 || nome.length > NOME_MAX) return risposta(400, { errore: 'nome' });
  if (!emailValida(corpo.email)) return risposta(400, { errore: 'email' });
  if (typeof password !== 'string' || password.length < PASSWORD_MIN || new TextEncoder().encode(password).length > PASSWORD_MAX) return risposta(400, { errore: 'password' });
  const email = corpo.email.trim().toLowerCase();

  const ip = connessioneDi(request);
  if (!rateLimiter.check(ip, now())) return risposta(429, { errore: 'troppi' });
  rateLimiter.record(ip, now());

  const { secret, url } = progetto(env);
  if (!secret) return risposta(503, { errore: 'servizio' });
  const base = `${url}/rest/v1`;
  const chiama = (dove, options = {}) =>
    fetchImpl(dove, { ...options, headers: { apikey: secret, 'Content-Type': 'application/json', ...options.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  try {
    const daUnOra = encodeURIComponent(new Date(now() - GLOBAL_CAP_WINDOW_MS).toISOString());
    const conta = await chiama(`${base}/profili_ospite?select=id&account_creato_il=gte.${daUnOra}&limit=1`, { headers: { Prefer: 'count=exact' } });
    const nuovi = parseContentRangeTotal(conta.headers.get('Content-Range'));
    if (nuovi !== null && nuovi >= GLOBAL_CAP_MAX) return risposta(429, { errore: 'troppi' });

    // Last, so that asking about an unknown email always costs an account, and those are capped (D301).
    const accesso = await accessoRichiesto({ fetchImpl, base, secret, email, clientIp: ip, ora: now(), rateLimiter: rateLimiterAccesso });
    if (accesso === 'limite') return risposta(429, { errore: 'troppi' });
    if (accesso === 'accesso') {
      const senza = await chiama(`${base}/rpc/account_senza_password`, { method: 'POST', body: JSON.stringify({ p_email: email }) });
      if (!senza.ok) throw new Error('stato');
      return risposta(409, { errore: 'accesso', senza_password: (await senza.json()) === true });
    }

    // The guest profile says that the email has an account: "Registrati" then sends its owner a link (D219).
    if (!(await registraOspite({ email, nome }, env, { fetchImpl }))) throw new Error('ospite');
    const creato = await chiama(`${url}/auth/v1/admin/users`, {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        // For Supabase Auth, which otherwise lets nobody in; for this site the mark says that it is not so yet.
        email_confirm: true,
        user_metadata: { nome },
        app_metadata: { email_da_confermare: new Date(now()).toISOString() },
      }),
    });
    if (creato.status === 422) {
      const { error_code: codice } = await creato.json().catch(() => ({}));
      if (codice === 'weak_password') return risposta(400, { errore: 'password' });
      return risposta(409, { errore: 'accesso', senza_password: false }); // two at the same moment
    }
    if (!creato.ok) throw new Error(`auth ${creato.status}`);
    const { id } = await creato.json();
    await chiama(`${base}/profili_ospite?email=eq.${encodeURIComponent(email)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ account_creato_il: new Date(now()).toISOString() }),
    });
    waitUntil(mandaConferma({ id, nome, email, origin: new URL(request.url).origin }, env, { fetchImpl, testi }));
    return risposta(201, { ok: true });
  } catch (errore) {
    console.error(`account non creato (${errore instanceof Error ? errore.message : 'errore'})`);
    return risposta(502, { errore: 'servizio' });
  }
}

/** 200 also when there is nothing to confirm any more. 400 `link`: of another account, or not whole. */
export async function handleConferma(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiterRimanda = limiteRimanda, testi = {} } = deps;
  const { corpo, rifiuto } = await leggiCorpo(request);
  if (rifiuto) return rifiuto;
  const { secret, url } = progetto(env);
  if (!secret) return risposta(503, { errore: 'servizio' });
  try {
    const utente = await verificaAccesso(request, env, deps, { daConfermare: true });
    if (!utente) return risposta(401, { errore: 'accesso' });
    if (!utente.daConfermare) return risposta(200, { ok: true });

    if (new URL(request.url).pathname.endsWith('/rimanda')) {
      if (!rateLimiterRimanda.check(utente.id, now())) return risposta(429, { errore: 'troppi' });
      rateLimiterRimanda.record(utente.id, now());
      const partita = await mandaConferma({ id: utente.id, nome: utente.nomeIndicato, email: utente.email, origin: new URL(request.url).origin }, env, { fetchImpl, testi });
      return partita ? risposta(200, { ok: true }) : risposta(502, { errore: 'servizio' });
    }

    // A session opened by a link of Supabase Auth has already proved the inbox.
    if (utente.conPassword && !uguali(corpo.token, await firmaConferma(utente, secret))) return risposta(400, { errore: 'link' });
    const res = await fetchImpl(`${url}/auth/v1/admin/users/${encodeURIComponent(utente.id)}`, {
      method: 'PUT',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_metadata: { email_da_confermare: null } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error('auth');
    return risposta(200, { ok: true });
  } catch {
    console.error('email non confermata');
    return risposta(502, { errore: 'servizio' });
  }
}
