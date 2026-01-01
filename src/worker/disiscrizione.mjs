// The "Disiscriviti" of the emails that are not news (0.9-T20, D381, ADR-021): an
// answer, an account, a notice asked for. Their reader may not be in any list, so there
// is no secret of a row to use: the link carries the email and a keyed signature of it,
// after the `#`. It stops the newsletter and the ♡ news of that email, nothing else.
import { PROJECT_REF, SECRET_ENV_NAME } from './api-common.mjs';

const SITO = { dev: 'https://dev-sito-prova.esempio.workers.dev', prod: 'https://marinaesempio.com' };
const enc = new TextEncoder();

const bersaglio = (env) => (env.TARGET === 'prod' ? 'prod' : 'dev');

/** The site an email leads to, the same whoever sends it: a second try must have the same body (Resend's idempotency). */
export const sitoDi = (env) => SITO[bersaglio(env)];
/** Where the signed links to the customers' photos are. */
export const archivioDi = (env) => `https://${PROJECT_REF[bersaglio(env)]}.supabase.co`;

const chiave = (secret) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const messaggio = (email) => enc.encode(`disiscrizione:${email}`);
const inB64 = (byte) => btoa(String.fromCharCode(...byte)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const daB64 = (testo) => Uint8Array.from(atob(testo.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export async function gettoneEmail(email, secret) {
  const pulita = email.trim().toLowerCase();
  const firma = await crypto.subtle.sign('HMAC', await chiave(secret), messaggio(pulita));
  return `${inB64(enc.encode(pulita))}.${inB64(new Uint8Array(firma))}`;
}

/** The email a link was made for, or null when we did not make it. */
export async function emailDelGettone(gettone, secret) {
  if (typeof gettone !== 'string' || !/^[\w-]{1,400}\.[\w-]{43}$/.test(gettone)) return null;
  try {
    const [testo, firma] = gettone.split('.').map(daB64);
    const email = new TextDecoder().decode(testo);
    return (await crypto.subtle.verify('HMAC', await chiave(secret), firma, messaggio(email))) ? email : null;
  } catch {
    return null;
  }
}

/** The link for this reader; without the key, the profile, where the same choices are. */
export async function linkDisiscrizione(email, env) {
  const secret = env[SECRET_ENV_NAME[bersaglio(env)]];
  return secret ? `${sitoDi(env)}/newsletter/#ferma=${await gettoneEmail(email, secret)}` : `${sitoDi(env)}/accedi/`;
}
