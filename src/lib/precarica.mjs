// 0.5-T6 (D62, D152): the pure rules of the background preload. The DOM side
// is in precarica-client.mjs.

/**
 * D152: a normal connection means no data-saver preference, not 2G or 3G, and
 * at least 1.5 Mbit/s when the browser says. A browser that exposes nothing
 * (Safari, Firefox) counts as normal.
 * @param {{ saveData?: boolean, effectiveType?: string, downlink?: number }} c
 */
export function connessioneNormale({ saveData, effectiveType, downlink } = {}) {
  if (saveData === true) return false;
  if (effectiveType === 'slow-2g' || effectiveType === '2g' || effectiveType === '3g') return false;
  if (typeof downlink === 'number' && Number.isFinite(downlink) && downlink > 0 && downlink < 1.5) return false;
  return true;
}

const TIPI = new Set(['picture', 'img', 'sprite']);

/**
 * The pages to preload: the current one first, then the others in the
 * manifest's order. Only images the preload knows (never a zoom file).
 * @param {{ pagine: { url: string, immagini: { tipo: string }[] }[] }} elenco
 * @param {string} pagina the current page's path
 */
export function daPrecaricare(elenco, pagina) {
  const pagine = (elenco?.pagine ?? []).map((p) => ({ ...p, immagini: p.immagini.filter((i) => TIPI.has(i.tipo)) }));
  const current = pagine.filter((p) => p.url === pagina);
  return [...current, ...pagine.filter((p) => p.url !== pagina)];
}

/** The images that belong to this screen's orientation (a frame made for the other one is skipped). */
export function immaginiPerSchermo(immagini, verticale) {
  const mia = verticale ? 'verticale' : 'orizzontale';
  return immagini.filter((i) => !i.orientamento || i.orientamento === mia);
}

/** The key under which a finished run is remembered, one per site version. */
export const chiaveFatto = (versione) => `casa.precarica.${versione}`;
