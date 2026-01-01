// The gift-wrap (0.8-T3, D147, D168, D308): pure pieces, no DOM. The paper is torn
// down the middle; its edge is made here so both halves always fit together.

/** How long the unwrapping takes, in ms. */
export const DURATA = { fiocco: 500, nastri: 600, carta: 1100 };

/**
 * The torn edge from top to bottom, as [x, y] in percent; the same `seme` gives the same tear.
 * @returns {[number, number][]}
 */
export function strappo(seme = 7, denti = 14) {
  let stato = seme;
  const caso = () => (stato = (stato * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: denti + 1 }, (_, i) => [Math.round((50 + (i % 2 ? 1 : -1) * (1 + caso() * 3)) * 10) / 10, Math.round((i / denti) * 1000) / 10]);
}

/** The CSS polygon of one half of the paper, `sinistra` or `destra`, along the tear. */
export function mezzaCarta(lato, bordo) {
  const angoli = lato === 'sinistra' ? [[0, 100], [0, 0]] : [[100, 100], [100, 0]];
  return `polygon(${[...bordo, ...angoli].map(([x, y]) => `${x}% ${y}%`).join(', ')})`;
}

/** The paid commission of a painting saved in this browser that nobody has unwrapped yet, or null. */
export function regaloDelQuadro(record, richieste, utente) {
  if (record?.stato !== 'inviato' || !record.richiesta || !utente || (record.utente && record.utente !== utente)) return null;
  return (Array.isArray(richieste) ? richieste : []).find((r) => r.tipo === 'commissione' && r.id_browser === record.richiesta && r.regalo === 'chiuso') ?? null;
}
