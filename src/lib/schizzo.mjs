// The first screen's drawing (0.8-T7c, D346): which strokes are seen on this
// screen, in what order and when each is drawn, how thick the pencil is along
// it, and how the colour spreads. Pure; home-reveal-client.mjs puts it on canvas.

import { mulberry32 } from './strokes.mjs';

const PASSO = 5; // CSS px between two points of a stroke
const MARGINE = 12; // CSS px kept beyond the edge of the screen
const CORTO = 14; // CSS px under which what is left of a stroke is not worth drawing

const morbido = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const stretto = (v, a, b) => Math.min(b, Math.max(a, v));

/** Evenly spaced points on the curve through `p` (x, y pairs): corners of the stored line become bends. */
export function curva(p, passo = PASSO) {
  const n = p.length / 2;
  const at = (i, k) => p[stretto(i, 0, n - 1) * 2 + k];
  const fitti = [];
  for (let i = 0; i < n - 1; i++) {
    const quanti = Math.max(1, Math.ceil(Math.hypot(at(i + 1, 0) - at(i, 0), at(i + 1, 1) - at(i, 1)) / passo));
    for (let j = 0; j < quanti; j++) {
      const t = j / quanti;
      for (const k of [0, 1]) {
        const [a, b, c, d] = [at(i - 1, k), at(i, k), at(i + 1, k), at(i + 2, k)];
        // Half of a Catmull–Rom bend: enough to round it, not enough to overshoot.
        const m0 = (c - a) / 4;
        const m1 = (d - b) / 4;
        const t2 = t * t;
        const t3 = t2 * t;
        fitti.push((2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c + (t3 - t2) * m1);
      }
    }
  }
  fitti.push(at(n - 1, 0), at(n - 1, 1));
  return fitti;
}

/** The way a hand draws a line: from the left, or from the top when it is upright. */
function versoMano(p) {
  const dx = p.at(-2) - p[0];
  const dy = p.at(-1) - p[1];
  if ((Math.abs(dx) > Math.abs(dy) ? dx : dy) >= 0) return p;
  const out = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}

/**
 * The strokes this screen shows, in drawing order.
 * @param {{ w: number, h: number, tratti: number[][] }} dati esterno-linee.json: each stroke is its phase, then x, y pairs
 * @param {{ x: number, y: number, width: number, height: number }} posto where the whole picture lies, in CSS px (computeCoverPlacement)
 * @param {{ larghezza: number, altezza: number, secondi: number, quote: number[], centro: { x: number, y: number } }} opzioni
 *   `quote`: the share of the time each phase starts in; `centro`: where in the picture (0..1) the surroundings begin
 * @returns {{ punti: Float32Array, da: number, durata: number }[]} times in seconds
 */
export function preparaTratti(dati, posto, { larghezza, altezza, secondi, quote, centro }) {
  const kx = posto.width / dati.w;
  const ky = posto.height / dati.h;
  const cx = posto.x + centro.x * posto.width;
  const cy = posto.y + centro.y * posto.height;
  const visti = [];
  for (const [fase, ...grezzi] of dati.tratti) {
    const tutti = curva(grezzi.map((v, i) => (i % 2 ? posto.y + v * ky : posto.x + v * kx)));
    // Only the parts on the screen: a stroke outside it would be a pause.
    let pezzo = [];
    const chiudi = () => {
      const lunga = (pezzo.length / 2 - 1) * PASSO;
      if (lunga >= CORTO) visti.push({ fase, lunga, punti: Float32Array.from(versoMano(pezzo)) });
      pezzo = [];
    };
    for (let i = 0; i < tutti.length; i += 2) {
      const [x, y] = [tutti[i], tutti[i + 1]];
      if (x > -MARGINE && x < larghezza + MARGINE && y > -MARGINE && y < altezza + MARGINE) pezzo.push(x, y);
      else chiudi();
    }
    chiudi();
  }
  // The house: its longest lines first. The surroundings: from the house outwards, as a hand moves over the sheet.
  const ultima = quote.length - 1;
  const lontano = ({ punti }) => {
    const m = (punti.length >> 2) << 1;
    return Math.hypot(punti[m] - cx, punti[m + 1] - cy);
  };
  for (const t of visti) t.ordine = t.fase === ultima ? lontano(t) : -t.lunga;
  visti.sort((a, b) => a.fase - b.fase || a.ordine - b.ordine);

  const peso = (t) => Math.sqrt(t.lunga);
  const totali = quote.map(() => 0);
  for (const t of visti) totali[t.fase] += peso(t);
  const usate = quote.map((q, i) => (totali[i] > 0 ? q : 0));
  const somma = usate.reduce((s, q) => s + q, 0) || 1;
  let prima = 0;
  const tratti = visti.map(({ fase, lunga, punti }) => {
    // Long strokes take longer, but the hand is faster on them.
    const durata = Math.min(secondi, stretto(0.3 + Math.sqrt(lunga) * 0.032, 0.4, 1.1));
    const da = prima * (secondi - durata);
    prima += ((usate[fase] / somma) * Math.sqrt(lunga)) / totali[fase];
    return { punti, da, durata };
  });
  return tratti.sort((a, b) => a.da - b.da);
}

/** How far along a stroke the pencil is at `secondi` (0..1): it sets off and stops gently. */
export const avanzamento = (tratto, secondi) => morbido(stretto((secondi - tratto.da) / tratto.durata, 0, 1));

/** The pencil's pressure at `t` (0..1) along a stroke: light where it lands and leaves. */
export const pressione = (t) => 0.4 + 0.6 * Math.sqrt(Math.max(0, Math.sin(Math.PI * stretto(t, 0, 1))));

/**
 * The wet patches the colour spreads from, in shares of the sheet: from the centre outwards.
 * @returns {{ x: number, y: number, raggio: number, da: number }[]} `raggio` in shares of the longer side; `da`: when it starts, 0..1
 */
export function macchie(seme, larghezza, altezza, centro) {
  const random = mulberry32(seme);
  const lato = Math.max(larghezza, altezza);
  const passo = lato / 5;
  const out = [];
  for (let y = passo / 2; y < altezza + passo / 2; y += passo) {
    for (let x = passo / 2; x < larghezza + passo / 2; x += passo) {
      const px = x + (random() - 0.5) * passo * 0.7;
      const py = y + (random() - 0.5) * passo * 0.7;
      const d = Math.hypot(px / larghezza - centro.x, py / altezza - centro.y);
      out.push({ x: px / larghezza, y: py / altezza, raggio: 0.24 + random() * 0.1, da: stretto(d * 0.5 + random() * 0.08, 0, 0.5) });
    }
  }
  return out;
}
