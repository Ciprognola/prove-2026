// Sends the visitor's email for stored answers (0.7-T2, ADR-004, ADR-015). The
// answer is already in `risposte` when this runs: an email that fails is marked
// `errore` and Marina can send it again from the inbox. The row's id is Resend's
// idempotency key, so two sends of the same answer at once give one email.
// Replies go to EMAIL_ARTISTA (D213). Nothing personal is logged.
import { componiRisposta, datiPagamento } from '../lib/posta-email.mjs';
import { MITTENTE, RESEND_URL, TIMEOUT_MS, vestiPerPersona } from './email.mjs';

const SELEZIONE = [
  'id,creato_il,tipo,testo,esiti,importo_eur,email_stato,oggetto,corpo',
  'contact_messages(name,email,message,created_at,utente_id,profili!utente_id(chiuso_il))',
  'purchase_requests(name,email,utente_id,profili!utente_id(chiuso_il),offerte(id,domanda))',
  'commission_requests(name,email,utente_id,profili!utente_id(chiuso_il))',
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

/** The email of one row read with SELEZIONE: { to, subject, text }. The one Marina edited leaves as it is (D290). */
export function emailDellaRiga(riga, testi, conAccount) {
  const r = richiestaDi(riga);
  if (riga.corpo) return { to: r.email, subject: riga.oggetto, text: riga.corpo };
  const { subject, text } = componiRisposta(
    riga,
    {
      nome: r.name,
      conAccount,
      data: r.created_at,
      messaggio: r.message ?? null,
      domande: Object.fromEntries((r.offerte ?? []).map((o) => [o.id, o.domanda])),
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
    const { to, ...email } = emailDellaRiga(riga, testi, !riga.corpo && (await rispondeDalSito(richiestaDi(riga), db)));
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
