// The email a visitor gets for each answer (0.7-T2, 0.7-T12, D247, D248, D290):
// pure, plain text, Italian. The inbox page proposes it to Marina, who edits it and
// sends it; what she sends is stored and leaves as it is. The Worker writes only
// the emails nobody edits ("you missed it", src/worker/email-risposte.mjs), from
// stored values alone: sending one again gives the same text, as the provider's
// idempotency key requires.
import { componi, dataItaliana } from './account.mjs';
import { formattaEuro } from './posta.mjs';
import { importoScontato } from './sconti-prezzo.mjs';

const P = 'email.risposta.';
const S = 'email.sconti.prezzo.';

/** Every `email.risposta.*` key the code reads. */
export const CHIAVI_RISPOSTA = [
  'oggetto.messaggio',
  'oggetto.richiesta',
  'oggetto.superata',
  'oggetto.commissione',
  'saluto',
  'quadro.accettata',
  'quadro.controproposta',
  'quadro.rifiutata',
  'quadro.pagata',
  'quadro.chiarimento',
  'quadro.domanda',
  'commissione.accettata',
  'commissione.controproposta',
  'commissione.rifiutata',
  'commissione.pagata',
  'limiti.uno',
  'limiti.piu',
  'pagamento',
  'pagamento.iban',
  'pagamento.paypal',
  'pagamento.totale',
  'pagamento.causale',
  'pagamento.causale_commissione',
  'pagato.profilo',
  'pagato.email',
  'consegna',
  'superata.uno',
  'superata.piu',
  'superata.dopo',
  'citazione',
  'rispondi',
  'sito',
  'profilo',
  'firma',
].map((k) => P + k).concat(['accettata', 'controproposta', 'rifiutata'].map((k) => `${S}${k}`));

const CITAZIONE_MAX = 1000;
const TIENE = new Set(['accettata', 'controproposta']);
const titoli = (esiti) => esiti.map((e) => `«${e.titolo}»`).join(', ');

function cita(testo) {
  const caratteri = Array.from(testo);
  const corto = caratteri.length > CITAZIONE_MAX ? `${caratteri.slice(0, CITAZIONE_MAX).join('').trimEnd()}…` : testo;
  return corto.split(/\r\n|\r|\n/).map((riga) => `> ${riga}`).join('\n');
}

/** Where to pay, from the copy file (D291), or null when a value is missing. */
export function datiPagamento(testi) {
  const [intestatario, iban, paypal] = ['intestatario', 'iban', 'paypal'].map((k) => testi[`email.pagamento.${k}`]);
  return intestatario && iban && paypal ? { intestatario, iban, paypal } : null;
}

/**
 * @param {{ tipo: string, testo?: string | null, importo_eur?: number | string | null,
 *   esiti?: { offerta: string, titolo: string, risposta?: string, importo_eur?: number | null, testo?: string | null }[] | null }} risposta a row of `risposte`
 * @param {{ nome: string, conAccount: boolean, data?: string, messaggio?: string | null, domande?: Record<string, string | null>,
 *   pagamento?: { intestatario: string, iban: string, paypal: string } | null, link?: string | null,
 *   sconti?: Record<string, ReturnType<typeof import('./sconti-prezzo.mjs').scontoLetto>> }} richiesta
 *   `data` and `messaggio`: the message a plain reply quotes; `domande`: offer id → the visitor's question;
 *   `sconti`: offer id → the discount on it (`scontoLetto`);
 *   `link`: the request in the buyer's profile, when they have an account
 * @param {Record<string, string>} testi
 * @returns {{ subject: string, text: string }}
 */
export function componiRisposta(risposta, richiesta, testi) {
  const tx = (chiave, valori) => componi(testi[P + chiave], valori);
  const { tipo, testo, esiti } = risposta;
  const blocchi = [tx('saluto', { nome: richiesta.nome })];
  const daPagare = []; // the paintings, or the commission, she said yes to or priced
  let oggetto = 'commissione';

  if (tipo === 'superata') {
    oggetto = 'superata';
    blocchi.push(tx(esiti.length === 1 ? 'superata.uno' : 'superata.piu', { titoli: titoli(esiti) }), tx('superata.dopo'));
  } else {
    if (testo) blocchi.push(testo);
    if (tipo === 'messaggio') oggetto = 'messaggio';
    if (tipo === 'richiesta') {
      oggetto = 'richiesta';
      for (const e of esiti) {
        const righe = [tx(`quadro.${e.risposta}`, { titolo: e.titolo, importo: formattaEuro(e.importo_eur) })];
        const sconto = richiesta.sconti?.[e.offerta];
        // Accepted, the amount is the price less the discount; otherwise only that it is counted, or still theirs.
        const parola = e.risposta === 'accettata' && !importoScontato(sconto, e.importo_eur) ? null : testi[`${S}${e.risposta}`];
        const riga = sconto && parola ? componi(parola, { percento: String(sconto.percento), prezzo: formattaEuro(sconto.prezzo_eur) }) : null;
        const no = e.risposta === 'rifiutata';
        if (riga && !no) righe.push(riga);
        const domanda = richiesta.domande?.[e.offerta];
        if (domanda && (e.testo || e.risposta === 'chiarimento')) righe.push(tx('quadro.domanda', { domanda }));
        if (e.testo) righe.push(e.testo);
        // After her reason, which explains the no and not the discount.
        if (riga && no) righe.push(riga);
        blocchi.push(righe.join('\n'));
      }
      daPagare.push(...esiti.filter((e) => TIENE.has(e.risposta)));
      if (daPagare.length > 0) blocchi.push(tx(daPagare.length === 1 ? 'limiti.uno' : 'limiti.piu', { titoli: titoli(daPagare) }));
    } else if (tipo !== 'messaggio') {
      blocchi.splice(1, 0, tx(`commissione.${tipo}`, { importo: formattaEuro(risposta.importo_eur) }));
      if (TIENE.has(tipo)) daPagare.push(risposta);
    }
  }

  if (daPagare.length > 0 && richiesta.pagamento) {
    const righe = [tx('pagamento'), tx('pagamento.iban', richiesta.pagamento), tx('pagamento.paypal', richiesta.pagamento)];
    if (daPagare.length > 1) righe.push(tx('pagamento.totale', { importo: formattaEuro(daPagare.reduce((somma, e) => somma + Number(e.importo_eur), 0)) }));
    righe.push(tipo === 'richiesta' ? tx('pagamento.causale', { titoli: titoli(daPagare) }) : tx('pagamento.causale_commissione'));
    blocchi.push(righe.join('\n'));
  }
  if (daPagare.length > 0) blocchi.push(richiesta.link ? tx('pagato.profilo', { link: richiesta.link }) : tx('pagato.email'), tx('consegna'));
  // Who has an account answers on the site, where the inbox sees it (D377); the others can only write back.
  if (!richiesta.conAccount) blocchi.push(...(daPagare.length > 0 ? [] : [tx('rispondi')]));
  else if (!richiesta.link) blocchi.push(tx('profilo'));
  else if (daPagare.length === 0) blocchi.push(tx('sito', { link: richiesta.link }));
  blocchi.push(tx('firma'));
  if (tipo === 'messaggio' && richiesta.messaggio) blocchi.push(`${tx('citazione', { data: dataItaliana(richiesta.data) })}\n${cita(richiesta.messaggio)}`);
  return { subject: tx(`oggetto.${oggetto}`), text: `${blocchi.join('\n\n')}\n` };
}
