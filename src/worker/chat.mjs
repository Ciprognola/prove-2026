// The chat between a customer and Marina (0.9.1-T12, D410–D414, ADR-023). A conversation
// is a request: a purchase, a commission, or a message from "Contatti", which is a
// support ticket. Both sides ask for what is new every few seconds while the page is
// open (src/lib/chat-client.mjs); an email only says that something is waiting.
//
//   GET  /api/account/chat?tipo=&id=&dopo=       the customer reads their own
//   POST /api/account/chat                       ← { id, tipo, richiesta, testo }; `id` made in the browser
//   GET  /api/artista/posta/chat?tipo=&id=&dopo= Marina reads any
//   POST /api/artista/posta/chat                 ← the same body
//   POST /api/artista/posta/gestita              ← { tipo, id }: "Non serve rispondere"
//
// Who may read what is decided by the database functions (supabase/migrations/
// 20261231100000_chat.sql); nothing personal is logged.
import { componi } from '../lib/account.mjs';
import { CHAT_MAX, dopoValido } from '../lib/chat.mjs';
import { TIPI, uuidValido } from '../lib/posta.mjs';
import { suPiuRighe } from '../lib/testo-visitatore.mjs';
import { PROJECT_REF, SECRET_ENV_NAME, createMemoryRateLimiter, jsonResponse } from './api-common.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS, linkPosta, nomePerOggetto, salutoSicuro, vestiPerArtista, vestiPerPersona } from './email.mjs';
import { sitoDi } from './disiscrizione.mjs';
import { linkMessaggio, rispondeDalSito } from './email-risposte.mjs';

/** Every `email.chat.*` key the code reads. */
export const CHIAVI_CHAT = ['oggetto', 'saluto', 'saluto_senza_nome', 'testo', 'leggi', 'firma', 'artista.leggi'].map((k) => `email.chat.${k}`);

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });
/** Lines of one account in a minute; the database stops at 100 a day. */
const righePerMinuto = createMemoryRateLimiter({ max: 20, windowMs: 60 * 1000 });

/** What to read, from the address; null when it is not a conversation. */
function daLeggere(url) {
  const { tipo, id, dopo = null } = Object.fromEntries(url.searchParams);
  return TIPI.includes(tipo) && uuidValido(id) && (dopo === null || dopoValido(dopo)) ? { p_tipo: tipo, p_richiesta: id, p_dopo: dopo } : null;
}

/** A line to store: its arguments for the database, or the word for what is wrong. */
function daScrivere({ id, tipo, richiesta, testo }) {
  if (!uuidValido(id) || !uuidValido(richiesta) || !TIPI.includes(tipo)) return { errore: 'dati' };
  const pulito = suPiuRighe(testo);
  if (!pulito) return { errore: 'vuoto' };
  return pulito.length > CHAT_MAX ? { errore: 'lungo' } : { riga: { p_id: id, p_tipo: tipo, p_richiesta: richiesta, p_testo: pulito } };
}

/** One line as the customer reads it, or null when it has no words: the steps of the request say the rest. */
export function rigaPerCliente(r) {
  // The site's own notices and the shipment's emails are told elsewhere on their page.
  if (r.tipo === 'superata' || r.tipo === 'spedizione') return null;
  const quadri = r.corpo ? [] : (r.esiti ?? []).filter((e) => e.testo).map((e) => ({ titolo: e.titolo, testo: e.testo }));
  if (!r.corpo && !r.testo && !r.scelta && quadri.length === 0) return null;
  // Until 0.9.1 her answer was a whole email, and it is kept as it left.
  return { id: r.id, data: r.creato_il, chi: r.chi, testo: r.corpo ?? r.testo, intera: Boolean(r.corpo), scelta: r.scelta, quadri };
}

const avvisa = (env, deps) => deps.waitUntil?.(mandaAvvisiChat(env, { fetchImpl: deps.fetchImpl ?? globalThis.fetch, testi: deps.testi ?? {} }));

/** /api/account/chat, after account-handler.mjs has checked the account. `rpc(name, args)` answers { dati } or { errore }. */
export async function chatCliente({ request, body, utente, rpc, env, deps, now, limite = righePerMinuto }) {
  const rifiuto = (parola) => risposta({ non_trovata: 404, limite: 429 }[parola] ?? 400, { errore: parola });
  if (request.method === 'GET') {
    const cosa = daLeggere(new URL(request.url));
    if (!cosa) return risposta(400, { errore: 'dati' });
    const { dati, errore } = await rpc('leggi_chat', { p_chi: 'cliente', p_utente: utente.id, ...cosa });
    return errore ? rifiuto(errore) : risposta(200, { ...dati, righe: dati.righe.map(rigaPerCliente).filter(Boolean) });
  }
  const { riga, errore: sbaglio } = daScrivere(body);
  if (sbaglio) return risposta(400, { errore: sbaglio });
  if (!limite.check(utente.id, now())) return risposta(429, { errore: 'piano' });
  limite.record(utente.id, now());
  const { dati, errore } = await rpc('scrivi_chat_cliente', { p_utente: utente.id, ...riga });
  if (errore) return rifiuto(errore);
  if (!dati.gia) avvisa(env, deps);
  return risposta(200, { data: dati.creato_il });
}

