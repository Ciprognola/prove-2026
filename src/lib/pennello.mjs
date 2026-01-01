// Marina's brush on the gallery floor (0.9-T2, D242): where it lies. It is one
// of the ways into her diary. The numbers are in corridoio-scena.json
// (`pennello`): it lies in the gap after painting `primo`, and nowhere else, so a
// visit meets one brush (0.9.1-T2, D387).
// On an upright screen it lies towards the middle of the floor (`dalMuroCm`), clear of "Salta a…".
import { aheadOpacity, projectWorld } from './corridoio-geometry.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Errors in the `pennello` block; [] when valid. */
export function validatePennello(c, orientations = {}) {
  const errors = [];
  if (!Number.isInteger(c?.primo) || c.primo < 1) errors.push('pennello.primo must be an integer ≥ 1');
  if (!isNum(c?.toccoPx) || c.toccoPx < 44) errors.push('pennello.toccoPx must be at least 44');
  for (const nome of Object.keys(orientations)) {
    const p = c?.orientations?.[nome];
    for (const k of ['dalMuroCm', 'lunghezzaCm']) if (!isNum(p?.[k]) || p[k] <= 0) errors.push(`pennello.orientations.${nome}.${k} must be positive`);
    if (!isNum(p?.giraDeg)) errors.push(`pennello.orientations.${nome}.giraDeg must be a number`);
  }
  return errors;
}

/** The index of the painting with the brush after it; null unless there is a next painting. */
export const postoPennello = (count, { primo }) => (count < 2 ? null : Math.min(primo, count - 1) - 1);

/**
 * The brush after painting `dopo` for a camera at `cameraZ`, as { x, y, scala, opacita }
 * with x and y in image fractions and `scala` in image heights per cm. Null when it is
 * not in view.
 */
export function pennelloInVista({ dopo, model, o, cameraZ, pose, dalMuroCm }) {
  if (dopo === null) return null;
  const z = (dopo + 0.5) * o.hang.spacingCm;
  if (z - cameraZ < o.walk.nearClipCm) return null;
  const punto = projectWorld(model, -model.d + dalMuroCm, -model.eye, z, pose);
  const opacita = aheadOpacity({ z }, cameraZ, o);
  if (!punto || punto[2] < o.walk.nearClipCm || opacita <= 0) return null;
  return { x: punto[0], y: punto[1], scala: model.f / punto[2], opacita };
}
