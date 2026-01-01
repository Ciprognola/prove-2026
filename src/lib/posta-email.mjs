// The email a visitor gets for each answer (0.7-T2, D247, D248; short since 0.9.1-T8, D396):
// pure, plain text, Italian. Nobody edits it: the Worker writes it when it leaves
// (src/worker/email-risposte.mjs), from stored values alone, so sending one again
// gives the same text, as the provider's idempotency key requires.
//
// Who has an account reads what changed and one button to their request: her words,
// how to pay and until when are there. Who has none can read them only here.
import { componi, dataItaliana } from './account.mjs';
import { formattaEuro } from './posta.mjs';
import { importoScontato } from './sconti-prezzo.mjs';
import { somma } from './spedizioni.mjs';

const P = 'email.risposta.';
const S = 'email.sconti.prezzo.';

/** Every `email.risposta.*` key the code reads. */
export const CHIAVI_RISPOSTA = [
  'oggetto.messaggio',
  'oggetto.richiesta',
  'oggetto.superata',
  'oggetto.commissione',
  'oggetto.pagata',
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
  'pagato.email',
  'consegna',
  'spedizione.costo',
  'spedizione.compresa',
  'spedizione.ritiro',
  'spedizione.mano',
  'numero',
  'superata.uno',
  'superata.piu',
  'superata.dopo',
  'breve.messaggio',
  'breve.chiarimento',
  'breve.parole',
  'breve.rinuncia',
  'breve.rinuncia_commissione',
  'breve.leggi',
  'breve.paga',
  'breve.paga_commissione',
  'breve.consegna',
  'annullato',
  'citazione',
  'rispondi',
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

/** Her decisions, one line each: the paintings by name, or the commission. */
const righeEsito = (risposta, tx) =>
  risposta.tipo === 'richiesta'
    ? risposta.esiti.map((e) => tx(e.risposta === 'chiarimento' ? 'breve.chiarimento' : `quadro.${e.risposta}`, { titolo: e.titolo, importo: formattaEuro(e.importo_eur) }))
    : [tx(risposta.tipo === 'messaggio' ? 'breve.messaggio' : `commissione.${risposta.tipo}`, { importo: formattaEuro(risposta.importo_eur) })];

/** The amounts she gave with this answer: what is to be paid, without the shipping. */
const prezziDi = ({ tipo, esiti, importo_eur }) => (tipo === 'richiesta' ? esiti.filter((e) => TIENE.has(e.risposta)).map((e) => e.importo_eur) : TIENE.has(tipo) ? [importo_eur] : []);

/** How it is delivered and what that adds (D401), as said with the answer; null on one from before. */
function rigaConsegna(risposta, tx) {
  const { modo, spedizione_eur: costo } = risposta.consegna ?? {};
  if (!modo) return null;
  if (modo !== 'spedizione') return tx(`spedizione.${modo}`);
  return Number(costo) > 0 ? tx('spedizione.costo', { costo: formattaEuro(costo), totale: formattaEuro(somma([...prezziDi(risposta), costo])) }) : tx('spedizione.compresa');
}

/** What she decided, in one word per painting: `messaggio` when she only wrote. */
const scelteDi = ({ tipo, esiti }) => (tipo === 'richiesta' ? esiti.map((e) => e.risposta) : [tipo]);

function oggettoDi(risposta) {
  const scelte = scelteDi(risposta);
  if (risposta.tipo === 'superata' || risposta.tipo === 'messaggio') return risposta.tipo;
  if (scelte.every((s) => s === 'pagata')) return 'pagata';
  return risposta.tipo === 'richiesta' ? 'richiesta' : 'commissione';
}

/** For who has an account: what changed, and the button. */
function breve(risposta, { link, linkMessaggio, rinuncia }, tx) {
  const scelte = scelteDi(risposta);
  // They gave up and she closed it: not a no of hers.
  if (rinuncia && scelte.every((s) => s === 'rifiutata')) {
    return [risposta.tipo === 'richiesta' ? tx('breve.rinuncia', { titoli: titoli(risposta.esiti) }) : tx('breve.rinuncia_commissione'), tx('breve.leggi', { link })];
  }
  const parole = risposta.testo || (risposta.esiti ?? []).some((e) => e.testo);
  // A message, or an answer to a question, is already "her words".
  const soloParole = scelte.every((s) => ['messaggio', 'chiarimento'].includes(s));
  const poi = scelte.some((s) => TIENE.has(s)) ? (risposta.tipo === 'richiesta' ? 'paga' : 'paga_commissione') : scelte.includes('pagata') ? 'consegna' : 'leggi';
  const consegna = rigaConsegna(risposta, tx);
  return [[...righeEsito(risposta, tx), ...(consegna ? [consegna] : []), ...(parole && !soloParole ? [tx('breve.parole', { link: linkMessaggio ?? link })] : [])].join('\n'), tx(`breve.${poi}`, { link: soloParole ? (linkMessaggio ?? link) : link })];
}

/** For who has none: everything, because the site cannot show it to them. */
function intera(risposta, richiesta, testi, tx) {
  const { tipo, testo, esiti } = risposta;
  const blocchi = [];
  const daPagare = []; // the paintings, or the commission, she said yes to or priced
  if (tipo === 'richiesta') {
    if (testo) blocchi.push(testo);
    for (const e of esiti) {
      const righe = [tx(`quadro.${e.risposta}`, { titolo: e.titolo, importo: formattaEuro(e.importo_eur) })];
      const sconto = richiesta.sconti?.[e.offerta];
      // Accepted, the amount is the price less the discount; otherwise only that it is counted, or still theirs.
      const parola = e.risposta === 'accettata' && !importoScontato(sconto, e.importo_eur) ? null : testi[`${S}${e.risposta}`];
      // Of a discount she raised, only the buyer's own part goes back to them.
      const percento = e.risposta === 'rifiutata' ? sconto?.percento - (sconto?.regalo ?? 0) : sconto?.percento;
      const riga = percento > 0 && parola ? componi(parola, { percento: String(percento), prezzo: formattaEuro(sconto.prezzo_eur) }) : null;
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
  } else {
    if (tipo !== 'messaggio') blocchi.push(tx(`commissione.${tipo}`, { importo: formattaEuro(risposta.importo_eur) }));
    if (testo) blocchi.push(testo);
    if (TIENE.has(tipo)) daPagare.push(risposta);
  }

  const consegna = rigaConsegna(risposta, tx);
  if (consegna) blocchi.push(consegna);

  if (daPagare.length > 0 && richiesta.pagamento) {
    const righe = [tx('pagamento'), tx('pagamento.iban', richiesta.pagamento), tx('pagamento.paypal', richiesta.pagamento)];
    // With a shipping cost the total is said with it.
    if (daPagare.length > 1 && !(Number(risposta.consegna?.spedizione_eur) > 0)) righe.push(tx('pagamento.totale', { importo: formattaEuro(somma(prezziDi(risposta))) }));
    righe.push(tx('pagamento.causale', { numero: richiesta.numero }));
    blocchi.push(righe.join('\n'));
  }
  return daPagare.length > 0 ? [...blocchi, tx('pagato.email'), tx('consegna')] : [...blocchi, tx('rispondi')];
}

/**
 * @param {{ tipo: string, testo?: string | null, importo_eur?: number | string | null, consegna?: { modo: string, spedizione_eur: number } | null,
 *   esiti?: { offerta: string, titolo: string, risposta?: string, importo_eur?: number | null, testo?: string | null }[] | null }} risposta a row of `risposte`
 * @param {{ nome: string, numero?: string | null, link?: string | null, linkMessaggio?: string | null, rinuncia?: boolean, sito: string, data?: string, messaggio?: string | null, domande?: Record<string, string | null>,
 *   pagamento?: { intestatario: string, iban: string, paypal: string } | null,
 *   sconti?: Record<string, ReturnType<typeof import('./sconti-prezzo.mjs').scontoLetto>> }} richiesta
 *   `numero`: the order number, of an offer; `link`: the request in the buyer's profile, null without an account; `linkMessaggio`: the same, open at her words; `rinuncia`: the buyer's last
 *   word before it was that they give up; the rest is only for who has no account.
 *   `data` and `messaggio`: the message a plain reply quotes; `domande`: offer id → the visitor's question;
 *   `sconti`: offer id → the discount on it (`scontoLetto`)
 * @param {Record<string, string>} testi
 * @returns {{ subject: string, text: string }}
 */
export function componiRisposta(risposta, richiesta, testi) {
  const tx = (chiave, valori) => componi(testi[P + chiave], valori);
  const corpo =
    risposta.tipo === 'superata'
      ? [tx(risposta.esiti.length === 1 ? 'superata.uno' : 'superata.piu', { titoli: titoli(risposta.esiti) }), tx('superata.dopo', { link: `${richiesta.sito}/in-vendita/` })]
      : richiesta.link
        ? breve(risposta, richiesta, tx)
        : intera(risposta, richiesta, testi, tx);
  const blocchi = [tx('saluto', { nome: richiesta.nome }), ...corpo, ...(richiesta.numero ? [tx('numero', { numero: richiesta.numero })] : []), tx('firma')];
  if (risposta.tipo === 'messaggio' && !richiesta.link && richiesta.messaggio) blocchi.push(`${tx('citazione', { data: dataItaliana(richiesta.data) })}\n${cita(richiesta.messaggio)}`);
  return { subject: tx(`oggetto.${oggettoDi(risposta)}`), text: `${blocchi.join('\n\n')}\n` };
}
