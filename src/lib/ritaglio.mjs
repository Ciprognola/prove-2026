// How a painting's photo is fitted to its size (0.7-T11, D286): the part of the
// photo the site shows, the same in the editor's preview and in the publishing
// Action. Pure: no DOM, no disk. The framing is that of inquadratura.mjs, but the
// photo always fills the painting: `scala` starts from 1.
import { SCALA_MAX, arrotonda, finestra, limita, predefinita } from './inquadratura.mjs';

/** Under this difference in proportions the photo is shown whole, as D105 already accepts. */
export const TOLLERANZA = 0.03;

const numero = (n, min, max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;

/** The framing as it is stored, or null when it is not one. */
export function leggiInquadratura(v) {
  if (!v || typeof v !== 'object' || !numero(v.cx, 0, 1) || !numero(v.cy, 0, 1) || !numero(v.scala, 1, SCALA_MAX)) return null;
  return arrotonda(v);
}

/** Width / height of the painting: 1 for a tondo, the stated size, or the photo's own when there is none. */
export function aspettoQuadro({ forma, dimensioni_cm } = {}, fotoW, fotoH) {
  if (forma === 'tondo') return 1;
  const { larghezza, altezza } = dimensioni_cm ?? {};
  return larghezza > 0 && altezza > 0 ? larghezza / altezza : fotoW / fotoH;
}

/** The framing in use for this photo and size: hers, or the middle of the photo; never with bare edges. */
export function inquadraturaQuadro(quadro, fotoW, fotoH) {
  const inq = quadro.inquadratura ?? predefinita();
  return limita({ ...inq, scala: Math.max(1, inq.scala) }, fotoW, fotoH, aspettoQuadro(quadro, fotoW, fotoH));
}

/**
 * The part of the photo that shows, in whole pixels, or null when it is the
 * whole photo (the proportions already match and nothing is enlarged).
 * @returns {{ left: number, top: number, width: number, height: number } | null}
 */
export function ritaglio(quadro, fotoW, fotoH) {
  const aspetto = aspettoQuadro(quadro, fotoW, fotoH);
  const inq = inquadraturaQuadro(quadro, fotoW, fotoH);
  const foto = fotoW / fotoH;
  if (inq.scala < 1.005 && Math.abs(aspetto - foto) / foto <= TOLLERANZA) return null;
  const f = finestra(fotoW, fotoH, aspetto, inq);
  const width = Math.min(fotoW, Math.max(1, Math.round(f.w)));
  const height = Math.min(fotoH, Math.max(1, Math.round(f.h)));
  return {
    left: Math.min(fotoW - width, Math.max(0, Math.round(f.x))),
    top: Math.min(fotoH - height, Math.max(0, Math.round(f.y))),
    width,
    height,
  };
}
