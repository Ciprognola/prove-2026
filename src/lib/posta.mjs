// Pure rules of Marina's inbox (0.7-T2, D247, D248, D252, ADR-015): which answers a
// request allows, how an answer is checked, and how amounts and moments are
// written. Used by the inbox page, by the Worker and by the visitor's profile.
// No DOM, no network. The database has the last word on every answer.
import { formattaImporto } from './prezzo.mjs';
import { RISPOSTE_POSSIBILI, domandaAperta, pagamentoDaControllare, riservata, statoOfferta } from './offerte.mjs';
import { controllaConsegna } from './spedizioni.mjs';

/** The kinds of request, in the words of GET /api/account/richieste. */
export const TIPI = ['messaggio', 'acquisto', 'commissione'];

export const TESTO_MAX = 4000;
export const TESTO_QUADRO_MAX = 2000;
/** What the customer writes from their request (D377). */
export const TESTO_CLIENTE_MAX = 2000;
/** A whole email she writes herself: the newsletter. */
export const OGGETTO_MAX = 200;
export const CORPO_MAX = 12_000;
export const IMPORTO_MAX = 99_999_999;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const uuidValido = (valore) => typeof valore === 'string' && UUID.test(valore);

/** "1.250 €", "150,50 €": the cents only when there are some. Null when there is no amount. */
export function formattaEuro(valore) {
  if (valore === null || valore === undefined || valore === '') return null;
  const centesimi = Math.round(Number(valore) * 100);
  if (!Number.isFinite(centesimi)) return null;
  const resto = centesimi % 100;
  return `${formattaImporto(Math.trunc(centesimi / 100))}${resto ? `,${String(resto).padStart(2, '0')}` : ''} €`;
}

/**
 * An amount as an Italian types it: "1.250", "1250,50", "150.5", "300 €". Null when it is not one.
 * A dot followed by groups of three digits separates thousands; otherwise it is a decimal point.
 */
export function leggiImporto(testo) {
  let t = String(testo ?? '').replace(/[\s€]/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) t = t.replaceAll('.', '');
  t = t.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return importoValido(Number(t)) ? Number(t) : null;
}

export const importoValido = (n) => typeof n === 'number' && n >= 0.01 && n <= IMPORTO_MAX;

const GIORNO = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' });
const ORA = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

/** "giovedì 24 dicembre alle 05:10", in Italy's time; '' for no date. */
export function momento(valore) {
  const d = new Date(valore ?? NaN);
  return Number.isFinite(d.getTime()) ? `${GIORNO.format(d)} alle ${ORA.format(d)}` : '';
}

const GIORNO_BREVE = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' });

/** The time for today, the day for the rest ("5 gen"), in Italy's time: the short date of a list. */
export function momentoBreve(valore, ora) {
  const d = new Date(valore ?? NaN);
  if (!Number.isFinite(d.getTime())) return '';
  return giornoItaliano(d) === giornoItaliano(ora) ? ORA.format(d) : GIORNO_BREVE.format(d);
}

/** The day in Italy as `YYYY-MM-DD`, for `venduto_il`. */
export const giornoItaliano = (ora) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ora));

/**
 * How another person's offer limits this painting now (D216):
 *   `venduto`   sold to someone else
 *   `riservato` reserved to someone else until `fino`: no accept or counteroffer
 *   `pagabile`  someone else can still pay until `fino`: accepting takes it from them
 * or null. `inAttesa`: how many other people wait for an answer on it.
 */
export function altrePersone(offerte, ora) {
  const inAttesa = offerte.filter((o) => o.stato === 'inviata').length;
  const pagata = offerte.find((o) => o.stato === 'pagata');
  if (pagata) return { vincolo: 'venduto', fino: null, inAttesa };
  const tenuta = offerte.find((o) => ['accettata', 'controproposta'].includes(statoOfferta(o, ora)));
  if (!tenuta) return { vincolo: null, fino: null, inAttesa };
  return riservata(tenuta, ora)
    ? { vincolo: 'riservato', fino: tenuta.riservata_fino, richiesta: tenuta.richiesta_id, inAttesa }
    : { vincolo: 'pagabile', fino: tenuta.pagabile_fino, richiesta: tenuta.richiesta_id, inAttesa };
}

/** The answers Marina can give for one painting now; `chiarimento` only answers its question (D252). */
export function sceltePerOfferta(offerta, ora) {
  const vincolo = offerta.altre?.vincolo;
  const scelte = (RISPOSTE_POSSIBILI[statoOfferta(offerta, ora)] ?? []).filter((scelta) => {
    if (scelta === 'accettata' && !offerta.offerta_eur) return false;
    if (scelta === 'accettata' || scelta === 'controproposta') return vincolo !== 'venduto' && vincolo !== 'riservato';
    return true;
  });
  return domandaAperta(offerta) ? [...scelte, 'chiarimento'] : scelte;
}

/** True while a payment she confirmed can be taken back: nothing has left yet (D398). `passo`: the shipment's step. */
export const annullabile = ({ stato, passo }) => stato === 'pagata' && (!passo || passo === 'preparazione');

/**
 * Where a request stands in the inbox: `nuova`, `aggiornata` (new again before
 * she opened it, D251), `da-rispondere`, `da-completare` (answered, but a painting
 * waits for a decision, a question for an answer or a payment for her check),
 * `risposta`, `archiviata`.
 */
