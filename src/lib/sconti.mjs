// The three 5% discounts of an account (0.9, D354, ADR-018), as the site reads them.
// The database decides everything (supabase/migrations/20261223100000_sconti_e_diario.sql):
// this file only names things and works out what to show before a request is sent.
// No DOM, no network.
import { componi } from './account.mjs';

/** In the order they are shown. */
export const TIPI_SCONTO = ['quadri', 'newsletter', 'diario'];
/** bloccato: to unlock. libero: ready. impegnato: on an open request. usato: spent on a sale. chiuso: never unlocked, and too late after the first order (D402). */
export const STATI_SCONTO = ['bloccato', 'libero', 'impegnato', 'usato', 'chiuso'];
export const sbloccato = (sconto) => !['bloccato', 'chiuso'].includes(sconto.stato);
/** True once the first order is complete and what was still locked stays so: nothing may promise it any more. */
export const scontiChiusi = (sconti) => sconti.some((s) => s.stato === 'chiuso');
/** How many paintings of "I miei quadri" to look at; all of them when there are fewer. */
export const QUADRI_DA_GUARDARE = 10;

/**
 * How far the two countable ones are: { quadri: { fatti, su }, diario: { fatti, su } }.
 * For an account (the Worker) or for a signed-out visitor (`readPreferenze()`).
 * @param {{ visti?: string[], diario?: string[] } | null | undefined} liste
 * @param {{ quadri: string[], pagine: string[] }} pubblicati
 */
export function progressi(liste, { quadri, pagine }) {
  const conta = (fatti, tutti, su) => {
    const presenti = new Set(tutti);
    return { fatti: Math.min(new Set((fatti ?? []).filter((x) => presenti.has(x))).size, su), su };
  };
  return {
    quadri: conta(liste?.visti, quadri, Math.min(QUADRI_DA_GUARDARE, quadri.length)),
    diario: conta(liste?.diario, pagine, pagine.length),
  };
}

/** The kinds these lists have earned, as `sblocca_sconti` decides it; the newsletter is not in the lists. */
export function sbloccati(liste, pubblicati) {
  const p = progressi(liste, pubblicati);
  return ['quadri', 'diario'].filter((tipo) => p[tipo].su > 0 && p[tipo].fatti >= p[tipo].su);
}

/** The percent the account can use now. */
export const percentoLibero = (sconti) => sconti.filter((s) => s.stato === 'libero').reduce((somma, s) => somma + s.percento, 0);

/** How many of the three are unlocked, used ones included: the stars that are lit (D385). */
export const accese = (sconti) => sconti.filter(sbloccato).length;

/**
 * What is still to do for the other stars, in one sentence (`sconti.manca.*`).
 * @param {string[]} fatti the kinds already unlocked @param {(chiave: string) => string} tx
 * @param {boolean} [chiusi] the others cannot be unlocked any more
 */
export function fraseManca(fatti, tx, chiusi = false) {
  const manca = TIPI_SCONTO.filter((tipo) => !fatti.includes(tipo));
  if (manca.length === 0) return tx('sconti.manca.niente');
  if (chiusi) return tx('sconti.manca.chiusi');
  return componi(tx('sconti.manca.frase'), { cosa: manca.map((tipo) => tx(`sconti.manca.${tipo}`)).join(` ${tx('sconti.manca.unione')} `) });
}

/**
 * What the cart shows before sending: the free discounts on its most expensive
 * painting, as `applica_sconti` does. An estimate: the stored request is what counts.
 * @param {{ slug: string, prezzo_eur: number | null }[]} quadri
 * @returns {{ slug: string, percento: number, sconto_eur: number, totale_eur: number } | null}
 */
export function scontoPrevisto(quadri, sconti) {
  const percento = percentoLibero(sconti);
  const [primo] = quadri
    .filter((q) => typeof q.prezzo_eur === 'number' && q.prezzo_eur > 0)
    .sort((a, b) => b.prezzo_eur - a.prezzo_eur || (a.slug < b.slug ? -1 : 1));
  if (!primo || percento <= 0) return null;
  const centesimi = Math.round(primo.prezzo_eur * 100);
  const sconto = Math.round((centesimi * percento) / 100);
  return { slug: primo.slug, percento, sconto_eur: sconto / 100, totale_eur: (centesimi - sconto) / 100 };
}
