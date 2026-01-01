// Where a room's own page shows its picture when it opens, in px of the
// scene's box (0.9.3-T2, ADR-024): the end of the way in from the hall. It
// repeats what the three pages' CSS does, so it is known before their pages
// are loaded; scripts/corridoio-capture/porte.cjs compares it with them.
import corridoio from '../data/corridoio-scena.json' with { type: 'json' };
import muro from '../data/muro-bianco-scena.json' with { type: 'json' };
import studio from '../data/studio-scena.json' with { type: 'json' };
import { viewBox } from './corridoio-geometry.mjs';

/** The studio's page on a phone (dimmi-il-tuo-quadro.astro, --chrome, --peek, --floor, --scena-h). */
const TELEFONO = { chromeRem: 4.7, peekRem: 7.6, floor: 0.935, min: 0.85, max: 0.905 };

/** The scenes never get shorter than this (`min-height` in the three pages; the studio's not on phones): there the page scrolls. */
const ALTEZZA_MIN = { quadri: 480, vendita: 520, dimmi: 520 };
export const altezzaScena = (id, H) => Math.max(H, ALTEZZA_MIN[id] ?? 0);

function copre({ width, height }, [fx, fy], W, H) {
  const k = Math.max(W / width, H / height);
  return { left: ((W - width * k) * fx) / 100, top: ((H - height * k) * fy) / 100, width: width * k, height: height * k };
}

/**
 * @param {'quadri' | 'dimmi' | 'vendita'} id
 * @param {'orizzontale' | 'verticale'} orientamento
 * @param {{ W: number, H: number, telefono?: boolean, svh?: number, rem?: number }} schermo `telefono`: the studio's phone layout (QUERY_TELEFONO)
 * @returns {{ left: number, top: number, width: number, height: number, fine: number }} `fine`: where the scene ends (the studio's card starts there on a phone)
 */
export function riposo(id, orientamento, { W, H, telefono = false, svh = H, rem = 16 }) {
  // `fine` stays the hall's own height: the way in is cut there, as the window cuts the page.
  const alta = altezzaScena(id, H);
  if (id === 'quadri') return { ...viewBox(corridoio.orientations[orientamento], W, alta), fine: H };
  if (id === 'vendita') {
    const o = muro.orientations[orientamento];
    return { ...copre(o.image, o.focus, W, alta), fine: H };
  }
  const o = studio.orientations[orientamento];
  if (!telefono) return { ...copre(o.image, [50, 50], W, alta), fine: H };
  const height = (W * o.image.height) / o.image.width;
  const fine = Math.max(height * TELEFONO.min, Math.min(svh - (TELEFONO.chromeRem + TELEFONO.peekRem) * rem, height * TELEFONO.max));
  return { left: 0, top: fine - TELEFONO.floor * height, width: W, height, fine };
}
