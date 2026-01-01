// The guest's account with a temporary password (0.7-T13, D295, ADR-015).
//   creaAccountOspite()          for a discount or a newsletter sign-up without an account (0.9-T16, D386):
//                                the account is made and its link leaves by email. Until 0.9.1-T11
//                                a request made one too; now it needs an account first (D405, account-nuovo.mjs)
//   POST /api/account/password   the new password, asked at the first sign-in
//
// What keeps a password in an email safe enough: only an email that has no
// account gets one, so nobody's password ever changes; it works for seven days;
// and until a new one is chosen the account opens nothing, because the mark
// `password_provvisoria` in `app_metadata` (which only the secret key can write)
// is in every token and `verificaAccesso` refuses it. Whoever has the email has
// proved it is theirs, exactly as with the link of "Password dimenticata", which
// stays the way in when the seven days are over.
//
// 0.7-T14 (D302): the email's link carries the same email and temporary password
// after the `#`, which no server receives, so it lasts as long as they do and stops
// working with them; /accedi/ uses it only when a new password has been chosen.
import { componi, dataItaliana, linkProvvisorio, PASSWORD_MAX, PASSWORD_MIN, passwordProvvisoria } from '../lib/account.mjs';
import { SUPABASE_PUBBLICO } from '../lib/supabase-pubblico.mjs';
import { verificaAccesso } from './account-auth.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS, salutoSicuro, vestiPerPersona } from './email.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, contentTypeOf, isForeignOrigin, jsonResponse, parseJsonObject, plainResponse, readBodyCapped } from './api-common.mjs';

export const GIORNI_PROVVISORIA = 7;
const GIORNO_MS = 24 * 60 * 60 * 1000;
const NO_STORE = { 'Cache-Control': 'no-store' };

/** Every `email.provvisoria.*` key the code reads. */
export const CHIAVI_PROVVISORIA = ['saluto', 'saluto_senza_nome', 'estraneo', 'firma'].map((k) => `email.provvisoria.${k}`);
/** Every `email.promemoria_account.*` key the code reads. */
export const CHIAVI_PROMEMORIA = ['oggetto', 'testo', 'lettera', 'link', 'dopo'].map((k) => `email.promemoria_account.${k}`);

/**
 * `motivo`: { oggetto, testo, link, coda, scadenza }, why the account was made (0.9-T16).
 * The email has only the link to choose the password, not the password (D386).
 */
export function componiProvvisoria({ nome, email, password, origin, motivo }, testi) {
  const tx = (chiave) => testi[`email.provvisoria.${chiave}`];
  const saluto = salutoSicuro(nome, testi['email.provvisoria.saluto'], testi['email.provvisoria.saluto_senza_nome']);
  const link = linkProvvisorio(origin, { email, password });
  const blocchi = [saluto, motivo.testo, componi(motivo.link, { link }), ...motivo.coda, componi(motivo.scadenza, { giorni: GIORNI_PROVVISORIA }), tx('estraneo'), tx('firma')];
  return { subject: motivo.oggetto, text: `${blocchi.join('\n\n')}\n` };
}

const progetto = (env) => {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  return { target, secret: env[SECRET_ENV_NAME[target]], url: `https://${PROJECT_REF[target]}.supabase.co` };
};

/**
 * The guest profile `creaAccountOspite()` looks for, when no purchase request makes
 * it (0.9-T15, D373). Resolves to whether it is there now; never throws.
 */
export async function registraOspite({ email, nome = null }, env, { fetchImpl = globalThis.fetch } = {}) {
  const { secret, url } = progetto(env);
  if (!secret) return false;
  try {
    const res = await fetchImpl(`${url}/rest/v1/rpc/registra_ospite`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_email: email, p_nome: nome }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    return true;
  } catch (errore) {
    console.error(`ospite non registrato (${errore instanceof Error ? errore.message : 'errore'})`);
    return false;
  }
}

