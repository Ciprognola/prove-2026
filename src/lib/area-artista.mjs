// Pure rules of the artist area (0.7-T1, D249, ADR-015). No DOM, no network.

/** The roles that open the artist area (D249, D253). Set only in the Supabase dashboard (D207). */
export const RUOLI_AREA_ARTISTA = ['artista', 'gestore'];

/**
 * The area's sections, in menu order: `src/pages/area-artista/<id>.astro`, shown once
 * `pronta`. The labels are `area.<id>.titolo` and, under the icon on a phone,
 * `area.<id>.menu` in docs/copy-it.md. `di`: whose job it is (0.9.5-T1). They have it in
 * their menu; the other role finds it behind "Altro" and can do everything in it, so
 * one can stand in for the other. `altroSulTelefono`: behind "Altro" for them too, on a
 * phone, where the menu has room for six.
 */
export const SEZIONI = [
  { id: 'posta', href: '/area-artista/posta', pronta: true, di: ['artista'] }, // 0.7-T2
  { id: 'quadri', href: '/area-artista/quadri', pronta: true, di: ['artista'] }, // 0.7-T4
  { id: 'diario', href: '/area-artista/diario', pronta: true, di: ['artista'] }, // 0.9-T12, D363
  { id: 'dimmi', href: '/area-artista/dimmi', pronta: true, di: ['artista'], altroSulTelefono: true }, // 0.7-T5
  { id: 'pubblicita', href: '/area-artista/pubblicita', pronta: true, di: ['gestore'] }, // 0.9.5-T1
  { id: 'conti', href: '/area-artista/conti', pronta: true, di: ['gestore'] }, // 0.9.5-T1
  { id: 'visite', href: '/area-artista/visite', pronta: true, di: ['gestore'] }, // 0.8-T5, D184
  { id: 'newsletter', href: '/area-artista/newsletter', pronta: true, di: ['artista', 'gestore'] }, // 0.8-T6, D311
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
