// The delivery address (0.8-T2, D343, ADR-016): when it is asked, how it is checked,
// and how it is written on a parcel. For the buyer's request page, the Worker and
// Marina's inbox. Pure: no DOM, no network. The database has the last word
// (`salva_indirizzo` in supabase/migrations/20261222190000_coinvolgimento.sql).
import { modoDaConsegna } from './spedizioni.mjs';

/** field → longest value; the order is the form's. */
export const CAMPI_INDIRIZZO = { destinatario: 100, via: 200, cap: 12, citta: 100, provincia: 50, paese: 2, telefono: 30, note: 300 };
const FACOLTATIVI = new Set(['telefono', 'note']);
const CAP = /^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/;
const TELEFONO = /^[+0-9][0-9 ./()-]{4,29}$/;

/** True while this painting, or commission, is accepted or paid and has not left (`da_consegnare`). */
function daConsegnare(cosa, ora) {
  const viva = cosa.stato === 'pagata' || (['accettata', 'controproposta'].includes(cosa.stato) && (cosa.pagabile_fino === undefined || new Date(cosa.pagabile_fino).getTime() > ora));
  return viva && !['spedita', 'consegnata'].includes(cosa.spedizioni?.stato);
}

/** How this thing travels: what Marina said, else what the visitor chose for a commission, else by carrier. */
export const modoDi = (cosa) => cosa.spedizioni?.modo ?? (cosa.consegna ? modoDaConsegna(cosa.consegna) : 'spedizione');

/** True while the buyer can write the address: something still has to leave, and by carrier. `cose`: offers, or one commission. */
export const chiedeIndirizzo = (cose, ora) => cose.some((c) => daConsegnare(c, ora) && modoDi(c) === 'spedizione');

/** True when this request takes an address in any country: a purchase (D390), or a commission that was for abroad (D343). */
export const ovunque = (tipo, riga) => tipo === 'acquisto' || riga?.consegna === 'estero';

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
 * Where the buyer lives, as sent with a purchase request (D390): the country and the town, and the
 * whole address when they started writing it. The parcel is for `name`.
 * @returns {{ luogo: { paese: string, citta: string, indirizzo: object | null } | null, campi: Record<string, 'manca' | 'sbagliato' | 'lungo'> }}
 */
export function controllaLuogo(dati = {}) {
  const { valori, campi } = controllaIndirizzo({ ...dati, destinatario: dati.name, telefono: null, note: null }, { estero: true });
  delete campi.destinatario; // the name has its own check
  const intero = Boolean(valori.via || valori.cap || valori.provincia);
  if (!intero) for (const campo of ['via', 'cap', 'provincia']) delete campi[campo];
  if (Object.keys(campi).length > 0) return { luogo: null, campi };
  return { luogo: { paese: valori.paese, citta: valori.citta, indirizzo: intero ? valori : null }, campi };
}

/**
 * What the buyer typed, trimmed, with the word of each wrong field. `estero`: any
 * country, see `ovunque`; otherwise the address is in Italy.
 * @returns {{ valori: Record<string, string | null>, campi: Record<string, 'manca' | 'sbagliato' | 'lungo'> }}
 */
export function controllaIndirizzo(dati, { estero = false } = {}) {
  const valori = {};
  const campi = {};
  for (const [campo, max] of Object.entries(CAMPI_INDIRIZZO)) {
    const grezzo = dati?.[campo];
    const valore = typeof grezzo === 'string' ? grezzo.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() : '';
    valori[campo] = valore || null;
    if (valore.length > max) campi[campo] = 'lungo';
    else if (!valore && !FACOLTATIVI.has(campo)) campi[campo] = 'manca';
  }
  valori.paese ??= estero ? null : 'IT';
  if (valori.paese) {
    delete campi.paese;
    if (!/^[A-Z]{2}$/.test(valori.paese) || (!estero && valori.paese !== 'IT')) campi.paese = 'sbagliato';
  }
  const italia = valori.paese === 'IT';
  // Abroad not every address has them: no region in France, no postcode in Hong Kong.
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

const PAESI = `AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`;
/** [code, Italian name] of every country, by name. */
export const elencoPaesi = () => PAESI.split(' ').map((p) => [p, nomePaese(p)]).sort((a, b) => a[1].localeCompare(b[1], 'it'));
