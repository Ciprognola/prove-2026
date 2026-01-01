// Pure helpers for the cart drawer on "I miei quadri in vendita" (0.4-T4):
// which cart entries are still on the wall, the total, the cart button's
// label. No DOM, no storage — `carrello-client.mjs` does the wiring.

/**
 * @typedef {{ slug: string, numero: number, titolo: string, prezzo_eur: number | null }} Quadro
 */

/**
 * The cart's paintings that are in the wall's catalogue, in `numero` order;
 * `mancanti` are the cart slugs the catalogue no longer has (sold, reserved
 * or removed since), in cart order. Duplicate slugs count once.
 * @template {Quadro} T
 * @param {string[]} slugs
 * @param {T[]} catalogo
 * @returns {{ righe: T[], mancanti: string[] }}
 */
export function righeCarrello(slugs, catalogo) {
  const bySlug = new Map(catalogo.map((q) => [q.slug, q]));
  const righe = [];
  const mancanti = [];
  for (const slug of new Set(slugs)) {
    const quadro = bySlug.get(slug);
    if (quadro) righe.push(quadro);
    else mancanti.push(slug);
  }
  righe.sort((a, b) => a.numero - b.numero);
  return { righe, mancanti };
}

/**
 * The cart's total in euro: each painting at the visitor's offer (0.7-T3), else
 * at its price. Null when there is nothing in it or a painting has neither (no
 * total line then).
 * @param {{ prezzo_eur: number | null, offerta_eur?: number | null }[]} righe
 * @returns {number | null}
 */
export function totaleCarrello(righe) {
  const importi = righe.map((r) => r.offerta_eur ?? r.prezzo_eur);
  if (importi.length === 0 || importi.some((n) => typeof n !== 'number')) return null;
  return Math.round(importi.reduce((sum, n) => sum + n * 100, 0)) / 100;
}

/**
 * The cart's missing paintings (`righeCarrello`), told apart: reserved now, so
 * they may come back (D216), and all the others.
 * @param {string[]} slugs
 * @param {(slug: string) => 'riservato' | 'venduto' | null} stato
 */
export function dividiMancanti(slugs, stato) {
  return { riservati: slugs.filter((s) => stato(s) === 'riservato'), altri: slugs.filter((s) => stato(s) !== 'riservato') };
}

/**
 * The cart button's accessible name: the singular text for one painting,
 * the plural (with `{n}`) otherwise.
 * @param {number} n
 * @param {{ uno: string, molti: string }} testi
 */
export function etichettaPulsante(n, testi) {
  return (n === 1 ? testi.uno : testi.molti).replace('{n}', String(n));
}

/** A readable title for a slug the page has no title for: "lago-di-braies" → "Lago di braies". */
export function titoloDaSlug(slug) {
  const text = slug.replace(/-+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
