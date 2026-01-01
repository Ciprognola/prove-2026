// Pure rules of the artist area (0.7-T1, D249, ADR-015). No DOM, no network.

/** The roles that open the artist area (D249, D253). Set only in the Supabase dashboard (D207). */
export const RUOLI_AREA_ARTISTA = ['artista', 'gestore'];

/**
 * The area's sections, in menu order. Each belongs to one 0.7 task, which builds
 * `src/pages/area-artista/<id>.astro` and then sets `pronta: true`; until then
 * the section is not shown. The labels are `area.<id>.titolo` and,
 * under the icon on a phone, `area.<id>.menu` in docs/copy-it.md. `ruoli`: only these roles see it (D253);
 * its routes carry the same `ruoli`, which is what protects the data.
 */
export const SEZIONI = [
  { id: 'posta', href: '/area-artista/posta', pronta: true }, // 0.7-T2
  { id: 'quadri', href: '/area-artista/quadri', pronta: true }, // 0.7-T4
  { id: 'diario', href: '/area-artista/diario', pronta: true }, // 0.9-T12, D363
  { id: 'dimmi', href: '/area-artista/dimmi', pronta: true }, // 0.7-T5
  { id: 'newsletter', href: '/area-artista/newsletter', pronta: true }, // 0.8-T6, D311
  { id: 'visite', href: '/area-artista/visite', pronta: true, ruoli: ['gestore'] }, // 0.8-T5, D184
];

/**
 * The view an answer of /api/artista/* asks for, or null when the request was
 * allowed (its other errors belong to the page that made it).
 * @param {{ stato: number, errore?: string }} risposta `stato` 0: the site was not reached
 */
export function vistaPerRisposta({ stato, errore }) {
  if (stato === 401) return 'fuori';
  if (stato === 403) return errore === 'chiuso' ? 'fuori' : 'vietato';
  return null;
}
