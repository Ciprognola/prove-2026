// The rooms behind the right and the middle door, as solid shapes seen from the hall (ADR-024).
// The third one, the corridor, has its own (corridoio-stanza.mjs). Pure functions, no WebGL.
//
// "In vendita": the page's picture of the white wall is the end of a room. The wall goes on round
// the corners, with its beam and skirting; the tiles and the ceiling are the corridor's.
// "Dimmi il tuo quadro": the page's picture of the studio, thrown back onto its own walls, with the
// easel standing in it.
//
// Coordinates as in sala.mjs, in cm.
import { nelQuadro, OCCHIO } from './sala.mjs';

/** Floats per vertex: x y z, u v, brightness. */
export const PASSO_STANZA = 6;
/** What a face is painted with. */
export const TIPO = { quadro: 0, pavimento: 1, arredi: 2, scena: 3, foglio: 4, davanti: 5 };

const ARREDI = 1024;
const area = ([x0, y0, x1, y1], bordo = 3) => [(x0 + bordo) / ARREDI, (y0 + bordo) / ARREDI, (x1 - bordo) / ARREDI, (y1 - bordo) / ARREDI];
const TRAVE = { fronte: area([40, 0, 660, 96]), sotto: area([40, 96, 660, 160]) };
const ASSITO = area([0, 480, 1024, 640]);
const TRATTI = 6;
/** One stretch of the corridor's tiles: how long and how wide it is. */
const PIASTRELLE = [660, 285];

function faccia(tipo, punti, uv, luce = 1) {
  const v = [];
  for (const i of [0, 1, 2, 0, 2, 3]) v.push(...punti[i], ...uv[i], Array.isArray(luce) ? luce[i] : luce);
  return { tipo, v: new Float32Array(v) };
}
const angoliUv = ([u0, v0, u1, v1]) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

/**
 * How large the white wall is: its picture's camera stands as far from it as its skirting, seen from the hall's eye
 * height, says; `fuoco` in picture heights.
 */
export function misuraMuro(o) {
  const cm = OCCHIO / (o.piede - 0.5); // cm in one picture height, on the wall
  return { cm, distanza: o.fuoco * cm };
}

/**
 * The room of the white wall. `m` from misuraMuro(); `proporzione` of its picture; `posto` ({ x, z }): where one stands
 * at rest; `sinistra`, `destra`: how far the side walls are from there. The wall with the hall's door has `porta`.
 * `pezzi`: what stands along the wall (arrediNellaStanza() in muro-arredi.mjs), drawn last.
 */
export function stanzaBianca({ m, proporzione, posto, sinistra, destra, trave, pezzi = [] }) {
  const D = posto.z + m.distanza;
  const [xs, xd] = [posto.x - sinistra, posto.x + destra];
  const z0 = -40;
  const alto = 200;
  const giu = -OCCHIO;
  const uv = (x, y) => [0.5 + (x - posto.x) / (m.cm * proporzione), 0.5 - y / m.cm];
  const parete = (a, b, xa, xb, luce) => faccia(TIPO.quadro, [[a[0], alto, a[1]], [b[0], alto, b[1]], [b[0], giu, b[1]], [a[0], giu, a[1]]], [uv(xa, alto), uv(xb, alto), uv(xb, giu), uv(xa, giu)], luce);
  const facce = [
    parete([xs, D], [xd, D], xs, xd, 1),
    faccia(TIPO.pavimento, [[xs, giu, D], [xd, giu, D], [xd, giu, z0], [xs, giu, z0]], [[D, xs], [D, xd], [z0, xd], [z0, xs]].map(([z, x]) => [z / PIASTRELLE[0], x / PIASTRELLE[1]])),
    faccia(TIPO.arredi, [[xs, alto - 4, z0], [xd, alto - 4, z0], [xd, alto - 4, D], [xs, alto - 4, D]], angoliUv(ASSITO), 0.8),
  ];
  // The side walls, unfolded round the corners: what the wall would be if it went straight on. In short stretches:
  // a face that goes far behind one's back is not always drawn whole.
  const tratto = (D - z0) / TRATTI;
  for (let i = 0; i < TRATTI; i++) {
    const [a, b] = [D - i * tratto, D - (i + 1) * tratto];
    const luce = (k) => 0.95 - (0.06 * k) / TRATTI;
    facce.push({ ...parete([xs, b], [xs, a], xs - (D - b), xs - (D - a), [luce(i + 1), luce(i), luce(i), luce(i + 1)]), porta: true });
    facce.push(parete([xd, a], [xd, b], xd + (D - a), xd + (D - b), [luce(i), luce(i + 1), luce(i + 1), luce(i)]));
  }
  const sotto = (0.5 - trave) * m.cm;
  for (let z = D - 150; z > z0; z -= 132) {
    for (const zz of [z, z + 24]) facce.push(faccia(TIPO.arredi, [[xs, alto, zz], [xd, alto, zz], [xd, sotto, zz], [xs, sotto, zz]], angoliUv(TRAVE.fronte), 0.9));
    facce.push(faccia(TIPO.arredi, [[xs, sotto, z], [xd, sotto, z], [xd, sotto, z + 24], [xs, sotto, z + 24]], angoliUv(TRAVE.sotto), 0.9));
  }
  for (const { x, z, largo, alto: a, giu: g, uv: suo, gira } of pezzi) {
    const [x0, x1] = [x - largo / 2, x + largo / 2];
    facce.push({ ...faccia(TIPO.davanti, [[x0, g + a, z], [x1, g + a, z], [x1, g, z], [x0, g, z]], angoliUv(suo)), perno: gira ? [x, z] : null });
  }
  return facce;
}

