// The steps of a shipment (0.8-T1, D294, ADR-016), for Marina's inbox, the Worker
// and the buyer's request page. Pure: no DOM, no network. The database has the last
// word (`aggiorna_spedizione` in supabase/migrations/20261222190000_coinvolgimento.sql).

/** How it reaches the buyer → its steps, in order. No row yet: nothing said after the payment. */
export const PASSI = {
  spedizione: ['preparazione', 'spedita', 'consegnata'],
  ritiro: ['preparazione', 'pronta', 'consegnata'],
  mano: ['preparazione', 'pronta', 'consegnata'],
};
export const MODI = Object.keys(PASSI);
/** A commission is painted first (0.9.5-T6, D512): "Lo sto dipingendo", then the steps of any other delivery. */
export const passiDi = (modo, tipo) => (tipo === 'commissione' ? ['pittura', ...PASSI[modo]] : PASSI[modo]);
/** True while it is still with her: nothing to follow, and the payment can be taken back. No step yet counts too. */
export const ancoraDaLei = (stato) => !stato || stato === 'pittura' || stato === 'preparazione';

/**
 * The carriers Marina picks from (D313): `corriere` holds the id. `pagina` opens the parcel on the
 * carrier's own site; each address was checked there. Any other carrier is the
 * name she types, with the https link she pastes.
 */
export const CORRIERI = [
  { id: 'poste', nome: 'Poste Italiane', pagina: (codice) => `https://www.poste.it/cerca/index.html#/risultati-spedizioni/${codice}` },
  { id: 'brt', nome: 'BRT', pagina: (codice) => `https://services.brt.it/it/tracking?OP=N&CD=${codice}` },
];
const corriereNoto = (corriere) => CORRIERI.find((c) => c.id === corriere);
/** The name to show: a known carrier's, or the one she typed. */
export const nomeCorriere = (corriere) => corriereNoto(corriere)?.nome ?? corriere;

/** Where the buyer follows the parcel: the known carrier's page for this code, else the link she pasted, else null. */
export function paginaCorriere({ corriere, codice, link }) {
  const noto = corriereNoto(corriere);
  if (noto && codice) return noto.pagina(encodeURIComponent(codice.replaceAll(' ', '')));
  return linkValido(link);
}

export const CORRIERE_MAX = 60;
const CODICE = /^[A-Za-z0-9][A-Za-z0-9 ./-]{0,59}$/;

const centesimi = (n) => Math.round(Number(n) * 100);
/** The most the shipping can cost, as in the database. */
export const COSTO_MAX = 9999.99;
/** What the buyer pays: the price agreed and the shipping (D401); null while there is no price. */
export const totaleDi = ({ importo_eur, spedizione_eur }) => (importo_eur === null || importo_eur === undefined ? null : (centesimi(importo_eur) + centesimi(spedizione_eur ?? 0)) / 100);
/** The sum of some amounts, to the cent. */
export const somma = (importi) => importi.reduce((tot, n) => tot + centesimi(n ?? 0), 0) / 100;

/** How she delivers and what the buyer pays for it, checked in the browser and again in the Worker (D401). @returns {null | 'consegna' | 'costo'} */
export function controllaConsegna(consegna) {
  if (!consegna || !MODI.includes(consegna.modo)) return 'consegna';
  const costo = consegna.spedizione_eur;
  if (typeof costo !== 'number' || !(costo >= 0) || costo > COSTO_MAX) return 'costo';
  return consegna.modo !== 'spedizione' && costo !== 0 ? 'consegna' : null;
}

/** The way to start from for a commission: what the visitor chose in Q8 (`commission_requests.consegna`). */
export function modoDaConsegna(consegna) {
  if (consegna === 'ritiro') return 'ritiro';
  return consegna === 'mano' || consegna === 'mano-straordinaria' ? 'mano' : 'spedizione';
}

/** An https address that can be a link, or null. */
export function linkValido(valore) {
  if (typeof valore !== 'string' || valore.length > 500 || /[\s"<>]/.test(valore) || !valore.startsWith('https://')) return null;
  return URL.canParse(valore) ? valore : null;
}

/**
 * Checks an update before it is sent, in the browser and again in the Worker.
 * @param {{ tipo?: string, modo?: string, stato?: string, corriere?: string | null, codice?: string | null, link?: string | null }} dati
 * @returns {null | 'modo' | 'stato' | 'corriere' | 'codice' | 'link'} the first wrong field
 */
export function controllaSpedizione({ tipo, modo, stato, corriere = null, codice = null, link = null }) {
  if (!MODI.includes(modo)) return 'modo';
  if (!passiDi(modo, tipo).includes(stato)) return 'stato';
  const spedita = modo === 'spedizione';
  if (corriere !== null && (!spedita || typeof corriere !== 'string' || !corriere.trim() || corriere.trim().length > CORRIERE_MAX)) return 'corriere';
  if (codice !== null && (!spedita || typeof codice !== 'string' || !CODICE.test(codice.trim()))) return 'codice';
  if (link !== null && (!spedita || !linkValido(link))) return 'link';
  return null;
}

/**
 * The steps to draw: each with the moment it was last reached, or null.
 * A step after the present one is not reached, even if it was set by mistake before.
 * @param {{ modo: string, stato: string }} spedizione
 * @param {{ stato: string, creato_il: string }[]} eventi in any order
 * @param {string} [tipo] of the request: a commission has one step more
 */
export function passiSpedizione({ modo, stato }, eventi = [], tipo = 'acquisto') {
  const passi = passiDi(modo, tipo);
  const ora = passi.indexOf(stato);
  return passi.map((passo, i) => ({
    stato: passo,
    fatto: i <= ora,
    attuale: i === ora,
    il: i <= ora ? eventi.filter((e) => e.stato === passo).reduce((ultimo, e) => (!ultimo || new Date(e.creato_il) > new Date(ultimo) ? e.creato_il : ultimo), null) : null,
  }));
}

/** One row embedded by PostgREST in what was sold, or null: only what a reader needs, the events oldest first. */
export function spedizioneLetta(riga) {
  if (!riga) return null;
  const { modo, stato, corriere = null, codice = null, link = null, eventi = [] } = riga;
  return { modo, stato, corriere, codice, link, eventi: eventi.map((e) => ({ stato: e.stato, creato_il: e.creato_il })).sort((a, b) => new Date(a.creato_il).getTime() - new Date(b.creato_il).getTime()) };
}
/** What to select for it, inside `offerte(…)` or beside a commission's fields. */
export const CAMPI_SPEDIZIONE = 'spedizioni(modo,stato,corriere,codice,link,eventi:spedizioni_eventi(stato,creato_il))';
