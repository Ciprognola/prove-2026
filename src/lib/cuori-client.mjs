// The number beside ♡ (0.8-T4, D306). Whoever draws a ♡ button calls
// `mostraCuori()` with the element for the number, and `premuto()` after a press:
// to show the number somewhere else, only that element moves.
import { sessioneSalvata } from './account-client.mjs';
import { EVENTO_CUORI, creaCuori } from './cuori.mjs';
import { browserStorage } from './quadri-preferenze.mjs';

let cuori = null;
/** element → its painting and text */
const disegnati = new Map();

function disegna(dove, { slug, testo }) {
  const n = cuori.numero(slug);
  dove.hidden = !n;
  dove.querySelector('[data-cuori-cifra]').textContent = n ? String(n) : '';
  dove.querySelector('[data-cuori-parole]').textContent = n ? testo.replace('{n}', String(n)) : '';
}

/**
 * Shows how many ♡ `slug` has in `dove` (hidden at zero or when unknown).
 * @param {{ dove: HTMLElement, slug: string, testo: string }} opzioni
 *   `testo`: the words read aloud, with `{n}`
 * @returns {{ premuto: (acceso: boolean) => void }}
 */
export function mostraCuori({ dove, slug, testo }) {
  if (!cuori) {
    cuori = creaCuori({
      storage: browserStorage(),
      dentro: sessioneSalvata,
      suCambio: () => disegnati.forEach((cosa, dov) => disegna(dov, cosa)),
    });
    window.addEventListener(EVENTO_CUORI, () => cuori.nelConto());
  }
  const cosa = { slug, testo };
  disegnati.set(dove, cosa);
  cuori.carica();
  disegna(dove, cosa);
  return {
    premuto(acceso) {
      cuori.premuto(slug, acceso);
      disegna(dove, cosa);
    },
  };
}