/**
 * Once per guest. Never throws. An email that has
 * an account, whatever its state, is left alone and nothing is sent.
 *
 * `dopo` runs between the account and its email and answers the email's `motivo`.
 * The account is worth making only whole: when that step or the email fails it is
 * taken back, and the visitor can try again.
 * @param {{ email: string, nome: string, origin: string, dopo: (id: string) => Promise<{ oggetto: string, testo: string, link: string, coda: string[], scadenza: string }> }} ospite
 * @returns {Promise<'creato' | 'esiste' | 'errore'>}
 */
export async function creaAccountOspite({ email, nome, origin, dopo }, env, { fetchImpl = globalThis.fetch, now = () => Date.now(), testi = {} } = {}) {
  const { secret, url } = progetto(env);
  if (!secret || !env.RESEND_API_KEY) return 'errore';
  const indirizzo = email.trim().toLowerCase();
  const ospite = `${url}/rest/v1/profili_ospite?email=eq.${encodeURIComponent(indirizzo)}`;
  const chiama = (dove, options = {}) =>
    fetchImpl(dove, { ...options, headers: { apikey: secret, 'Content-Type': 'application/json', ...options.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  /** The account to take back if the rest fails. */
  let nuovo = null;
  try {
    const letti = await chiama(`${ospite}&select=email&limit=1`);
    const righe = letti.ok ? await letti.json() : null;
    if (!Array.isArray(righe)) throw new Error('lettura');
    if (righe.length === 0) return 'errore';

    const password = passwordProvvisoria();
    const creato = await chiama(`${url}/auth/v1/admin/users`, {
      method: 'POST',
      body: JSON.stringify({
        email: indirizzo,
        password,
        // The password reaches only this inbox, so using it is the confirmation.
        email_confirm: true,
        user_metadata: { nome },
        app_metadata: { password_provvisoria: new Date(now() + GIORNI_PROVVISORIA * GIORNO_MS).toISOString() },
      }),
    });
    if (creato.status === 422) return 'esiste';
    if (!creato.ok) throw new Error(`auth ${creato.status}`);
    const { id } = await creato.json();
    nuovo = id;
    const motivo = await dopo(id);
    await chiama(ospite, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ account_creato_il: new Date(now()).toISOString() }) });

    const vestita = await vestiPerPersona({ to: indirizzo, ...componiProvvisoria({ nome, email: indirizzo, password, origin, motivo }, testi) }, env, testi, origin);
    // From here a missing answer may still be an email that left, and its password must work.
    nuovo = null;
    const inviata = await fetchImpl(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `provvisoria-${id}` },
      body: JSON.stringify({ from: MITTENTE, to: [indirizzo], ...(env.EMAIL_ARTISTA ? { reply_to: env.EMAIL_ARTISTA } : {}), ...vestita }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!inviata.ok) {
      nuovo = id;
      throw new Error(`email ${inviata.status}`);
    }
    return 'creato';
  } catch (errore) {
    // Only the reason: no email in the log. "Password dimenticata" still opens the account.
    console.error(`account ospite non completato (${errore instanceof Error ? errore.message : 'errore'})`);
    if (nuovo) {
      await chiama(`${url}/auth/v1/admin/users/${encodeURIComponent(nuovo)}`, { method: 'DELETE' }).catch(() => {});
      await chiama(ospite, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ account_creato_il: null }) }).catch(() => {});
    }
    return 'errore';
  }
}

/**
 * The reminders a week before a temporary account is deleted (0.9.6-T3, D517): the first
 * link has expired by now, so each gets a new temporary password. Called with the other
 * emails that depend on time (novita.mjs). Never throws: what fails is taken again later.
 */
