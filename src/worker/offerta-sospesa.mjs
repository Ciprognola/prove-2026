// An offer from someone who is not signed in (0.9.2-T3, D445, ADR-015): it waits in
// `offerte_sospese` until they press the button in their email. This file keeps it and
// sends that email; `invio-handler.mjs` turns it into a request.
//
// The email's link is `/accedi/#offerta=<id>.<signature>`. The signature is made with the
// secret key from the offer's id and its email, so it is never stored, and it stops working
// when the email is corrected. After the `#`, so no server log receives it.
import { componi, linkOfferta } from '../lib/account.mjs';
import { accessoRichiesto } from './accesso-richiesto.mjs';
import { PROJECT_REF, SECRET_ENV_NAME } from './api-common.mjs';
import { TIMEOUT_MS, inviaEmail, salutoSicuro, vestiPerPersona } from './email.mjs';

export const GIORNI_SOSPESA = 7;

/** Every `email.offerta.*` key the code reads. */
export const CHIAVI_OFFERTA = ['oggetto', 'saluto', 'saluto_senza_nome', 'acquisto', 'commissione', 'link', 'scadenza', 'firma'].map((k) => `email.offerta.${k}`);

export const progetto = (env) => {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const url = `https://${PROJECT_REF[target]}.supabase.co`;
  return { secret: env[SECRET_ENV_NAME[target]], url, rest: `${url}/rest/v1` };
};

/** A database function; throws with `motivo`, the function's own word, when it refuses. */
export async function rpc(nome, corpo, env, { fetchImpl = globalThis.fetch } = {}) {
  const { secret, rest } = progetto(env);
  const res = await fetchImpl(`${rest}/rpc/${nome}`, {
    method: 'POST',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 204) return null;
  const dati = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(nome), { motivo: dati?.code === 'P0001' ? dati.message : null });
  return dati;
}

export async function firmaOfferta({ id, email }, secret) {
  const enc = new TextEncoder();
  const chiave = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const firma = await crypto.subtle.sign('HMAC', chiave, enc.encode(`offerta:${id}:${email.toLowerCase()}`));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {{ tipo: 'acquisto' | 'commissione', nome: string, titoli: string[], link: string }} offerta */
export function componiOfferta({ tipo, nome, titoli, link }, testi) {
  const tx = (chiave, valori) => componi(testi[`email.offerta.${chiave}`], valori);
  const saluto = salutoSicuro(nome, testi['email.offerta.saluto'], testi['email.offerta.saluto_senza_nome']);
  const blocchi = [saluto, tx(tipo, { titoli: titoli.map((t) => `«${t}»`).join(', ') }), tx('link', { link }), tx('scadenza', { giorni: GIORNI_SOSPESA }), tx('firma')];
  return { subject: tx('oggetto'), text: `${blocchi.join('\n\n')}\n` };
}

/** Sends the email of an offer; when it does not leave, the next try sends it. Never throws. */
export async function mandaOfferta({ id, tipo, email, nome, titoli = [] }, env, { fetchImpl = globalThis.fetch, testi = {}, origin }) {
  try {
    if (!env.RESEND_API_KEY) throw new Error('chiave');
    const link = linkOfferta(origin, `${id}.${await firmaOfferta({ id, email }, progetto(env).secret)}`);
    const vestita = await vestiPerPersona({ to: email, ...componiOfferta({ tipo, nome, titoli, link }, testi) }, env, testi, origin);
    if (!(await inviaEmail({ apiKey: env.RESEND_API_KEY, to: email, replyTo: env.EMAIL_ARTISTA, ...vestita }, { fetchImpl }))) throw new Error('email');
    return true;
  } catch (errore) {
    // Only the reason: no email in the log.
    console.error(`email dell'offerta non inviata (${errore instanceof Error ? errore.message : 'errore'})`);
    await rpc('email_sospesa_persa', { p_id: id }, env, { fetchImpl }).catch(() => {});
    return false;
  }
}

/**
 * Whether the owner of this email has to sign in: they have an account with a password they
 * chose. Anyone else confirms from the email. 'limite': this connection was told too often.
 * Throws when it cannot be known.
 * @returns {Promise<'no' | 'accesso' | 'limite'>}
 */
export async function deveEntrare({ email, clientIp, ora, rateLimiter }, env, { fetchImpl = globalThis.fetch } = {}) {
  const { secret, rest } = progetto(env);
  const esito = await accessoRichiesto({ fetchImpl, base: rest, secret, email, clientIp, ora, rateLimiter });
  if (esito !== 'accesso') return esito;
  return (await rpc('stato_account', { p_email: email }, env, { fetchImpl }))?.password === true ? 'accesso' : 'no';
}

/**
 * Keeps the offer and sends its email.
 * @param {{ idBrowser: string, tipo: 'acquisto' | 'commissione', email: string, nome: string, dati: object, precedente?: string | null, foto?: string | null, anteprima?: string | null, titoli?: string[] }} offerta
 * @returns {Promise<{ esito: 'sospesa' | 'inviata' | 'limite' | 'errore', gia?: boolean, tenuta?: boolean }>}
 *   `inviata`: this same offer had already become a request; `gia`: it was already kept, so what came with it now is not used;
 *   `tenuta`: with `errore`, the offer is kept, or may be: the same send again completes it
 */
export async function sospendi({ idBrowser, tipo, email, nome, dati, precedente = null, foto = null, anteprima = null, titoli = [] }, env, { fetchImpl = globalThis.fetch, testi = {}, origin }) {
  let riga;
  try {
    riga = await rpc('sospendi_offerta', { p_id_browser: idBrowser, p_tipo: tipo, p_email: email, p_nome: nome, p_dati: dati, p_precedente: precedente, p_foto: foto, p_anteprima: anteprima }, env, { fetchImpl });
    if (!riga?.id) throw new Error('risposta');
  } catch (errore) {
    if (errore.motivo === 'limite') return { esito: 'limite' };
    console.error('offerta non conservata');
    // Stored despite the missing answer, it must keep its photo.
    const forse = await rpc('leggi_sospesa', { p_id_browser: idBrowser }, env, { fetchImpl }).then(Boolean, () => true);
    return { esito: 'errore', tenuta: forse };
  }
  if (riga.inviata) return { esito: 'inviata', gia: true };
  if (riga.email && !(await mandaOfferta({ id: riga.id, tipo, email: email.toLowerCase(), nome, titoli }, env, { fetchImpl, testi, origin }))) return { esito: 'errore', gia: riga.gia, tenuta: true };
  return { esito: 'sospesa', gia: riga.gia };
}
