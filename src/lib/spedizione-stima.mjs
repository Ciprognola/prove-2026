// About how much it costs to ship a painting (0.9.1-T10, D404, ADR-016), for Marina when
// she answers. The prices are in one file, src/data/spedizione-costi.json, invented until
// the real ones are asked; that file says how it is read. Pure: no DOM, no network.

/**
 * One painting, in its own parcel.
 * @param {{ paese?: string | null, larghezzaCm?: number, altezzaCm?: number }} cosa
 * @param {typeof import('../data/spedizione-costi.json')} tabella
 * @returns {{ costo_eur: number, kg: number, lati: [number, number, number] } | null} null when the size or the country is not known.
 *   `kg`: the weight that counts, rounded up; `lati`: the parcel, in cm
 */
export function stimaSpedizione({ paese, larghezzaCm, altezzaCm }, tabella) {
  const zona = Object.values(tabella.zone).find((z) => z.paesi.includes(paese));
  if (!zona || !(larghezzaCm > 0) || !(altezzaCm > 0)) return null;
  const { kgAlMetroQuadro, imballoKg, bordoCm, spessoreCm, divisore } = tabella.pacco;
  const lati = [larghezzaCm + 2 * bordoCm, altezzaCm + 2 * bordoCm, spessoreCm];
  const vero = (larghezzaCm / 100) * (altezzaCm / 100) * kgAlMetroQuadro + imballoKg;
  const kg = Math.ceil(Math.max(vero, (lati[0] * lati[1] * lati[2]) / divisore));
  const fascia = tabella.fasceKg.findIndex((max) => kg <= max);
  const costo = fascia >= 0 ? zona.prezzi[fascia] : zona.prezzi.at(-1) + (kg - tabella.fasceKg.at(-1)) * zona.kgInPiu;
  return { costo_eur: Math.round(costo * 100) / 100, kg, lati };
}