export async function mandaPromemoriaAccount(env, { fetchImpl = globalThis.fetch, now = () => Date.now(), testi = {}, origin }) {
  const { secret, url } = progetto(env);
  // As the other emails: a branch's preview would write its own address in them.
  if (!env.PRINCIPALE || !secret || !env.RESEND_API_KEY || !env.EMAIL_ARTISTA) return;
  const chiama = async (dove, metodo, corpo) => {
    const res = await fetchImpl(`${url}${dove}`, { method: metodo, headers: { apikey: secret, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${res.status}`);
    const testo = await res.text();
    return testo ? JSON.parse(testo) : null;
  };
  try {
    for (const { id, utente, nome, email, scade_il, lettera } of (await chiama('/rest/v1/rpc/prendi_promemoria_account', 'POST', {})) ?? []) {
      const tx = (chiave, valori) => componi(testi[`email.promemoria_account.${chiave}`], valori);
      const scade = new Date(scade_il);
      const password = passwordProvvisoria();
      await chiama(`/auth/v1/admin/users/${encodeURIComponent(utente)}`, 'PUT', { password, app_metadata: { password_provvisoria: new Date(now() + GIORNI_PROVVISORIA * GIORNO_MS).toISOString() } });
      const motivo = {
        oggetto: tx('oggetto'),
        testo: tx(lettera ? 'lettera' : 'testo', { data: dataItaliana(scade) }),
        link: testi['email.promemoria_account.link'],
        coda: [],
        scadenza: testi['email.promemoria_account.dopo'],
      };
      const vestita = await vestiPerPersona({ to: email, ...componiProvvisoria({ nome, email, password, origin, motivo }, testi) }, env, testi, origin);
      const res = await fetchImpl(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: MITTENTE, to: [email], reply_to: env.EMAIL_ARTISTA, ...vestita }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`email ${res.status}`);
      await chiama('/rest/v1/rpc/segna_promemoria_account', 'POST', { p_id: id });
    }
  } catch (errore) {
    console.error(`promemoria account non inviato (${errore instanceof Error ? errore.message : 'errore'})`);
  }
}

/**
 * { password } with the token of an account that still has a temporary password →
 * 200 { ok }. The browser then signs in again with the new one, because Supabase
 * Auth ends the sessions of the old. 410 `scaduta`: signed in with the temporary
 * password after its seven days; through an email link the date does not matter.
 */
export async function handlePassword(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now() } = deps;
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  if (isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
  if (contentTypeOf(request) !== 'application/json') return jsonResponse(415, { errore: 'formato' }, NO_STORE);
  const testo = await readBodyCapped(request, 2048);
  if (testo === null) return jsonResponse(413, { errore: 'troppo' }, NO_STORE);
  const password = parseJsonObject(testo)?.password;

  const utente = await verificaAccesso(request, env, deps, { provvisoria: true });
  if (!utente) return jsonResponse(401, { errore: 'accesso' }, NO_STORE);
  if (!utente.provvisoria) return jsonResponse(403, { errore: 'stato' }, NO_STORE);
  if (utente.conPassword && !(new Date(utente.provvisoria).getTime() > now())) return jsonResponse(410, { errore: 'scaduta' }, NO_STORE);
  if (typeof password !== 'string' || password.length < PASSWORD_MIN || new TextEncoder().encode(password).length > PASSWORD_MAX) {
    return jsonResponse(400, { errore: 'password' }, NO_STORE);
  }

  const { target, secret, url } = progetto(env);
  if (!secret) return jsonResponse(503, { errore: 'servizio' }, NO_STORE);
  const json = (dove, metodo, chiave, corpo) =>
    fetchImpl(dove, { method: metodo, headers: { apikey: chiave, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(TIMEOUT_MS) });
  try {
    // The temporary one again would leave it in the email for good.
    const prova = await json(`${url}/auth/v1/token?grant_type=password`, 'POST', SUPABASE_PUBBLICO[target].chiave, { email: utente.email, password });
    if (prova.ok) return jsonResponse(400, { errore: 'uguale' }, NO_STORE);
    const res = await json(`${url}/auth/v1/admin/users/${encodeURIComponent(utente.id)}`, 'PUT', secret, { password, app_metadata: { password_provvisoria: null } });
    if (res.status === 422) return jsonResponse(400, { errore: 'password' }, NO_STORE);
    if (!res.ok) throw new Error('auth');
    return jsonResponse(200, { ok: true }, NO_STORE);
  } catch {
    console.error('nuova password non salvata');
    return jsonResponse(502, { errore: 'servizio' }, NO_STORE);
  }
}
