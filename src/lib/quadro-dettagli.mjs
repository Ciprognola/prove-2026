// What the zoomed view shows about a painting (0.3-T7): the metadata line
// and the sale area (D51). Pure; strings come from docs/copy-it.md.

const numero = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
// Prices always grouped ("1.250 €"); Intl's Italian leaves four-digit numbers ungrouped.
const prezzoIntero = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0, useGrouping: 'always' });
const prezzoCentesimi = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });

/** "450 €", "1.250 €", "99,50 €" with the copy template "{prezzo} €". */
export function formatPrezzo(eur, template = '{prezzo} €') {
  const format = Number.isInteger(eur) ? prezzoIntero : prezzoCentesimi;
  return template.replace('{prezzo}', format.format(eur));
}

/** "70 × 50 cm", "30,5 × 40 cm" with the copy template. */
export function formatDimensioni({ larghezza, altezza }, template = '{larghezza} × {altezza} cm') {
  return template.replace('{larghezza}', numero.format(larghezza)).replace('{altezza}', numero.format(altezza));
}

/**
 * Year, technique and size, missing parts left out: "2021 · Olio su tela · 70 × 50 cm".
 * A tondo has one measure: "diametro 30 cm" (0.7-T11).
 * @param {{ anno?: number, tecnica?: string, dimensioni_cm?: { larghezza: number, altezza: number }, forma?: string }} q
 * @param {{ dimensioni?: string, diametro?: string }} [templates]
 */
export function metadataLine({ anno, tecnica, dimensioni_cm, forma }, templates = {}) {
  const parts = [];
  if (Number.isInteger(anno)) parts.push(String(anno));
  if (typeof tecnica === 'string' && tecnica.trim()) parts.push(tecnica.trim());
  if (dimensioni_cm?.larghezza > 0 && dimensioni_cm?.altezza > 0) {
    parts.push(
      forma === 'tondo'
        ? (templates.diametro ?? 'diametro {diametro} cm').replace('{diametro}', numero.format(Math.max(dimensioni_cm.larghezza, dimensioni_cm.altezza)))
        : formatDimensioni(dimensioni_cm, templates.dimensioni),
    );
  }
  return parts.join(' · ');
}

/**
 * D105: the size a painting is drawn at, in cm. The photo sets its shape and
 * orientation, the stated size sets its scale (the long side), so a painting
 * is never cropped. A tondo is a circle of the stated diameter (60 cm when
 * missing); with no stated size the long side is 60 cm.
 * @param {{ larghezza?: number, altezza?: number } | undefined} dimensioni_cm
 * @param {number} aspect photo width / height
 * @param {string} [forma]
 * @returns {{ w: number, h: number }}
 */
export function misureMostrate(dimensioni_cm, aspect, forma) {
  const l = Number(dimensioni_cm?.larghezza);
  const a = Number(dimensioni_cm?.altezza);
  const stated = l > 0 && a > 0;
  if (forma === 'tondo') {
    const d = stated ? Math.max(l, a) : l > 0 ? l : a > 0 ? a : 60;
    return { w: d, h: d };
  }
  const long = stated ? Math.max(l, a) : 60;
  const ratio = aspect > 0 ? aspect : 1;
  return ratio >= 1 ? { w: long, h: long / ratio } : { w: long * ratio, h: long };
}

/**
 * D105: does the stated size match the photo's proportions? 'invertite' when
 * only the swapped size does. Tondo paintings are not checked.
 * @returns {{ kind: 'ok' } | { kind: 'invertite', dimensioni_cm: { larghezza: number, altezza: number } } | { kind: 'diverse', fotoAspect: number, misureAspect: number }}
 */
export function checkProporzioni(dimensioni_cm, widthPx, heightPx, tolerance = 0.03, forma) {
  const l = Number(dimensioni_cm?.larghezza);
  const a = Number(dimensioni_cm?.altezza);
  if (forma === 'tondo' || !(l > 0 && a > 0) || !(widthPx > 0 && heightPx > 0)) return { kind: 'ok' };
  const foto = widthPx / heightPx;
  const near = (x) => Math.abs(x - foto) / foto <= tolerance;
  if (near(l / a)) return { kind: 'ok' };
  if (near(a / l)) return { kind: 'invertite', dimensioni_cm: { larghezza: a, altezza: l } };
  return { kind: 'diverse', fotoAspect: foto, misureAspect: l / a };
}

/**
 * D51: the sale area in "I miei quadri".
 * - for sale and available: the cart button, with the price when it is set
 *   and not hidden;
 * - reserved / sold: the label;
 * - not for sale: nothing.
 * Returns { kind: 'carrello', prezzo: number | null } | { kind: 'riservato' }
 * | { kind: 'venduto' } | null.
 * @param {{ in_vendita?: boolean, stato?: string, prezzo_eur?: number, prezzo_visibile?: boolean }} q
 * @returns {{ kind: 'carrello', prezzo: number | null } | { kind: 'riservato' } | { kind: 'venduto' } | null}
 */
export function saleArea({ in_vendita, stato, prezzo_eur, prezzo_visibile }) {
  if (!in_vendita) return null;
  if (stato === 'riservato') return { kind: 'riservato' };
  if (stato === 'venduto') return { kind: 'venduto' };
  if (stato !== 'disponibile') return null;
  const showPrice = typeof prezzo_eur === 'number' && prezzo_eur >= 0 && prezzo_visibile !== false;
  return { kind: 'carrello', prezzo: showPrice ? prezzo_eur : null };
}
