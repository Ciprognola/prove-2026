// The delivery address (0.8-T2, D343, ADR-016): how it is checked, how it is written on a
// parcel, and until when it is needed. It comes with the offer, whole (0.9.1-T10, D400).
// For the cart, "Dimmi il tuo quadro", the buyer's request page, the Worker and
// Marina's inbox. Pure: no DOM, no network. The database has the last word
// (supabase/migrations/20261229100000_spedizione.sql).
import { modoDaConsegna } from './spedizioni.mjs';

/** field → longest value; the order is the form's. */
export const CAMPI_INDIRIZZO = { destinatario: 100, via: 200, cap: 12, citta: 100, provincia: 50, paese: 2, telefono: 30, note: 300 };
const FACOLTATIVI = new Set(['telefono', 'note']);
const CAP = /^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/;
const TELEFONO = /^[+0-9][0-9 ./()-]{4,29}$/;

/** How this thing travels: what Marina said with a step, else in her answer (D401), else what the visitor asked for with a commission, else by carrier. */
export const modoDi = (cosa) => cosa.spedizioni?.modo ?? cosa.consegna_modo ?? (cosa.consegna ? modoDaConsegna(cosa.consegna) : 'spedizione');

/** True while the address is still needed: something waits for her answer, or for its delivery. `cose`: offers, or one commission. As `salva_indirizzo`. */
export const serveIndirizzo = (cose, ora) =>
  cose.some((c) => {
    if (c.stato === 'inviata') return true;
    const viva = c.stato === 'pagata' || (['accettata', 'controproposta'].includes(c.stato) && (c.pagabile_fino === undefined || new Date(c.pagabile_fino).getTime() > ora));
    return viva && !['spedita', 'consegnata'].includes(c.spedizioni?.stato);
  });

/**
 * Where the buyer said they live when they asked (D390): `{ paese, citta }`, or null when it is not known.
 * For a commission in Italy, the town of its CAP, and the CAP. `riga`: `{ paese, citta }` and, for a commission, `consegna`, `comune` and `cap`.
 */
export function luogoDi({ paese, citta, consegna, comune, cap } = {}) {
  if (paese && citta) return { paese, citta };
  return consegna && consegna !== 'estero' && comune ? { paese: 'IT', citta: comune, ...(cap ? { cap } : {}) } : null;
}

/** "Monaco di Baviera, Germania". */
export const testoLuogo = ({ paese, citta }) => `${citta}, ${nomePaese(paese)}`;

/**
 * Where the buyer lives, as sent with an offer (D390, D400): the whole address; the parcel is for `name`.
 * `facoltativo`: a request kept by a browser from before D400 may have the country and the town only.
 * @returns {{ luogo: { paese: string, citta: string, indirizzo: object | null } | null, campi: Record<string, 'manca' | 'sbagliato' | 'lungo'> }}
 */
export function controllaLuogo(dati = {}, { facoltativo = false } = {}) {
  const { valori, campi } = controllaIndirizzo({ ...dati, destinatario: dati.name });
  delete campi.destinatario; // the name has its own check
  const intero = !facoltativo || Boolean(valori.via || valori.cap || valori.provincia);
  if (!intero) for (const campo of ['via', 'cap', 'provincia']) delete campi[campo];
  if (Object.keys(campi).length > 0) return { luogo: null, campi };
  return { luogo: { paese: valori.paese, citta: valori.citta, indirizzo: intero ? valori : null }, campi };
}

/**
 * What the buyer typed, trimmed, with the word of each wrong field.
 * @returns {{ valori: Record<string, string | null>, campi: Record<string, 'manca' | 'sbagliato' | 'lungo'> }}
 */
export function controllaIndirizzo(dati) {
  const valori = {};
  const campi = {};
  for (const [campo, max] of Object.entries(CAMPI_INDIRIZZO)) {
    const grezzo = dati?.[campo];
    const valore = typeof grezzo === 'string' ? grezzo.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : '';
    valori[campo] = valore || null;
    if (valore.length > max) campi[campo] = 'lungo';
    else if (!valore && !FACOLTATIVI.has(campo)) campi[campo] = 'manca';
  }
  if (valori.paese && !spedisceIn(valori.paese)) campi.paese = 'sbagliato';
  const italia = valori.paese === 'IT';
  // Abroad not every address has them: no region in France.
  if (valori.paese && !italia) for (const campo of ['cap', 'provincia']) if (campi[campo] === 'manca') delete campi[campo];
  if (valori.cap && !campi.cap && !(italia ? /^[0-9]{5}$/ : CAP).test(valori.cap)) campi.cap = 'sbagliato';
  if (valori.telefono && !campi.telefono && !TELEFONO.test(valori.telefono)) campi.telefono = 'sbagliato';
  return { valori, campi };
}

/** "Francia" for "FR". */
export function nomePaese(paese) {
  return new Intl.DisplayNames('it', { type: 'region' }).of(paese) ?? paese;
}

/** The address as it goes on a parcel, one line each; the country only when it is not Italy. */
export function righeIndirizzo({ destinatario, via, cap, citta, provincia, paese }) {
  return [destinatario, via, `${cap ? `${cap} ` : ''}${citta}${provincia ? ` (${provincia})` : ''}`, ...(paese === 'IT' ? [] : [nomePaese(paese)])];
}

/**
 * Where Marina ships (PO, 0.9.1-T10, D400): Europe only, for now. Russia and Belarus are
 * left out, because parcels do not get through. Each has its zone in src/data/spedizione-costi.json.
 */
export const PAESI = 'AD AL AT AX BA BE BG CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK'.split(' ');
export const spedisceIn = (paese) => PAESI.includes(paese);
/** [code, Italian name] of each, by name. */
export const elencoPaesi = () => PAESI.map((p) => [p, nomePaese(p)]).sort((a, b) => a[1].localeCompare(b[1], 'it'));