export function statoVoce(riga) {
  if (riga.status === 'archived') return 'archiviata';
  if (riga.status === 'new') return riga.aggiornata_il ? 'aggiornata' : 'nuova';
  if (riga.status === 'read') return 'da-rispondere';
  return pagamentoDaControllare(riga) || (riga.offerte ?? []).some((o) => o.stato === 'inviata' || domandaAperta(o) || pagamentoDaControllare(o)) ? 'da-completare' : 'risposta';
}

/** "Va bene, pago più avanti" and nothing else: it says that they will pay, so there is nothing to answer. */
export const soloSi = (scritto) => scritto.scelta === 'accetta' && !scritto.testo;

/** What asks nothing of her: a plain yes, or a "rinuncio" that has already freed the paintings (D486). `offerte`: those of the purchase. */
export const senzaRisposta = (scritto, offerte) => soloSi(scritto) || (scritto.scelta === 'rinuncia' && !scritto.testo && (offerte ?? []).some((o) => o.stato === 'rinunciata'));

/** True while the last word is the customer's: they wrote after her last answer (D377), and she has not said that it needs none (D412). */
export function haScritto(riga) {
  const ultima = (righe) => Math.max(0, ...(righe ?? []).map((r) => new Date(r.creato_il).getTime()));
  return ultima((riga.scritti ?? []).filter((s) => !senzaRisposta(s, riga.offerte))) > Math.max(ultima((riga.inviate ?? []).filter((r) => r.tipo !== 'superata')), new Date(riga.conversazioni?.gestita_il ?? 0).getTime());
}

/** An email she wrote: both parts, one line for the subject. */
export function emailSbagliata(email) {
  if (!email || typeof email.oggetto !== 'string' || typeof email.corpo !== 'string') return 'risposta';
  if (!email.oggetto.trim() || !email.corpo.trim()) return 'email_vuota';
  if (/[\r\n]/.test(email.oggetto)) return 'risposta';
  return email.oggetto.length > OGGETTO_MAX || email.corpo.length > CORPO_MAX ? 'lungo' : null;
}

const RISPOSTE_QUADRO = ['accettata', 'controproposta', 'rifiutata', 'pagata', 'chiarimento'];
/** The answers that give a price, and so say how it is delivered too (D401). */
export const conConsegna = (risposta) => risposta === 'accettata' || risposta === 'controproposta';
const SCONTI = [5, 10, 15];

const RISPOSTE_COMMISSIONE = ['accettata', 'controproposta', 'rifiutata', 'pagata'];

/**
 * Checks an answer before it is sent, in the browser and again in the Worker.
 * @param {{ id?: string, tipo?: string, richiesta?: string, testo?: string | null, risposta?: string | null, importo_eur?: number | null,
 *   consegna?: { modo: string, spedizione_eur: number } | null,
 *   esiti?: { offerta: string, risposta: string, importo_eur?: number | null, sconto?: number | null, testo?: string | null }[] }} dati
 *   `consegna`: asked for with a price, and only then; `sconto`: the percent she raises the discount to (D402)
 * @returns {{ errore: null | 'risposta' | 'testo' | 'importo' | 'lungo' | 'vuota' | 'consegna' | 'costo', offerta?: string }} `offerta`: the painting it concerns
 */
export function controllaRisposta(dati) {
  const { id, tipo, richiesta, risposta = null, esiti = [] } = dati;
  if (!uuidValido(id) || !uuidValido(richiesta) || !TIPI.includes(tipo) || !Array.isArray(esiti) || esiti.length > 20) return { errore: 'risposta' };
  if ((dati.testo ?? null) !== null && typeof dati.testo !== 'string') return { errore: 'risposta' };
  const testo = (dati.testo ?? '').trim();
  if (testo.length > TESTO_MAX) return { errore: 'lungo' };
  if (tipo !== 'acquisto' && esiti.length > 0) return { errore: 'risposta' };
  if (tipo !== 'commissione' && risposta !== null) return { errore: 'risposta' };

  const viste = new Set();
  for (const e of esiti) {
    if (!e || !uuidValido(e.offerta) || viste.has(e.offerta) || !RISPOSTE_QUADRO.includes(e.risposta)) return { errore: 'risposta' };
    if ((e.testo ?? null) !== null && typeof e.testo !== 'string') return { errore: 'risposta' };
    viste.add(e.offerta);
    const parole = (e.testo ?? '').trim();
    if (parole.length > TESTO_QUADRO_MAX) return { errore: 'lungo', offerta: e.offerta };
    if (e.risposta === 'controproposta' && !importoValido(e.importo_eur)) return { errore: 'importo', offerta: e.offerta };
    if ((e.sconto ?? null) !== null && !(e.risposta === 'accettata' && SCONTI.includes(e.sconto))) return { errore: 'risposta' };
    if (['rifiutata', 'chiarimento'].includes(e.risposta) && !parole && !testo) return { errore: 'testo', offerta: e.offerta };
  }
  if (risposta !== null) {
    if (!RISPOSTE_COMMISSIONE.includes(risposta)) return { errore: 'risposta' };
    if (risposta === 'controproposta' && !importoValido(dati.importo_eur)) return { errore: 'importo' };
    if (risposta === 'rifiutata' && !testo) return { errore: 'testo' };
  } else if (esiti.length === 0 && !testo) {
    return { errore: 'vuota' };
  }
  if (conConsegna(risposta) || esiti.some((e) => conConsegna(e.risposta))) {
    const sbaglio = controllaConsegna(dati.consegna);
    if (sbaglio) return { errore: sbaglio };
  } else if ((dati.consegna ?? null) !== null) {
    return { errore: 'risposta' };
  }
  return { errore: null };
}
