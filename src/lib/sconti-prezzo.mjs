// The discounts an offer carries (0.9-T3, D355, ADR-018), as the profile, the inbox
// and the emails show them. The amounts are the stored ones: nothing is worked out
// again here. No DOM, no network.

/** What to read of an offer's discounts, inside a select of `offerte`. */
export const CAMPI_SCONTO = 'sconti_offerta(tipi,percento,prezzo_eur,sconto_eur)';

const centesimi = (n) => Math.round(Number(n) * 100);

/**
 * @param {{ tipi: string[], percento: number, prezzo_eur: number | string, sconto_eur: number | string } | null | undefined} riga a row of `sconti_offerta`
 * @returns {{ tipi: string[], percento: number, prezzo_eur: number, sconto_eur: number, totale_eur: number } | null}
 */
export function scontoLetto(riga) {
  if (!riga) return null;
  const [prezzo, sconto] = [centesimi(riga.prezzo_eur), centesimi(riga.sconto_eur)];
  return { tipi: riga.tipi, percento: riga.percento, prezzo_eur: prezzo / 100, sconto_eur: sconto / 100, totale_eur: (prezzo - sconto) / 100 };
}

/** True when `importo` is the price less the discount; a counteroffer is an amount of its own, which includes it (D243). */
export const importoScontato = (sconto, importo) => Boolean(sconto) && centesimi(importo) === centesimi(sconto.totale_eur);