const rpcArtista = ({ rest, scrivi, json }, nome, corpo) => json(`${rest}/rpc/${nome}`, { method: 'POST', headers: scrivi, body: JSON.stringify(corpo) });

async function leggiArtista(ctx) {
  const cosa = daLeggere(ctx.url);
  return cosa ? risposta(200, await rpcArtista(ctx, 'leggi_chat', { p_chi: 'marina', p_utente: null, ...cosa })) : risposta(400, { errore: 'dati' });
}

const TABELLA = { messaggio: 'contact_messages', acquisto: 'purchase_requests', commissione: 'commission_requests' };

async function scriviArtista(ctx) {
  const { body, rest, leggi, json, utente, env, deps } = ctx;
  const { riga, errore } = daScrivere(body);
  if (errore) return risposta(400, { errore });
  const [r] = await json(`${rest}/${TABELLA[riga.p_tipo]}?id=eq.${riga.p_richiesta}&select=email,utente_id,profili!utente_id(chiuso_il)`, { headers: leggi });
  if (!r) return risposta(404, { errore: 'non_trovata' });
  // Who has no account would never read it here: they are answered by email (/posta/rispondi).
  if (!(await rispondeDalSito(r, ctx))) return risposta(409, { errore: 'senza_account' });
  const fatto = await rpcArtista(ctx, 'scrivi_chat_marina', { p_autore: utente.id, ...riga });
  if (!fatto.gia) avvisa(env, deps);
  return risposta(200, { data: fatto.creato_il });
}

async function gestita(ctx) {
  const { tipo, id } = ctx.body;
  if (!TIPI.includes(tipo) || !uuidValido(id)) return risposta(400, { errore: 'dati' });
  await rpcArtista(ctx, 'segna_gestita', { p_tipo: tipo, p_richiesta: id });
  return risposta(200, { ok: true });
}

export const ROTTE_CHAT = [
  { metodo: 'GET', percorso: '/api/artista/posta/chat', gestisci: leggiArtista },
  { metodo: 'POST', percorso: '/api/artista/posta/chat', gestisci: scriviArtista },
  { metodo: 'POST', percorso: '/api/artista/posta/gestita', gestisci: gestita },
];

// ---- "There is a message for you" ----

/** The email of one notice: { to, subject, text }. Only stored values, so a second try has the same text. */
export function componiAvvisoChat({ per, tipo, richiesta, messaggio, nome, email }, testi, env) {
  const tx = (chiave, valori) => componi(testi[`email.${chiave}`], valori);
  const chi = nomePerOggetto(nome);
  const blocchi =
    per === 'marina'
      ? [tx('scritto.intro', { nome: chi }), tx('chat.artista.leggi', { link: `${linkPosta(sitoDi(env), tipo, richiesta)}/chat` }), tx('firma')]
      : [salutoSicuro(nome, testi['email.chat.saluto'], testi['email.chat.saluto_senza_nome']), tx('chat.testo'), tx('chat.leggi', { link: linkMessaggio(env, richiesta, messaggio) }), tx('chat.firma')];
  return { to: per === 'marina' ? env.EMAIL_ARTISTA : email, subject: per === 'marina' ? tx('scritto.oggetto', { nome: chi }) : tx('chat.oggetto'), text: `${blocchi.join('\n\n')}\n` };
}

/**
 * Sends the notices that are due; the database says which, each to one caller only. Called
 * after a line is stored and by the timer of the other emails (novita.mjs), for who had the
 * page open and left. Never throws: what fails is taken again ten minutes later.
 */
export async function mandaAvvisiChat(env, { fetchImpl, testi }) {
  const target = env.TARGET === 'prod' ? 'prod' : 'dev';
  const secret = env[SECRET_ENV_NAME[target]];
  if (!secret || !env.RESEND_API_KEY || !env.EMAIL_ARTISTA) return;
  const rpc = async (nome, corpo) => {
    const res = await fetchImpl(`https://${PROJECT_REF[target]}.supabase.co/rest/v1/rpc/${nome}`, {
      method: 'POST',
      headers: { apikey: secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(nome);
    const testo = await res.text();
    return testo ? JSON.parse(testo) : null;
  };
  try {
    for (const avviso of (await rpc('prendi_avvisi_chat', {})) ?? []) {
      const { to, ...email } = componiAvvisoChat(avviso, testi, env);
      const vestita = avviso.per === 'marina' ? vestiPerArtista(email, env, testi) : await vestiPerPersona({ to, ...email }, env, testi);
      const res = await fetchImpl(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `chat-${avviso.id}` },
        body: JSON.stringify({ from: MITTENTE, to: [to], reply_to: env.EMAIL_ARTISTA, ...vestita }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) await rpc('segna_avvisi_chat', { p_ids: [avviso.id] });
      else console.error(`avviso della chat non inviato (${res.status})`);
    }
  } catch {
    console.error('avvisi della chat: giro non riuscito');
  }
}