/**
 * The studio, as solid as the hall: its picture thrown back from where it was painted onto the end wall, the side
 * walls, the floor and the ceiling. The easel stands in the room by itself, on a see-through sheet.
 * `s`: `studio` of the middle door in ingresso-porte.json; `proporzione` of its picture; `posto` ({ x, z }): where one
 * stands at rest; `soglia`: how far the hall's end wall is.
 */
export function studio({ s, proporzione, posto, soglia }) {
  const giu = -OCCHIO;
  // Depth of a point of the floor that the picture shows at height `y`.
  const profondo = (y) => (OCCHIO * s.fuoco) / (y - 0.5);
  const D = profondo(s.piede);
  const alto = ((0.5 - s.trave) * D) / s.fuoco;
  const w = s.mezzaLarghezza;
  // It begins at the hall's end wall: before it the floor is the hall's.
  const [xs, xd, z0, z1] = [posto.x - w, posto.x + w, soglia, posto.z + D];
  // Nearer than the picture reaches, `margine` cm of its own go on: mirrored again and again, or, with a minus, drawn
  // out, where a mirror would show a second window or a second pile of canvases.
  const pezzo = (punti, dist, margine, luce = 1) => faccia(TIPO.scena, punti, Array(4).fill(dist ? [posto.z + 1.02 * dist, margine] : [-1e4, 1]), luce);
  const laterale = (2 * w * s.fuoco) / proporzione;
  const facce = [
    pezzo([[xs, alto, z1], [xd, alto, z1], [xd, giu, z1], [xs, giu, z1]], 0),
    pezzo([[xs, alto, z0], [xs, alto, z1], [xs, giu, z1], [xs, giu, z0]], laterale, -s.margini.sinistra),
    pezzo([[xd, alto, z1], [xd, alto, z0], [xd, giu, z0], [xd, giu, z1]], laterale, -s.margini.destra),
    pezzo([[xs, giu, z1], [xd, giu, z1], [xd, giu, z0], [xs, giu, z0]], profondo(1), s.margini.pavimento),
    pezzo([[xs, alto, z0], [xd, alto, z0], [xd, alto, z1], [xs, alto, z1]], alto * s.fuoco * 2, s.margini.soffitto),
  ];
  // The sheet with the easel: the picture's own frame, as far away as the easel's feet.
  const e = profondo(s.piediCavalletto);
  const larghezza = (e * proporzione) / s.fuoco;
  const altezza = e / s.fuoco;
  const [x, y, z] = [posto.x - larghezza / 2, altezza / 2, posto.z + e];
  facce.push(faccia(TIPO.foglio, [[x, y, z], [x + larghezza, y, z], [x + larghezza, y - altezza, z], [x, y - altezza, z]], angoliUv([0, 0, 1, 1])));
  return { facce, foglio: { x, y, z, larghezza, altezza } };
}

/** Where that sheet is seen in the hall picture from the first position: `stanza` of the studio in ingresso-porte.json. */
export function foglioNelQuadro(o, proporzioneSala, { x, y, z, larghezza, altezza }) {
  const [u, v] = nelQuadro(o, proporzioneSala, [x + larghezza / 2, y - altezza / 2, z]);
  return { larghezza: (o.fuoco * larghezza) / z, punto: [0.5, 0.5], ancora: [u, v] };
}
