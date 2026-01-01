// POST /api/account/sconti-ospite (0.9-T16, D375, ADR-018): someone who earned a 5%
// without an account leaves a name and an email and gets the discount.
//
//   { nome, email, visti, diario, website } → 201 { ok }: an account is made with what they
//       saw, the discounts it earns are unlocked in it, and one email says so, with the
//       link to choose the password (D295, D386)
//   409 { errore: 'accesso' }: the email has an account. Its owner signs in, and what is
//       kept in the browser reaches the account with the usual sync (D209), 5% included
//   429 { errore: 'troppi' | 'oggi' }: too many tries from here, or today's accounts are over
//
// As for an account, what was seen is what the browser says (accepted, ADR-014).
import { NOME_MAX, componi, emailValida } from '../lib/account.mjs';
import { LIMITI, limita } from '../lib/account-sync.mjs';
import { honeypotTripped } from '../lib/contact-spam-checks.mjs';
import { accese, fraseManca, percentoLibero, sbloccati, TIPI_SCONTO } from '../lib/sconti.mjs';
import { suUnaRiga } from '../lib/testo-visitatore.mjs';
import { accessoRichiesto } from './accesso-richiesto.mjs';
import { nomeProfilo } from './account-handler.mjs';
import { creaAccountOspite, registraOspite } from './account-provvisorio.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, connessioneDi, contentTypeOf, createMemoryRateLimiter, isForeignOrigin, jsonResponse, parseJsonObject, plainResponse, readBodyCapped } from './api-common.mjs';
import { TIMEOUT_MS } from './email.mjs';

const MAX_BODY = 64 * 1024;
const sharedRateLimiter = createMemoryRateLimiter();
const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

/** Every `email.sconti.ospite.*` key the code reads. */
export const CHIAVI_SCONTI_OSPITE = ['oggetto', 'testo', 'unione', 'quadri', 'newsletter', 'diario', 'link', 'come', 'scadenza']
  .map((k) => `email.sconti.ospite.${k}`)
  .concat('sconti.conto', ['frase', 'niente', 'unione', ...TIPI_SCONTO].map((k) => `sconti.manca.${k}`));

/** What the account's email says instead of "I received your request". */
export function motivoSconti(sconti, testi) {
  const tx = (chiave, valori) => componi(testi[`email.sconti.ospite.${chiave}`], valori);
  const percento = percentoLibero(sconti);
  const quante = accese(sconti);
  const fatti = sconti.filter((s) => s.stato !== 'bloccato').map((s) => s.tipo);
  const perche = sconti.filter((s) => s.stato === 'libero').map((s) => tx(s.tipo)).join(` ${tx('unione')} `);
  // The stars are characters, so they are there without pictures too; veste-email.mjs makes them big.
  const stelle = sconti.map((_, i) => (i < quante ? '★' : '☆')).join(' · · · ');
  return {
    oggetto: tx('oggetto', { percento, accese: quante }),
    testo: [tx('testo', { percento, perche }), stelle, componi(testi['sconti.conto'], { accese: quante }), fraseManca(fatti, (chiave) => testi[chiave])].join('\n\n'),
    link: testi['email.sconti.ospite.link'],
    coda: [tx('come')],
    scadenza: testi['email.sconti.ospite.scadenza'],
  };
}

/**
 * The account of an email that has just earned its first 5%, with the discount in it, and
 * its one email (D386): from the popup below, or from the newsletter (novita.mjs).
 * @param {{ email: string, nome?: string, visti?: string[], diario?: string[], origin: string }} chi
 * @returns {ReturnType<typeof creaAccountOspite>}
 */
export function creaAccountConSconto({ email, nome = '', visti = [], diario = [], origin }, env, { fetchImpl, now, testi, rpc, quadri, pagine }) {
  const dopo = async (id) => {
    const { sconti } = await rpc('sblocca_sconti_ospite', {
      p_utente: id,
      p_nome: nomeProfilo(nome, email),
      p_visti: visti,
      p_diario: diario,
      p_quadri: quadri,
      p_pagine: pagine,
    });
    if (percentoLibero(sconti) === 0) throw new Error('sconti');
    return motivoSconti(sconti, testi);
  };
  return creaAccountOspite({ email, nome, origin, dopo }, env, { fetchImpl, now, testi });
}

export async function handleScontiOspite(request, env, deps = {}) {
  const { fetchImpl = globalThis.fetch, now = () => Date.now(), rateLimiter = sharedRateLimiter, quadri = {}, pagine = [], testi = {} } = deps;
  if (request.method !== 'POST') return plainResponse(405, 'Method not allowed');
  if (isForeignOrigin(request)) return plainResponse(403, 'Forbidden');
  if (contentTypeOf(request) !== 'application/json') return risposta(415, { errore: 'formato' });
  const testo = await readBodyCapped(request, MAX_BODY);
  if (testo === null) return risposta(413, { errore: 'troppo' });
  const corpo = parseJsonObject(testo);
  if (!corpo) return risposta(400, { errore: 'dati' });
  // As the other forms: a robot is answered as if all went well.
  if (honeypotTripped(corpo.website)) return risposta(201, { ok: true });
  // Asked before the account exists, so that no form asks its owner again (0.9.1-T3).
  const nome = suUnaRiga(corpo.nome);
  if (nome.length < 1 || nome.length > NOME_MAX) return risposta(400, { errore: 'nome' });
  if (!emailValida(corpo.email)) return risposta(400, { errore: 'email' });

  const pubblicati = { quadri: Object.keys(quadri), pagine };
  const noti = (lista, tutti, max) => limita(lista, max).filter((x) => tutti.includes(x));
  const visti = noti(corpo.visti, pubblicati.quadri, LIMITI.visti);
  const diario = noti(corpo.diario, pagine, LIMITI.diario);
  if (sbloccati({ visti, diario }, pubblicati).length === 0) return risposta(400, { errore: 'dati' });

  const ip = connessioneDi(request);
  if (!rateLimiter.check(ip, now())) return risposta(429, { errore: 'troppi' });
  rateLimiter.record(ip, now());

  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret || !env.RESEND_API_KEY) return risposta(503, { errore: 'servizio' });
  const base = `https://${PROJECT_REF[target]}.supabase.co/rest/v1`;
  const rpc = async (nome, dati) => {
    const res = await fetchImpl(`${base}/rpc/${nome}`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(dati),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(nome);
    return res.json();
  };

  const email = corpo.email.trim().toLowerCase();
  let esito;
  try {
    const accesso = await accessoRichiesto({ fetchImpl, base, secret, email, clientIp: ip, ora: now() });
    if (accesso === 'limite') return risposta(429, { errore: 'troppi' });
    if (accesso === 'accesso') return risposta(409, { errore: 'accesso' });
    if (!(await registraOspite({ email, nome }, env, { fetchImpl }))) throw new Error('ospite');
    if (!(await rpc('posto_sconto_ospite', { p_email: email }))) return risposta(429, { errore: 'oggi' });

    // Waited for: only what really happened may be told as done, or the 5% would be lost.
    esito = await creaAccountConSconto({ email, nome, visti, diario, origin: new URL(request.url).origin }, env, { fetchImpl, now, testi, rpc, quadri: pubblicati.quadri, pagine });
  } catch (errore) {
    console.error(`sconto ospite non riuscito (${errore instanceof Error ? errore.message : 'errore'})`);
    return risposta(502, { errore: 'servizio' });
  }
  if (esito === 'creato') return risposta(201, { ok: true });
  if (esito === 'esiste') return risposta(409, { errore: 'accesso' });
  return risposta(502, { errore: 'servizio' });
}
