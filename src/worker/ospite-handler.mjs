// POST /api/account/ospite (0.7-T3, D219, ADR-014): the link for a guest profile.
// Someone who sent a purchase offer without an account has no password. From
// "Password dimenticata" the browser asks Supabase Auth for the reset link, which
// reaches only existing accounts, and asks here for the guest's: when the email
// has a guest profile, Supabase Auth sends its confirmation link, and the
// password is chosen only behind that link.
//
// 0.7-T13 (D295): a guest usually has an account by now, made with the first
// request; this stays for the ones without, and for a guest who registers.
//
// Public, so it must not tell whether an email has a profile: the answer is the
// same and leaves before anything is looked up. The account is created with a
// random password nobody knows; for an email that already has a confirmed
// account Supabase Auth changes and sends nothing.
import { emailValida, passwordCasuale } from '../lib/account.mjs';
import { SUPABASE_PUBBLICO } from '../lib/supabase-pubblico.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseJsonObject, plainResponse, readBodyCapped, connessioneDi } from './api-common.mjs';

const TIMEOUT_MS = 10_000;
const sharedRateLimiter = createMemoryRateLimiter();

async function mandaLink({ email, registrazione, origin, target, secret, fetchImpl }) {
  const res = await fetchImpl(
    `https://${PROJECT_REF[target]}.supabase.co/rest/v1/profili_ospite?email=eq.${encodeURIComponent(email)}&select=nome,account_creato_il&limit=1`,
    { headers: { apikey: secret, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  const righe = res.ok ? await res.json() : null;
  if (!Array.isArray(righe)) throw new Error('lettura');
  if (righe.length === 0) return;
  const { url, chiave } = SUPABASE_PUBBLICO[target];
  // The account exists (D295): "Password dimenticata" has just asked Supabase Auth
  // for its link, and a registration, which reaches only new emails, needs the same one.
  // Without an account the registration has already sent its own.
  if (Boolean(righe[0].account_creato_il) !== registrazione) return;
  if (registrazione) {
    const recupero = await fetchImpl(`${url}/auth/v1/recover?redirect_to=${encodeURIComponent(`${origin}/accedi/`)}`, {
      method: 'POST',
      headers: { apikey: chiave, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!recupero.ok) throw new Error(`auth ${recupero.status}`);
    return;
  }
  const invio = await fetchImpl(`${url}/auth/v1/signup?redirect_to=${encodeURIComponent(`${origin}/accedi/`)}`, {
    method: 'POST',
    headers: { apikey: chiave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: passwordCasuale(), data: { nome: righe[0].nome } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!invio.ok) throw new Error(`auth ${invio.status}`);
}

export async function handleOspite(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = sharedRateLimiter, waitUntil = () => {} } = deps;
  const noStore = { 'Cache-Control': 'no-store' };
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  if (isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
  if (contentTypeOf(request) !== 'application/json') return jsonResponse(415, { errore: 'formato' }, noStore);
  const testo = await readBodyCapped(request, 2048);
  if (testo === null) return jsonResponse(413, { errore: 'troppo' }, noStore);
  const corpo = parseJsonObject(testo);
  const email = corpo?.email;
  if (!emailValida(email)) return jsonResponse(400, { errore: 'dati' }, noStore);

  const ip = connessioneDi(request);
  if (!rateLimiter.check(ip, now())) return jsonResponse(429, { errore: 'troppi' }, noStore);
  rateLimiter.record(ip, now());

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (secret) {
    const { origin } = new URL(request.url);
    waitUntil(
      mandaLink({ email: email.trim().toLowerCase(), registrazione: corpo.registrazione === true, origin, target, secret, fetchImpl }).catch((errore) => {
        // Only the reason: no email in the log.
        console.error(`link ospite non inviato (${errore instanceof Error ? errore.message : 'errore'})`);
      }),
    );
  }
  return jsonResponse(202, { ok: true }, noStore);
}
