// Sends the visitor's email for stored answers (0.7-T2, ADR-004, ADR-015). The
// answer is already in `risposte` when this runs: an email that fails is marked
// `errore` and Marina can send it again from the inbox. The row's id is Resend's
// idempotency key, so two sends of the same answer at once give one email.
// Replies go to EMAIL_ARTISTA (D213). Nothing personal is logged.
import { componiRisposta, datiPagamento } from '../lib/posta-email.mjs';
import { CAMPI_SCONTO, scontoLetto } from '../lib/sconti-prezzo.mjs';
import { sitoDi } from './disiscrizione.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS, vestiPerPersona } from './email.mjs';

const SELEZIONE = [
  'id,creato_il,tipo,testo,esiti,importo_eur,consegna,email_stato,oggetto,corpo',
  'contact_messages(id,name,email,message,created_at,utente_id,profili!utente_id(chiuso_il))',
  `purchase_requests(id,numero,name,email,utente_id,profili!utente_id(chiuso_il),offerte(id,domanda,${CAMPI_SCONTO}))`,
  'commission_requests(id,numero,name,email,utente_id,profili!utente_id(chiuso_il),scritti:messaggi_cliente(creato_il,scelta))',
].join(',');

const richiestaDi = (riga) => riga.contact_messages ?? riga.purchase_requests ?? riga.commission_requests;

/**
 * Whether the person of a request can answer from the site (D377). A request is linked to
 * its account only at the first sign-in (D210), so one still unlinked is looked up by its
 * email: a guest who has not opened the account made for them has one all the same (0.9-T11).
 * A closed account opens nothing. When it cannot be known: no account, and they reply by email.
 */
export async function rispondeDalSito(r, { rest, scrivi, json }) {
  if (r.utente_id) return !r.profili?.chiuso_il;
  try {
    return (await json(`${rest}/rpc/email_con_account`, { method: 'POST', headers: scrivi, body: JSON.stringify({ p_email: r.email }) })) === true;
  } catch {
    console.error('email risposta: account non letto');
    return false;
  }
}

/** The page of one request, for its owner. */
export const linkRichiesta = (env, id) => `${sitoDi(env)}/accedi/#richiesta=${id}`;

/** The same page, open at one message of the conversation (0.9.1-T12, D413). */
export const linkMessaggio = (env, id, messaggio) => `${linkRichiesta(env, id)}&messaggio=${messaggio}`;

/** The email of one row read with SELEZIONE: { to, subject, text }. One stored with its text leaves as it is. */
export function emailDellaRiga(riga, testi, conAccount, env) {
  const r = richiestaDi(riga);
  if (riga.corpo) return { to: r.email, subject: riga.oggetto, text: riga.corpo };
  const offerte = r.offerte ?? [];
  const il = (x) => new Date(x.creato_il).getTime();
  // Only what came before this answer, so sending it again gives the same text.
  const ultimo = (r.scritti ?? []).filter((s) => il(s) < il(riga)).sort((a, b) => il(a) - il(b)).at(-1);
  const { subject, text } = componiRisposta(
    riga,
    {
      nome: r.name,
      numero: r.numero ?? null,
      link: conAccount ? linkRichiesta(env, r.id) : null,
      linkMessaggio: conAccount ? linkMessaggio(env, r.id, riga.id) : null,
      // A purchase they gave up is already closed (D486): a no after it is hers, about something else.
      rinuncia: Boolean(riga.commission_requests) && ultimo?.scelta === 'rinuncia',
      sito: sitoDi(env),
      data: r.created_at,
      messaggio: r.message ?? null,
      domande: Object.fromEntries(offerte.map((o) => [o.id, o.domanda])),
      sconti: Object.fromEntries(offerte.filter((o) => o.sconti_offerta).map((o) => [o.id, scontoLetto(o.sconti_offerta)])),
      pagamento: datiPagamento(testi),
    },
    testi,
  );
  return { to: r.email, subject, text };
}

async function spedisci(riga, { env, testi, fetchImpl, ...db }) {
  if (!env.RESEND_API_KEY || !env.EMAIL_ARTISTA) {
    console.error('email non configurata');
    return false;
  }
  try {
    const { to, ...email } = emailDellaRiga(riga, testi, !riga.corpo && (await rispondeDalSito(richiestaDi(riga), db)), env);
    const vestita = await vestiPerPersona({ to, ...email }, env, testi);
    const res = await fetchImpl(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `risposta-${riga.id}` },
      body: JSON.stringify({ from: MITTENTE, to: [to], reply_to: env.EMAIL_ARTISTA, ...vestita }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.error(`email risposta non inviata (${res.status})`);
    return res.ok;
  } catch {
    console.error('email risposta non inviata (errore)');
    return false;
  }
}

/**
 * Sends the emails of these answers and marks each row; one already sent is left
 * alone. Never throws. @returns {Promise<Record<string, boolean>>} id → sent
 */
export async function inviaRisposte(ids, { env, testi, rest, leggi, scrivi, json, now, fetchImpl }) {
  const esito = Object.fromEntries(ids.map((id) => [id, false]));
  let righe;
  try {
    righe = await json(`${rest}/risposte?id=in.(${ids.map(encodeURIComponent).join(',')})&select=${SELEZIONE}`, { headers: leggi });
  } catch {
    console.error('email risposta: lettura non riuscita');
    return esito;
  }
  await Promise.all(
    righe.map(async (riga) => {
      if (riga.email_stato === 'inviata') {
        esito[riga.id] = true;
        return;
      }
      const inviata = await spedisci(riga, { env, testi, fetchImpl, rest, scrivi, json });
      esito[riga.id] = inviata;
      try {
        // A failure never overwrites a success another send has just written.
        await json(`${rest}/risposte?id=eq.${encodeURIComponent(riga.id)}${inviata ? '' : '&email_stato=neq.inviata'}`, {
          method: 'PATCH',
          headers: { ...scrivi, Prefer: 'return=minimal' },
          body: JSON.stringify(inviata ? { email_stato: 'inviata', email_inviata_il: new Date(now()).toISOString() } : { email_stato: 'errore' }),
        });
      } catch {
        console.error('email risposta: stato non salvato');
      }
    }),
  );
  return esito;
}
