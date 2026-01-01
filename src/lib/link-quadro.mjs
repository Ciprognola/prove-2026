// A painting's lasting link, /quadri/<slug>/ (0.9.5-T2, D495): it opens the room
// the painting hangs in now, at that painting. Pure.

/** The link's address on the site. A slug never changes, not even with the title. */
export const linkQuadro = (slug) => `/quadri/${slug}/`;

/**
 * The room a painting hangs in, open at it: a painting for sale is only on the
 * white wall (D77). By slug: `?n=` is a place on the wall, and other paintings
 * move it. One sold long ago is on no wall (D8): the room opens at its first.
 * @param {{ slug: string, in_vendita?: boolean }} q
 */
export const stanzaQuadro = ({ slug, in_vendita }) => `/${in_vendita ? 'in-vendita' : 'i-miei-quadri'}/?quadro=${slug}`;

/**
 * Index of the painting a room opens at: `?n=`, the number it shows (D99), or
 * `?quadro=`, the painting itself; the first one when neither is on the wall.
 * `?n=` wins: the diary's way back adds it to the address the visitor came with.
 * @param {string} search
 * @param {{ posizioni: number[], slugs: string[] }} parete
 */
export function quadroDaIndirizzo(search, { posizioni, slugs }) {
  const query = new URLSearchParams(search);
  const n = query.get('n') ?? '';
  const perNumero = /^\d+$/.test(n) ? posizioni.indexOf(Number(n)) : -1;
  return Math.max(0, perNumero !== -1 ? perNumero : slugs.indexOf(query.get('quadro') ?? ''));
}
