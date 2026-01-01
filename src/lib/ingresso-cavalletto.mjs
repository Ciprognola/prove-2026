// The visitor's painting on the studio's easel, seen from the hall through the
// open doors (0.5-T5, D148; inside the studio since 0.9-T13): the pure
// geometry. The easel is the one of the studio's own picture, painted behind
// the door (0.9.3-T2, ADR-024), so the painting stands where the studio's page
// puts it: src/data/ingresso-porte.json and studio-scena.json say where.
// The DOM is in ingresso-cavalletto-client.mjs. Everything returned is a
// fraction (0-1) of the hall image.
import { èRiprendibile } from './quadro-salvato.mjs';
import { canvasRect } from './studio.mjs';

/** Where the studio's picture lies in the hall image (the studio is seen straight on: `giro` 0). */
export function studioNellaSala(dimmi, orientamento, studio, hall) {
  const { stanza } = dimmi[orientamento];
  const { image } = studio.orientations[orientamento];
  const width = stanza.larghezza;
  const height = ((width * hall.larghezza) / hall.altezza) * (image.height / image.width);
  return { left: stanza.ancora[0] - stanza.punto[0] * width, top: stanza.ancora[1] - stanza.punto[1] * height, width, height };
}

/**
 * Where the painting stands in the hall image.
 * @param {object} dimmi the studio's entry of ingresso-porte.json
 * @param {'orizzontale' | 'verticale'} orientamento
 * @param {object} studio studio-scena.json
 * @param {{ forma: string, larghezzaCm: number, altezzaCm: number }} tela the saved painting
 * @param {{ larghezza: number, altezza: number }} hall the hall image's size (only its proportion is used)
 * @returns {{ left: number, top: number, width: number, height: number, tondo: boolean, scala: number }}
 */
export function piazzaQuadro(dimmi, orientamento, studio, tela, hall) {
  const s = studioNellaSala(dimmi, orientamento, studio, hall);
  const r = canvasRect(studio, orientamento, tela);
  const intera = { w: r.width * s.width, h: r.height * s.height };
  const mastX = s.left + (r.left + r.width / 2) * s.width;
  const ledgeY = s.top + (r.top + r.height) * s.height;
  // Never above the opening, never behind a door leaf: a larger painting is shown smaller.
  const { vano } = dimmi[orientamento];
  const xs = vano.map((p) => p[0]);
  const alto = ledgeY - Math.max(...vano.map((p) => p[1]).sort((a, b) => a - b).slice(0, 2));
  const largo = 2 * Math.min(mastX - Math.min(...xs), Math.max(...xs) - mastX);
  const scala = Math.max(0, Math.min(1, alto / intera.h, largo / intera.w));
  const height = intera.h * scala;
  const width = intera.w * scala;
  return { left: mastX - width / 2, top: ledgeY - height, width, height, tondo: tela.forma === 'tondo', scala };
}

/** The studio's address, and `?riprendi` to resume a saved journey (D159). */
export const STUDIO = '/dimmi-il-tuo-quadro/';

/**
 * Where the painting on the easel leads: a journey saved with its answers (version 2) resumes at once, an older
 * preview (version 1) opens the studio's start, as it cannot be resumed.
 * @param {object | null} record the saved record (quadro-salvato.mjs)
 */
export function indirizzoDelQuadro(record) {
  return èRiprendibile(record) ? `${STUDIO}?riprendi` : STUDIO;
}

/** Whether a point is inside a polygon (all in the same units). */
export function puntoNelPoligono([x, y], poligono) {
  let dentro = false;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
    const [xi, yi] = poligono[i];
    const [xj, yj] = poligono[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

const segmentiSiIncrociano = (a, b, c, d) => {
  const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
};

/**
 * Whether a box (percent of the hall image, like the exits' polygons) touches a polygon:
 * a corner of one inside the other, or edges that cross.
 * @param {{ left: number, top: number, width: number, height: number }} box
 * @param {number[][]} poligono
 */
export function scatolaTocca(box, poligono) {
  const { left, top, width, height } = box;
  const angoli = [
    [left, top],
    [left + width, top],
    [left + width, top + height],
    [left, top + height],
  ];
  if (angoli.some((p) => puntoNelPoligono(p, poligono))) return true;
  if (poligono.some((p) => p[0] > left && p[0] < left + width && p[1] > top && p[1] < top + height)) return true;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < poligono.length; j++) {
      if (segmentiSiIncrociano(angoli[i], angoli[(i + 1) % 4], poligono[j], poligono[(j + 1) % poligono.length])) return true;
    }
  }
  return false;
}
