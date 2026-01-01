// The visitor's painting on the cut-out easel, seen from the hall inside the
// studio's open doors (0.5-T5, D148; inside since 0.9-T13): the
// pure geometry. The numbers live in src/data/ingresso-cavalletto.json (the PO
// edits them to move the easel); the DOM is in ingresso-cavalletto-client.mjs.
// Everything returned is a fraction (0-1) of the hall image, `left` and `width`
// of its width, `top` and `height` of its height.

import { èRiprendibile } from './quadro-salvato.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const ORIENTAZIONI = ['orizzontale', 'verticale'];

/** The easel's cm height in the studio (studio-scena.json easelHeightCm): the painting's scale follows it. */
export const ALTEZZA_CAVALLETTO_CM = 190;

/** Errors in ingresso-cavalletto.json; [] when valid. */
export function validateCavalletto(c) {
  const errors = [];
  const e = (m) => errors.push(m);
  const s = c?.sprite;
  if (!s) return ['sprite missing'];
  if (!Number.isInteger(s.larghezza) || s.larghezza < 1 || !Number.isInteger(s.altezza) || s.altezza < 1) e('sprite.larghezza and altezza must be positive integers');
  for (const key of ['easelTop', 'easelBottom', 'ledgeTop', 'ledgeLeft', 'ledgeRight', 'mastCentre']) {
    if (!isNum(s[key]) || s[key] < 0 || s[key] > 1) e(`sprite.${key} must be in [0, 1]`);
  }
  if (!(s.easelTop < s.ledgeTop && s.ledgeTop < s.easelBottom)) e('sprite needs easelTop < ledgeTop < easelBottom');
  for (const name of ORIENTAZIONI) {
    const p = c.piazzamento?.[name];
    if (!p) {
      e(`piazzamento.${name} missing`);
      continue;
    }
    for (const key of ['cx', 'piedi', 'altezza', 'tettoMin', 'togli']) {
      if (!isNum(p[key]) || p[key] < 0 || p[key] > 1) e(`piazzamento.${name}.${key} must be in [0, 1]`);
    }
    if (isNum(p.altezza) && p.altezza === 0) e(`piazzamento.${name}.altezza must be above 0`);
    const [da, a] = Array.isArray(p.apertura) ? p.apertura : [];
    if (!(isNum(da) && isNum(a) && da >= 0 && a <= 1 && da < p.cx && p.cx < a)) e(`piazzamento.${name}.apertura must be [left, right] in [0, 1], around cx`);
    const t = c.toppa?.[name];
    if (!t || !['left', 'top', 'width', 'height'].every((key) => isNum(t[key]) && t[key] >= 0 && t[key] <= 1)) e(`toppa.${name} needs left, top, width and height in [0, 1]`);
  }
  return errors;
}

/**
 * Where the easel and the painting stand in the hall image.
 * @param {object} sprite `sprite` of the config
 * @param {{ cx: number, piedi: number, altezza: number, tettoMin: number, apertura: number[] }} piazzamento
 * @param {{ forma: string, larghezzaCm: number, altezzaCm: number }} tela the saved painting
 * @param {{ larghezza: number, altezza: number }} hall the hall image's size (only its proportion is used)
 * @returns {{ cavalletto: Box, quadro: Box & { tondo: boolean, scala: number }, ombra: Box, piedi: { x: number, y: number } }}
 */
export function piazzaQuadro(sprite, piazzamento, tela, hall) {
  const aspect = hall.larghezza / hall.altezza; // hall width / height
  const spriteAspect = sprite.larghezza / sprite.altezza;
  const height = piazzamento.altezza;
  const width = (height * spriteAspect) / aspect;
  // The feet are where the easel ends (a sliver of the sprite lies below).
  const top = piazzamento.piedi - sprite.easelBottom * height;
  const left = piazzamento.cx - width / 2;
  const cavalletto = { left, top, width, height };

  // px per cm, as a fraction of the hall's height: the sprite's easel is 190 cm tall.
  const perCm = ((sprite.easelBottom - sprite.easelTop) * height) / ALTEZZA_CAVALLETTO_CM;
  const mastX = left + sprite.mastCentre * width;
  const ledgeY = top + sprite.ledgeTop * height;
  const intera = { w: (tela.larghezzaCm * perCm) / aspect, h: tela.altezzaCm * perCm };
  // Never above the opening, never behind a door leaf: a larger painting is shown smaller.
  const alto = ledgeY - piazzamento.tettoMin;
  const largo = 2 * Math.min(mastX - piazzamento.apertura[0], piazzamento.apertura[1] - mastX);
  const scala = Math.max(0, Math.min(1, alto / intera.h, largo / intera.w));
  const h = intera.h * scala;
  const w = intera.w * scala;
  const quadro = { left: mastX - w / 2, top: ledgeY - h, width: w, height: h, tondo: tela.forma === 'tondo', scala };

  // A soft contact shadow on the floor: wider than the feet, low.
  const ombraH = 0.06 * height;
  const ombraW = width * 1.15;
  const ombra = { left: piazzamento.cx - ombraW / 2, top: piazzamento.piedi - ombraH / 2, width: ombraW, height: ombraH };
  return { cavalletto, quadro, ombra, piedi: { x: piazzamento.cx, y: piazzamento.piedi } };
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
