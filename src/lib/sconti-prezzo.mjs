// The discounts an offer carries (0.9-T3, D355, ADR-018), as the profile, the inbox
// and the emails show them. The amounts are the stored ones: nothing is worked out
// again here. No DOM, no network.

/** What to read of an offer's discounts, inside a select of `offerte`. */
export const CAMPI_SCONTO = 'sconti_offerta(tipi,percento,regalo,prezzo_eur,sconto_eur)';

const centesimi = (n) => Math.round(Number(n) * 100);

/**
 * @param {{ tipi: string[], percento: number, regalo?: number, prezzo_eur: number | string, sconto_eur: number | string } | null | undefined} riga a row of `sconti_offerta`
 * @returns {{ tipi: string[], percento: number, regalo: number, prezzo_eur: number, sconto_eur: number, totale_eur: number } | null}
 *   `regalo`: how many of the `percento` are Marina's gift (D402)
 */
export function scontoLetto(riga) {
  if (!riga) return null;
  const [prezzo, sconto] = [centesimi(riga.prezzo_eur), centesimi(riga.sconto_eur)];
  return { tipi: riga.tipi, percento: riga.percento, regalo: riga.regalo ?? 0, prezzo_eur: prezzo / 100, sconto_eur: sconto / 100, totale_eur: (prezzo - sconto) / 100 };
}

/** True when `importo` is the price less the discount; a counteroffer is an amount of its own, which includes it (D243). */
export const importoScontato = (sconto, importo) => Boolean(sconto) && centesimi(importo) === centesimi(sconto.totale_eur);

/** The most a painting can have off, the buyer's own and hers together (D354, D402). */
export const SCONTO_MASSIMO = 15;
const PASSO = 5;

/** The price less `percento`, to the cent, as `regala_sconto` works it out. */
export const prezzoScontato = (prezzo, percento) => (centesimi(prezzo) - Math.round((centesimi(prezzo) * percento) / 100)) / 100;

/**
 * Which painting of a request she can raise the discount of when she accepts, and to how
 * much (D402): the one that has it, or the most expensive when none has.
 * @param {{ id: string, quadro: string, stato: string, prezzo_eur: number | string | null, offerta_eur: number | string | null, sconto: { percento: number, totale_eur: number } | null }[]} offerte
 * @returns {{ offerta: string, percenti: number[] } | null}
 */
export function regaloPossibile(offerte) {
  const scontata = offerte.find((o) => o.sconto);
  const attesa = (o) => o.stato === 'inviata' && Number(o.prezzo_eur) > 0;
  const scelta = scontata
    ? attesa(scontata) && importoScontato(scontata.sconto, scontata.offerta_eur) && scontata
    : offerte.filter((o) => attesa(o) && centesimi(o.offerta_eur) === centesimi(o.prezzo_eur)).sort((a, b) => Number(b.prezzo_eur) - Number(a.prezzo_eur) || (a.quadro < b.quadro ? -1 : 1))[0];
  if (!scelta) return null;
  const percenti = [];
  for (let p = (scelta.sconto?.percento ?? 0) + PASSO; p <= SCONTO_MASSIMO; p += PASSO) percenti.push(p);
  return percenti.length > 0 ? { offerta: scelta.id, percenti } : null;
}
