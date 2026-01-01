// The ♡ list of the profile popup (0.6-T6, D208): every published painting's
// title and where it hangs, written at build time to /account-quadri.json
// (src/pages/account-quadri.json.ts) and fetched only when the profile opens.
// The links use the rooms' own rules: the shown number is the position in the
// room (D99); paintings for sale hang only on the white wall (D77), which leaves
// out paintings sold more than 30 days before the build (`visibleOnWall`). A
// painting on neither wall gets no link.
import { visibleOnWall } from './muro-bianco.mjs';

/**
 * @param {{ slug: string, titolo: string, numero: number, pubblicato: boolean, in_vendita: boolean, stato?: string, venduto_il?: unknown }[]} quadri
 * @param {Date} buildDate
 * @returns {Record<string, { titolo: string, href: string | null }>}
 */
export function collegamentiQuadri(quadri, buildDate) {
  const pubblicati = quadri.filter((q) => q.pubblicato).sort((a, b) => a.numero - b.numero);
  const out = {};
  for (const q of pubblicati) out[q.slug] = { titolo: q.titolo, href: null };
  pubblicati
    .filter((q) => !q.in_vendita)
    .forEach((q, i) => (out[q.slug].href = `/i-miei-quadri/?n=${i + 1}`));
  pubblicati
    .filter((q) => q.in_vendita && visibleOnWall(q, buildDate))
    .forEach((q, i) => (out[q.slug].href = `/in-vendita/?n=${i + 1}`));
  return out;
}
