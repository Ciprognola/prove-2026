// Test fixture (0.6-T6): access tokens signed with a local key, and a profili
// layer over a request handler's Supabase fake, for the tests of the optional
// token on /api/contact, /api/richiesta and /api/commissione. Not bundled.
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';

export const USER_ID = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const ISSUER = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/auth/v1';

/** A key pair, its JWKS, and `token()`; `token({ altraChiave: true })` is signed with another key, `{ scaduto: true }` is expired, `dati` adds claims. */
export async function chiaviProva() {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const altra = (await generateKeyPair('ES256')).privateKey;
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'prova', alg: 'ES256' }] });
  async function token({ altraChiave = false, scaduto = false, dati = {} } = {}) {
    return new SignJWT({ email: 'maria@example.com', ...dati })
      .setProtectedHeader({ alg: 'ES256', kid: 'prova' })
      .setSubject(USER_ID)
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime(scaduto ? Math.floor(Date.now() / 1000) - 60 : '1h')
      .sign(altraChiave ? altra : privateKey);
  }
  return { jwks, token };
}

/** Answers the profile read (`chiuso` → closed, `profilo: false` → none, `guasto` → a 500); everything else goes to `fetchBase`. */
export function conProfilo(fetchBase, { chiuso = false, profilo = true, guasto = false } = {}) {
  return async (url, options = {}) => {
    if (String(url).includes('/rest/v1/profili?')) {
      if (guasto) return new Response('{}', { status: 500 });
      const righe = profilo ? [{ nome: 'Maria', ruolo: 'utente', chiuso_il: chiuso ? '2026-11-01T00:00:00Z' : null }] : [];
      return new Response(JSON.stringify(righe), { status: 200 });
    }
    return fetchBase(url, options);
  };
}

/** The cases every request endpoint must handle: [label, token options or null, profile options, linked?]. */
export const CASI_TOKEN = [
  ['a valid token of an open account', {}, {}, true],
  ['no token', null, {}, false],
  ['a token signed with another key', { altraChiave: true }, {}, false],
  ['an expired token', { scaduto: true }, {}, false],
  ['a temporary password not replaced yet', { dati: { app_metadata: { password_provvisoria: '2999-01-01T00:00:00Z' } } }, {}, false],
  ['a closed account', {}, { chiuso: true }, false],
  ['a token without a profile', {}, { profilo: false }, false],
  ['a profile read that fails', {}, { guasto: true }, false],
];
