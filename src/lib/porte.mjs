// The doors of the hall (0.9.3-T2, ADR-024): the checks on src/data/ingresso-porte.json and what the
// script that paints them (scripts/porte-ingresso.mjs) and the one that takes their pictures share.
export const PORTE = ['quadri', 'dimmi', 'vendita'];
export const ORIENTAZIONI = ['orizzontale', 'verticale'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPunto = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => isNum(v) && v >= 0 && v <= 1);
const quota = (v) => isNum(v) && v > 0 && v <= 1;

/** Errors in ingresso-porte.json; [] when valid. */
export function validatePorte(porte) {
  const errors = [];
  const c = porte?.cammino;
  for (const key of ['nomiEntro', 'aspettaA', 'fineA']) if (!quota(c?.[key])) errors.push(`cammino.${key} must be in (0, 1]`);
  for (const key of ['ridottoMs', 'attesaMs', 'attesaPaginaMs']) if (!isNum(c?.[key]) || c[key] < 0) errors.push(`cammino.${key} must be 0 or more`);
  for (const id of PORTE) {
    if (!isNum(c?.durataMs?.[id]) || c.durataMs[id] <= 0) errors.push(`cammino.durataMs.${id} must be positive`);
    for (const orientamento of ORIENTAZIONI) {
      const v = porte?.[id]?.[orientamento];
      const dove = `${id}.${orientamento}`;
      if (!Array.isArray(v?.vano) || v.vano.length < 4 || !v.vano.every(isPunto)) errors.push(`${dove}.vano needs at least four points in [0, 1]`);
      const passi = c?.[id]?.[orientamento];
      for (const key of id === 'dimmi' ? ['arrivoZ'] : ['arrivoZ', 'versoPorta', 'sguardo']) if (!isNum(passi?.[key])) errors.push(`cammino.${dove}.${key} missing`);
    }
  }
  return errors;
}

/** The smallest box of whole px around an opening, in a hall picture `w` × `h` px: that of its picture in src/assets/ingresso/. */
export function riquadro(vano, w, h) {
  const xs = vano.map((p) => p[0] * w);
  const ys = vano.map((p) => p[1] * h);
  const left = Math.floor(Math.min(...xs));
  const top = Math.floor(Math.min(...ys));
  return { left, top, width: Math.min(w, Math.ceil(Math.max(...xs))) - left, height: Math.min(h, Math.ceil(Math.max(...ys))) - top };
}

/** How far inside the convex polygon (clockwise on screen) a point is, in its units; negative outside. */
export function dentro(vano, x, y) {
  let minimo = Infinity;
  for (let i = 0; i < vano.length; i++) {
    const [ax, ay] = vano[i];
    const [bx, by] = vano[(i + 1) % vano.length];
    minimo = Math.min(minimo, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / Math.hypot(bx - ax, by - ay));
  }
  return minimo;
}
