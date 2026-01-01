// The states of a purchase offer and of a commission (0.7-T1, D247, D248), as the
// site reads them. The database owns the changes (`rispondi_richiesta` and
// `rispondi_commissione` in supabase/migrations/20261222030000_area_artista.sql);
// this file holds what a reader needs: which answers are possible, and what a
// stored row means at a given moment, because time alone writes nothing.

export const ORE_RISERVATA = 72;
export const GIORNI_PAGABILE = 14;

export const STATI_OFFERTA = ['inviata', 'accettata', 'controproposta', 'rifiutata', 'superata', 'scaduta', 'rinunciata', 'pagata'];
export const STATI_COMMISSIONE = ['inviata', 'accettata', 'controproposta', 'rifiutata', 'pagata'];

/** state → the answers Marina can give; the same for offers and commissions. */
export const RISPOSTE_POSSIBILI = {
  inviata: ['accettata', 'controproposta', 'rifiutata'],
  accettata: ['rifiutata', 'pagata'],
  controproposta: ['controproposta', 'rifiutata', 'pagata'],
  rifiutata: [],
  superata: [],
  scaduta: [],
  rinunciata: [],
  pagata: [],
};

const TENUTA = new Set(['accettata', 'controproposta']);
const dopo = (valore, ora) => Boolean(valore) && new Date(valore).getTime() > ora;

/** The offer's state now: an accepted or counteroffered one past its 14 days is `scaduta`. */
export function statoOfferta(offerta, ora) {
  return TENUTA.has(offerta.stato) && !dopo(offerta.pagabile_fino, ora) ? 'scaduta' : offerta.stato;
}

/** True while the offer keeps its painting off sale: within 72 hours of the answer (D216). */
export function riservata(offerta, ora) {
  return TENUTA.has(offerta.stato) && dopo(offerta.riservata_fino, ora);
}

/** The two ways to pay until the site has its own payments (D292). */
export const METODI_PAGAMENTO = ['iban', 'paypal'];

/** True while the buyer can say they have paid it: accepted or counteroffered, not said yet. */
export function daPagare(offerta, ora) {
  return TENUTA.has(statoOfferta(offerta, ora)) && !offerta.pagamento_il;
}

/** What the customer can say about Marina's yes or her price, from their request (D377). */
export const SCELTE_CLIENTE = ['accetta', 'rinuncia'];

/** True while Marina has to check a payment the buyer says they sent. */
export function pagamentoDaControllare(riga) {
  return TENUTA.has(riga.stato) && Boolean(riga.pagamento_il);
}

/** True while the visitor's question about this painting waits for an answer (D252). */
export function domandaAperta(offerta) {
  return Boolean(offerta.domanda) && !offerta.domanda_chiusa_il;
}

/** True while a guest profile must stay for it (D219): waiting for Marina, or still payable. */
export function offertaAperta(offerta, ora) {
  const stato = statoOfferta(offerta, ora);
  return stato === 'inviata' || TENUTA.has(stato);
}
