// Test fixture (0.6-T6): access tokens signed with a local key, and a profili
// layer over a request handler's Supabase fake, for the tests of the optional
// token on /api/contact, /api/richiesta and /api/commissione. Not bundled.
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';

export const USER_ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const ISSUER = { dev: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/auth/v1', prod: 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co/auth/v1' };

/** A key pair, its JWKS, and `token()`; `token({ altraChiave: true })` is signed with another key, `{ scaduto: true }` is expired, `dati` adds claims. */
export async function chiaviProva() {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const altra = (await generateKeyPair('ES256')).privateKey;
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'prova', alg: 'ES256' }] });
  async function token({ altraChiave = false, scaduto = false, dati = {}, target = 'dev' } = {}) {
    return new SignJWT({ email: 'maria@example.com', ...dati })
      .setProtectedHeader({ alg: 'ES256', kid: 'prova' })
      .setSubject(USER_ID)
      .setIssuer(ISSUER[target])
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime(scaduto ? Math.floor(Date.now() / 1000) - 60 : '1h')
      .sign(altraChiave ? altra : privateKey);
  }
  return { jwks, token };
}

/** The mark of an account whose email nobody has confirmed (0.9.1-T11). */
export const NON_CONFERMATA = { app_metadata: { email_da_confermare: '2026-12-23T10:00:00Z' } };

/**
 * Answers the profile read (`chiuso` → closed, `profilo: false` → none, `guasto` → a 500) and whether the email is
 * still to confirm (`confermata` → not any more), and that the email has an account with its password (0.9.2-T3); everything else goes to `fetchBase`.
 */
export function conProfilo(fetchBase, { chiuso = false, profilo = true, guasto = false, confermata = false } = {}) {
  return async (url, options = {}) => {
    if (String(url).includes('/auth/v1/admin/users/')) return new Response(JSON.stringify(confermata ? { app_metadata: {} } : NON_CONFERMATA), { status: 200 });
    if (String(url).endsWith('/rpc/email_con_account')) return new Response('true', { status: 200 });
    if (String(url).endsWith('/rpc/stato_account')) return new Response(JSON.stringify({ id: USER_ID, password: true }), { status: 200 });
    if (String(url).includes('/rest/v1/profili?')) {
      if (guasto) return new Response('{}', { status: 500 });
      const righe = profilo ? [{ nome: 'Maria', ruolo: 'utente', chiuso_il: chiuso ? '2026-11-01T00:00:00Z' : null }] : [];
      return new Response(JSON.stringify(righe), { status: 200 });
    }
    return fetchBase(url, options);
  };
}

/** The same handler, called by someone signed in: with a token, unless the request has its own, and a profile. */
export function daDentro(handler, prova) {
  return async (request, env, deps = {}) => {
    if (!request.headers.has('Authorization')) request.headers.set('Authorization', `Bearer ${await prova.token({ target: env.TARGET })}`);
    return handler(request, env, { jwks: prova.jwks, ...deps, fetchImpl: conProfilo(deps.fetchImpl) });
  };
}

/** The cases every request endpoint must handle: [label, token options or null, profile options, linked?, why a purchase or a commission is refused (0.9.1-T11)]. */
export const CASI_TOKEN = [
  ['a valid token of an open account', {}, {}, true],
  ['an account with its email still to confirm', { dati: NON_CONFERMATA }, {}, true],
  ['a token from before the email\'s owner took the account over', { dati: NON_CONFERMATA }, { confermata: true }, false, 'accesso'],
  ['no token', null, {}, false, 'accesso'],
  ['a token signed with another key', { altraChiave: true }, {}, false, 'accesso'],
  ['an expired token', { scaduto: true }, {}, false, 'accesso'],
  ['a temporary password not replaced yet', { dati: { app_metadata: { password_provvisoria: '2999-01-01T00:00:00Z' } } }, {}, false, 'accesso'],
  ['a closed account', {}, { chiuso: true }, false, 'chiuso'],
  ['a token without a profile', {}, { profilo: false }, false, 'accesso'],
  ['a profile read that fails', {}, { guasto: true }, false, 'servizio'],
];
