// The furniture of the hall as solid pieces (0.9.4, ADR-024): the bench, the table, the vase and the plants,
// with the paint they have in the approved picture (src/data/ingresso-mobili.json, written by
// scripts/mobili-ingresso/genera.py). Pure functions, no WebGL. Coordinates as in sala.mjs, in cm.

/** How far in front of the wall and floor each piece is drawn: it stands against them. */
const DAVANTI = { panca: 14, tavolo: 14 };
/** The vase stands on the table: in front of it too. */
const DAVANTI_VASO = 32;
const DAVANTI_PIANTA = 16;

/** [left, top, right, bottom] as [left, top, width, height]. */
const riquadro = ([a, b, c, d]) => [a, b, c - a, d - b];

/** The furniture for one orientation of ingresso-mobili.json, ready to be drawn. */
export function arredamento({ pezzi, dietro, facce }) {
  const posto = ({ quadro, foglio }) => ({ quadro: riquadro(quadro), foglio: riquadro(foglio) });
  return {
    dietro: dietro.map(posto),
    facce: facce.map((f) => ({ ...f, ...posto(pezzi[f.pezzo]), davanti: DAVANTI[f.pezzo] ?? (f.pezzo === 'vaso' ? DAVANTI_VASO : DAVANTI_PIANTA) })),
  };
}

/** The faces, each a convex polygon, as triangles one after the other. */
export function triangoli(facce) {
  const vertici = [];
  return {
    facce: facce.map((f) => {
      const primo = vertici.length / 3;
      for (let i = 1; i < f.punti.length - 1; i++) vertici.push(...f.punti[0], ...f.punti[i], ...f.punti[i + 1]);
      return { ...f, primo, quanti: vertici.length / 3 - primo };
    }),
    vertici,
  };
}

/** A face seen from the side that was painted. */
export function daDavanti({ punti: [a, b, c] }, camera) {
  const u = b.map((v, i) => v - a[i]);
  const w = c.map((v, i) => v - a[i]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const lato = (x, y, z) => (x - a[0]) * n[0] + (y - a[1]) * n[1] + (z - a[2]) * n[2];
  return lato(camera.x, camera.y, camera.z) * lato(0, 0, 0) > 0;
}

/** How far a sheet has turned (radians) to go on facing the visitor as it did in the picture. */
export function giro({ perno }, camera) {
  if (!perno) return 0;
  const [x, z] = perno;
  // Past it there is nothing to see: it stays as it was.
  if (z - camera.z < 40) return 0;
  return Math.atan2(x - camera.x, z - camera.z) - Math.atan2(x, z);
}

/** What is seen, the farthest first: soft edges blend with what is behind them. */
export function inOrdine(facce, camera) {
  const lontano = (f) => (f.perno ? f.perno[1] : f.punti.reduce((s, p) => s + p[2], 0) / f.punti.length) - f.davanti / 2;
  return facce
    .filter((f) => f.perno || daDavanti(f, camera))
    .map((f) => [f, lontano(f)])
    .sort((a, b) => b[1] - a[1])
    .map(([f]) => f);
}
