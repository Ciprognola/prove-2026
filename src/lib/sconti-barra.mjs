// What the discounts' bar and the profile show (0.9-T4, D354), from the answer of
// GET /api/account/sconti. No DOM, no network.
import { TIPI_SCONTO } from './sconti.mjs';

/** How long an answer kept in the browser is good enough to draw the bar on another page. */
export const VALIDA_MS = 10 * 60_000;

/** A whole answer, as this file needs it. */
export const rispostaValida = (dati) => Array.isArray(dati?.sconti) && TIPI_SCONTO.every((tipo) => dati.sconti.some((s) => s.tipo === tipo));

/**
 * The bar: one stretch for each discount, filled by its own thing, with its mark at the end.
 * @returns {{ parti: { tipo: string, quota: number, fatto: boolean }[], percento: number, massimo: number, finito: boolean }}
 *   `quota` 0–1; `percento`: unlocked so far, used ones included; `finito`: all of them used
 */
export function barra({ sconti, quadri, diario }) {
  const contati = { quadri, diario };
  const parti = TIPI_SCONTO.map((tipo) => {
    const fatto = sconti.find((s) => s.tipo === tipo).stato !== 'bloccato';
    const c = contati[tipo];
    return { tipo, fatto, quota: fatto ? 1 : c?.su > 0 ? Math.min(c.fatti / c.su, 1) : 0 };
  });
  const somma = (lista) => lista.reduce((n, s) => n + s.percento, 0);
  return { parti, percento: somma(sconti.filter((s) => s.stato !== 'bloccato')), massimo: somma(sconti), finito: sconti.every((s) => s.stato === 'usato') };
}

/** True when the browser's own lists grew in a way that may unlock something still locked. */
export function daRichiedere(dati, prima, ora) {
  const bloccato = (tipo) => dati.sconti.find((s) => s.tipo === tipo)?.stato === 'bloccato';
  return (bloccato('quadri') && ora.visti > prima.visti) || (bloccato('diario') && ora.diario > prima.diario);
}
