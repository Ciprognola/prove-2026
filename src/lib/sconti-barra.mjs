// What the discounts' bar and the profile show (0.9-T4, D354), from the answer of
// GET /api/account/sconti. No DOM, no network.
import { TIPI_SCONTO, accese, sbloccato, scontiChiusi } from './sconti.mjs';

/** How long an answer kept in the browser is good enough to draw the bar on another page. */
export const VALIDA_MS = 10 * 60_000;

/** A whole answer, as this file needs it. */
export const rispostaValida = (dati) => Array.isArray(dati?.sconti) && TIPI_SCONTO.every((tipo) => dati.sconti.some((s) => s.tipo === tipo));

/**
 * The bar: how many stars are lit, whichever discounts they are (D385).
 * @returns {{ accese: number, percento: number, massimo: number, chiusi: boolean, finito: boolean }}
 *   `percento`: unlocked so far, used ones included; `chiusi`: no other can be unlocked; `finito`: none is left to use or to unlock
 */
export function barra({ sconti }) {
  const somma = (lista) => lista.reduce((n, s) => n + s.percento, 0);
  return { accese: accese(sconti), percento: somma(sconti.filter(sbloccato)), massimo: somma(sconti), chiusi: scontiChiusi(sconti), finito: sconti.every((s) => ['usato', 'chiuso'].includes(s.stato)) };
}

/** True when the browser's own lists grew in a way that may unlock something still locked. */
export function daRichiedere(dati, prima, ora) {
  const bloccato = (tipo) => dati.sconti.find((s) => s.tipo === tipo)?.stato === 'bloccato';
  return (bloccato('quadri') && ora.visti > prima.visti) || (bloccato('diario') && ora.diario > prima.diario);
}
