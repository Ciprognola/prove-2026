// Marina's letters, /api/artista/novita* (0.8-T6, D311, ADR-017). The gate of
// artista-handler.mjs has already checked the role.
//
//   GET  /novita          → { iscritti, cuori, lettere }: how many people, never who
//   POST /novita/salva    ← { id, oggetto, testo }: keeps a draft
//   POST /novita/elimina  ← { id }: a draft only
//   POST /novita/prova    ← { id, oggetto, testo }: one email, to her own address
//   POST /novita/invia    ← { id, oggetto, testo }: to everyone who confirmed, once
//
// `id` is made in her browser: the letter's, and for a trial one of its own.
import { GETTONE_PROVA, OGGETTO_MAX, TESTO_MAX, componiNovita, erroreLettera, pulisciLettera } from '../lib/novita-email.mjs';
import { componi } from '../lib/account.mjs';
import { uuidValido } from '../lib/posta.mjs';
import { jsonResponse } from './api-common.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS } from './email.mjs';
import { mandaNovita } from './novita.mjs';

const risposta = (status, body) => jsonResponse(status, body, { 'Cache-Control': 'no-store' });

const rpc = ({ rest, scrivi, json }, nome, corpo = {}) => json(`${rest}/rpc/${nome}`, { method: 'POST', headers: scrivi, body: JSON.stringify(corpo) });

const elenco = async (ctx) => risposta(200, await rpc(ctx, 'riepilogo_novita'));

async function salva(ctx) {
  const { id, oggetto = '', testo = '' } = ctx.body;
  if (!uuidValido(id) || typeof oggetto !== 'string' || typeof testo !== 'string') return risposta(400, { errore: 'dati' });
  // A draft is kept as she typed it.
  if (oggetto.length > OGGETTO_MAX || testo.length > TESTO_MAX || /[\r\n]/.test(oggetto)) return risposta(400, { errore: 'testo' });
  await rpc(ctx, 'salva_lettera', { p_id: id, p_autore: ctx.utente.id, p_oggetto: oggetto, p_testo: testo });
  return risposta(200, { ok: true });
}

async function elimina(ctx) {
  if (!uuidValido(ctx.body.id)) return risposta(400, { errore: 'dati' });
  await rpc(ctx, 'elimina_lettera', { p_id: ctx.body.id });
  return risposta(200, { ok: true });
}

/** The letter to send, or the answer that refuses it. */
function lettera({ body }) {
  if (!uuidValido(body.id)) return { rifiuto: risposta(400, { errore: 'dati' }) };
  const pulita = pulisciLettera(body);
  const errore = erroreLettera(pulita);
  return errore ? { rifiuto: risposta(400, { errore }) } : { pulita };
}

async function prova(ctx) {
  const { body, env, deps, utente, url } = ctx;
  const { fetchImpl = globalThis.fetch, testi = {} } = deps;
  const { pulita, rifiuto } = lettera(ctx);
  if (rifiuto) return rifiuto;
  if (!env.RESEND_API_KEY || !env.EMAIL_ARTISTA) return risposta(503, { errore: 'email' });
  await rpc(ctx, 'conta_prova', { p_id: body.id });
  const { to, subject, text, html } = componiNovita({ tipo: 'lettera', email: utente.email, gettone: GETTONE_PROVA, ...pulita }, testi, url.origin);
  let inviata = false;
  try {
    const res = await fetchImpl(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `prova-${body.id}` },
      body: JSON.stringify({ from: MITTENTE, to: [to], reply_to: env.EMAIL_ARTISTA, subject: componi(testi['email.novita.prova.oggetto'], { oggetto: subject }), text, html }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    inviata = res.ok;
    if (!res.ok) console.error(`prova non inviata (${res.status})`);
  } catch {
    console.error('prova non inviata (errore)');
  }
  return inviata ? risposta(200, { email: to }) : risposta(502, { errore: 'email' });
}

async function invia(ctx) {
  const { body, env, deps, utente, url } = ctx;
  const { fetchImpl = globalThis.fetch, testi = {}, waitUntil = () => {} } = deps;
  const { pulita, rifiuto } = lettera(ctx);
  if (rifiuto) return rifiuto;
  const fatto = await rpc(ctx, 'invia_lettera', { p_id: body.id, p_autore: utente.id, p_oggetto: pulita.oggetto, p_testo: pulita.testo });
  // The first ones leave now, the rest with the timer.
  waitUntil(mandaNovita(env, { fetchImpl, testi, origin: url.origin }));
  return risposta(200, fatto);
}

export const ROTTE_NOVITA = [
  { metodo: 'GET', percorso: '/api/artista/novita', gestisci: elenco },
  { metodo: 'POST', percorso: '/api/artista/novita/salva', gestisci: salva },
  { metodo: 'POST', percorso: '/api/artista/novita/elimina', gestisci: elimina },
  { metodo: 'POST', percorso: '/api/artista/novita/prova', gestisci: prova },
  { metodo: 'POST', percorso: '/api/artista/novita/invia', gestisci: invia },
];
