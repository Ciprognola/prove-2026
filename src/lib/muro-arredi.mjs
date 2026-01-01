// The plants and small animals along the white wall of "In vendita" (0.9.3-T3, ADR-025): which one stands
// where. Pure functions.
//
// Their sizes are the painted wall's own (its skirting says how large it is, misuraMuro()), not the
// paintings' scale: a painting is shown larger than life, a plant is not. Lengths in picture heights.
import { OCCHIO } from './sala.mjs';

/** The two animals: one of each on the whole wall. */
const ANIMALI = ['gatto', 'pettirosso'];

/**
 * Who stands where on one visit (D478): `spazi` gaps, the one left of painting 1 and one after each painting. The cat
 * and the robin are once each, anywhere; the plants are spread over the rest, never the same one twice running and
 * never two bare gaps in a row. `vuoti`: how many gaps stay bare, about; `caso`: Math.random, or a seeded one.
 * @param {number} spazi
 * @param {{ piante: string[], vuoti: number }} dati
 * @param {() => number} [caso]
 * @returns {{ nome: string, spazio: number, specchio: boolean }[]}
 */
export function spargiArredi(spazi, { piante, vuoti }, caso = Math.random) {
  const uno = (lista) => lista[Math.floor(caso() * lista.length)];
  const posti = Array(spazi).fill(null);
  for (const animale of ANIMALI) {
    const tutti = [...posti.keys()].filter((i) => !posti[i]);
    // Between two paintings: at either end of the wall a phone shows only its edge (0.9.6-T3).
    const dentro = tutti.filter((i) => i > 0 && i < spazi - 1);
    const liberi = dentro.length > 0 ? dentro : tutti;
    if (liberi.length > 0) posti[uno(liberi)] = animale;
  }
  let ultima = null;
  for (let i = 0; i < spazi; i++) {
    if (posti[i] || (caso() < vuoti && (i === 0 || posti[i - 1]))) continue;
    ultima = uno(piante.filter((p) => p !== ultima));
    posti[i] = ultima;
  }
  return posti.flatMap((nome, spazio) => (nome ? [{ nome, spazio, specchio: caso() < 0.5 }] : []));
}

/** One piece on the wall's picture at rest: `larghezza`, `altezza` and `cima` (its top, from the picture's top). `m` from misuraMuro(). */
export function arredoNelQuadro(pezzo, m) {
  const scala = m.distanza / m.cm / (m.distanza - pezzo.davanti);
  const altezza = pezzo.alto * scala;
  return { scala, larghezza: pezzo.largo * scala, altezza, cima: 0.5 + (OCCHIO - pezzo.base + pezzo.aria) * scala - altezza };
}

/** The layers of a drawing that moves (`<g data-strato="…">` right under its root), by name. */
export const strati = (svg) => Object.fromEntries([...svg.matchAll(/^  <g data-strato="([^"]+)">\r?\n[^]*?\r?\n  <\/g>(?=\r?$)/gm)].map(([g, nome]) => [nome, g]));

/**
 * CSS that shows one piece of the sheet of pieces as the whole background of its box.
 * @param {number[]} foglio its place on the sheet: x, y, width, height, as shares
 */
export function sfondoArredo(foglio) {
  const [u, v, w, h] = foglio;
  const perc = (x) => `${(100 * x).toFixed(3)}%`;
  return { posizione: `${perc(u / (1 - w))} ${perc(v / (1 - h))}`, misura: `${perc(1 / w)} ${perc(1 / h)}` };
}
