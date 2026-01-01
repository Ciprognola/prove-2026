// Access-token check for /api/account/* (0.6-T5, ADR-014, D206). Both Supabase
// projects sign access tokens with an asymmetric key (ES256, checked in 0.6-T5),
// so the Worker verifies them locally against the project's published key set
// (JWKS), fetched once and cached by `jose` per isolate — no call to Supabase
// Auth per request. The project is the build's (`env.TARGET`, baked in at
// build time, ADR-009), never chosen by the request.
//
// 0.6-T6: with `{ profilo: true }` it also reads the user's `profili` row (one
// read per request) and says whether the account is closed (D220). The request
// endpoints use `utenteCollegabile()`, which never throws: a token problem
// never refuses a request, it only leaves it unlinked.
//
// 0.9.1-T11 (D405, D406): a purchase request and a commission need an account, so
// they use `accountPerInviare()`. An account whose email nobody has confirmed yet
// carries the mark `email_da_confermare`; only who asks for it gets such an account.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { PROJECT_REF, SECRET_ENV_NAME } from './api-common.mjs';

/** Thrown when the profile cannot be read (no secret, Supabase down). */
export class ErroreServizio extends Error {}

const remoteJwks = {};

function jwksFor(target) {
  remoteJwks[target] ??= createRemoteJWKSet(
    new URL(`https://${PROJECT_REF[target]}.supabase.co/auth/v1/.well-known/jwks.json`),
  );
  return remoteJwks[target];
}

/** The bearer token of the request, or null. */
function bearerToken(request) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '');
  return match ? match[1] : null;
}

/**
 * The user's profile row, or null when it does not exist yet.
 * @returns {Promise<{ nome: string, ruolo: string, chiuso_il: string | null } | null>}
 */
export async function leggiProfilo(id, env, deps = {}) {
  const { fetchImpl = globalThis.fetch } = deps;
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) throw new ErroreServizio('secret');
  let rows = null;
  try {
    const res = await fetchImpl(
      `https://${PROJECT_REF[target]}.supabase.co/rest/v1/profili?id=eq.${encodeURIComponent(id)}&select=nome,ruolo,chiuso_il`,
      { headers: { apikey: secret, Accept: 'application/json' } },
    );
    rows = res.ok ? await res.json() : null;
  } catch {
    rows = null;
  }
  if (!Array.isArray(rows)) throw new ErroreServizio('profilo');
  return rows[0] ?? null;
}

/** Whether the account still has the mark `email_da_confermare`; throws when it cannot be known. */
async function ancoraDaConfermare(id, env, { fetchImpl = globalThis.fetch } = {}) {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret) throw new ErroreServizio('secret');
  try {
    const res = await fetchImpl(`https://${PROJECT_REF[target]}.supabase.co/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: { apikey: secret, Accept: 'application/json' } });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`${res.status}`);
    return Boolean((await res.json()).app_metadata?.email_da_confermare);
  } catch {
    throw new ErroreServizio('account');
  }
}

/**
 * Verifies the request's access token for the build's project.
 * `deps.jwks` replaces the remote key set (tests pass `createLocalJWKSet`).
 * With `{ profilo: true }` the result also carries `profilo` (the row, or null)
 * and `chiuso`; a failed read throws `ErroreServizio`.
 * A guest who has not replaced the temporary password (0.7-T13, D295) is not
 * signed in, except with `{ provvisoria: true }`: then `provvisoria` is the date
 * it stops working and `conPassword` says the session was opened with it.
 * An account that has not confirmed its email (0.9.1-T11, D406) is not signed in
 * either, except with `{ daConfermare: true }`: then the mark is looked up again,
 * because the email's real owner may have taken the account over since this token.
 * @returns {Promise<{ id: string, email: string, nomeIndicato: string, profilo?: object | null, chiuso?: boolean, provvisoria?: string, daConfermare?: boolean, conPassword?: boolean } | null>}
 */
export async function verificaAccesso(request, env, deps = {}, { profilo = false, provvisoria = false, daConfermare = false } = {}) {
  const token = bearerToken(request);
  if (!token) return null;
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  let utente;
  try {
    const { payload } = await jwtVerify(token, deps.jwks ?? jwksFor(target), {
      issuer: `https://${PROJECT_REF[target]}.supabase.co/auth/v1`,
      audience: 'authenticated',
    });
    if (payload.is_anonymous === true) return null;
    if (typeof payload.sub !== 'string' || !payload.sub || typeof payload.email !== 'string' || !payload.email) return null;
    const marca = payload.app_metadata?.password_provvisoria;
    const nonConfermata = Boolean(payload.app_metadata?.email_da_confermare);
    if ((marca && !provvisoria) || (nonConfermata && !daConfermare)) return null;
    const nome = payload.user_metadata?.nome;
    utente = { id: payload.sub, email: payload.email, nomeIndicato: typeof nome === 'string' ? nome : '' };
    if (marca) utente.provvisoria = String(marca);
    if (nonConfermata) utente.daConfermare = true;
    if (marca || nonConfermata) {
      // Without `amr` the stricter reading: opened with the password.
      utente.conPassword = !Array.isArray(payload.amr) || payload.amr.some((a) => (a?.method ?? a) === 'password');
    }
  } catch {
    return null;
  }
  if (utente.daConfermare && !(await ancoraDaConfermare(utente.id, env, deps))) return null;
  if (!profilo) return utente;
  const riga = await leggiProfilo(utente.id, env, deps);
  return { ...utente, profilo: riga, chiuso: Boolean(riga?.chiuso_il) };
}

/**
 * For /api/richiesta and /api/commissione, which only an account can send (0.9.1-T11,
 * D405). `accesso`: nobody is signed in, or with a temporary password still to replace;
 * `chiuso`: a closed account; `servizio`: it cannot be known now. Never throws.
 * @returns {Promise<{ account: { id: string, email: string } } | { errore: 'accesso' | 'chiuso' | 'servizio' }>}
 */
export async function accountPerInviare(request, env, deps = {}) {
  try {
    const utente = await verificaAccesso(request, env, deps, { profilo: true, daConfermare: true });
    if (!utente?.profilo) return { errore: 'accesso' };
    if (utente.chiuso) return { errore: 'chiuso' };
    return { account: { id: utente.id, email: utente.email } };
  } catch {
    return { errore: 'servizio' };
  }
}

/**
 * For /api/contact: whose account the message
 * joins, { id, email }, or null. Only a valid token of an existing, open profile links
 * the request; anything else (no token, a bad or expired one, a closed
 * account, Supabase not answering) stores it unlinked. Never throws.
 */
export async function accountCollegabile(request, env, deps = {}) {
  try {
    const utente = await verificaAccesso(request, env, deps, { profilo: true, daConfermare: true });
    return utente && utente.profilo && !utente.chiuso ? { id: utente.id, email: utente.email } : null;
  } catch {
    return null;
  }
}

/** Only the id to store as `utente_id`, or null. */
export const utenteCollegabile = async (request, env, deps = {}) => (await accountCollegabile(request, env, deps))?.id ?? null;
