// The indicative price of a commission (0.5-T2, D116, D117): the canvas's base
// price (shape × size) plus the technique's surcharge, never below `minimo`
// and never above `massimo` when one is set. A method picked from the other
// painting methods (D136) adds the fixed `supplementoAltraTecnica` instead of a
// card's surcharge. Every amount is a placeholder in
// src/data/dimmi-configuratore.json until Marina sets them. The price is an
// estimate: she sets the final one (D117).
import { èOfferta } from './offerta-dimmi.mjs';

/**
 * @param {{ minimo: number, massimo: number | null, supplementoAltraTecnica?: number, tele: { forma: string, misura: string, base: number }[], tecniche: { id: string, supplemento: number | null }[] }} config
 * @param {{ forma: string, misura: string, tecnica?: string | null, tecnicaAltra?: string | null }} scelta
 *   `tecnicaAltra`: the id of a method of tecniche-altre.json; it replaces `tecnica`
 * @returns {{ base: number, supplemento: number, totale: number, da: boolean }}
 *   `da`: the technique is "decidi" and the total is the lowest possible one
 */
export function stimaPrezzo(config, { forma, misura, tecnica, tecnicaAltra = null }) {
  const tela = config.tele.find((t) => t.forma === forma && t.misura === misura);
  if (!tela) throw new Error(`Unknown canvas "${forma}" / "${misura}"`);
  let supplemento = 0;
  let da = false;
  if (tecnicaAltra) {
    const fisso = config.supplementoAltraTecnica;
    if (!Number.isFinite(fisso) || fisso < 0) throw new Error('supplementoAltraTecnica must be a non-negative number');
    supplemento = fisso;
  } else if (tecnica) {
    const voce = config.tecniche.find((t) => t.id === tecnica);
    if (!voce) throw new Error(`Unknown technique "${tecnica}"`);
    if (voce.supplemento === null) {
      // "Decidi tu": the lowest surcharge among the techniques on offer (D270), shown with "da".
      supplemento = Math.min(...config.tecniche.filter((t) => t.supplemento !== null && èOfferta(t)).map((t) => t.supplemento));
      da = true;
    } else {
      supplemento = voce.supplemento;
    }
  }
  let totale = Math.max(config.minimo, tela.base + supplemento);
  if (config.massimo !== null && config.massimo !== undefined) totale = Math.min(totale, config.massimo);
  return { base: tela.base, supplemento, totale, da };
}

/** "1.250", "290": Italian grouping, no decimals, no currency sign. */
export function formattaImporto(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** "1.250 €", "290 €": Italian grouping, no decimals. */
export function formattaPrezzo(n) {
  return `${formattaImporto(n)} €`;
}

/**
 * The breakdown shown at Q9 (0.5-T3): the canvas and the technique with their
 * amounts, the total, and whether the prices are still provisional (D118).
 * @returns {{ tela: { forma: string, misura: string, larghezzaCm: number, altezzaCm: number, base: number }, tecnica: { id: string, supplemento: number, altra?: string } | null, totale: number, da: boolean, provvisorio: boolean }}
 *   `tecnica.altra`: the id of the chosen method (then `id` is "altra")
 */
export function dettaglioPrezzo(config, { forma, misura, tecnica, tecnicaAltra = null }) {
  const { base, supplemento, totale, da } = stimaPrezzo(config, { forma, misura, tecnica, tecnicaAltra });
  const tela = config.tele.find((t) => t.forma === forma && t.misura === misura);
  return {
    tela: { forma, misura, larghezzaCm: tela.larghezzaCm, altezzaCm: tela.altezzaCm, base },
    tecnica: tecnicaAltra ? { id: 'altra', altra: tecnicaAltra, supplemento } : tecnica ? { id: tecnica, supplemento } : null,
    totale,
    da,
    provvisorio: config.provvisorio === true,
  };
}
