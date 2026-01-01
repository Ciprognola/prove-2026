// The plants and small animals along the white wall of "In vendita" (0.9.3-T3, ADR-025): which one stands
// where, for the page and for the room seen on the way in from the hall. Pure functions.
//
// Their sizes are the painted wall's own (its skirting says how large it is, misuraMuro()), not the
// paintings' scale: a painting is shown larger than life, a plant is not. Lengths in picture heights.
import { OCCHIO } from './sala.mjs';

/** What stands along a wall of `quanti` paintings, in order: the first is left of painting 1, then one after each. */
export function filaArredi(fila, quanti) {
  return Array.from({ length: quanti + 1 }, (_, i) => {
    const nome = fila[i % fila.length];
    return nome[0] === '-' ? { nome: nome.slice(1), specchio: true } : { nome, specchio: false };
  });
}

/** One piece on the wall's picture at rest: `larghezza`, `altezza` and `cima` (its top, from the picture's top). `m` from misuraMuro(). */
export function arredoNelQuadro(pezzo, m) {
  const scala = m.distanza / m.cm / (m.distanza - pezzo.davanti);
  const altezza = pezzo.alto * scala;
  return { scala, larghezza: pezzo.largo * scala, altezza, cima: 0.5 + (OCCHIO - pezzo.base + pezzo.aria) * scala - altezza };
}

/** How far each piece is from painting 1, in scene widths, as long as the paintings hang two `quota` apart. */
export const passoArredo = (i, quota) => (2 * i - 1) * quota;

/**
 * The same pieces as sheets of the room (stanze.mjs): `x`, `y`, `z` the top left corner, `foglio` its place on the
 * picture of the pieces, `gira` whether it stands off the wall and so turns to whoever looks.
 * `larga`: the scene's width in picture heights; `destra`: how far the room goes.
 */
export function arrediNellaStanza({ dati, quanti, quota, larga, m, posto, destra }) {
  return filaArredi(dati.fila, quanti).flatMap(({ nome, specchio }, i) => {
    const p = dati.pezzi[nome];
    const x = posto.x + (passoArredo(i, quota) * larga) / arredoNelQuadro(p, m).scala;
    if (x + p.largo / 2 > posto.x + destra) return [];
    const [u, v, w, h] = p.foglio;
    return [{ x, z: posto.z + m.distanza - p.davanti, largo: p.largo, alto: p.alto, giu: p.base - p.aria - OCCHIO, uv: specchio ? [u + w, v, u, v + h] : [u, v, u + w, v + h], gira: p.davanti > 0 }];
  });
}

/**
 * CSS that shows one piece of the sheet of pieces as the whole background of its box.
 * @param {number[]} foglio its place on the sheet: x, y, width, height, as shares
 */
export function sfondoArredo(foglio) {
  const [u, v, w, h] = foglio;
  const perc = (x) => `${(100 * x).toFixed(3)}%`;
  return { posizione: `${perc(u / (1 - w))} ${perc(v / (1 - h))}`, misura: `${perc(1 / w)} ${perc(1 / h)}` };
}
