// Marina's brush on the gallery floor (0.9-T2, D242): where it lies. It is one
// of the ways into her diary. The numbers are in corridoio-scena.json
// (`pennello`): it lies in the gap after painting `primo`, then after every
// `ogni` more. Never two in view: they are farther apart than the paintings shown ahead.
// On an upright screen it lies towards the middle of the floor (`dalMuroCm`), clear of "Salta a…".
import { aheadOpacity, projectWorld } from './corridoio-geometry.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Errors in the `pennello` block; [] when valid. */
export function validatePennello(c, orientations = {}) {
  const errors = [];
  if (!Number.isInteger(c?.primo) || c.primo < 1) errors.push('pennello.primo must be an integer ≥ 1');
  if (!Number.isInteger(c?.ogni) || c.ogni < 1) errors.push('pennello.ogni must be an integer ≥ 1');
  if (!isNum(c?.toccoPx) || c.toccoPx < 44) errors.push('pennello.toccoPx must be at least 44');
  for (const [nome, o] of Object.entries(orientations)) {
    const p = c?.orientations?.[nome];
    for (const k of ['dalMuroCm', 'lunghezzaCm']) if (!isNum(p?.[k]) || p[k] <= 0) errors.push(`pennello.orientations.${nome}.${k} must be positive`);
    if (!isNum(p?.giraDeg)) errors.push(`pennello.orientations.${nome}.giraDeg must be a number`);
    if (c?.ogni <= o?.hang?.visibleAhead + 1) errors.push(`pennello.ogni must be more than ${nome}.hang.visibleAhead + 1`);
  }
  return errors;
}

/** The indices of the paintings with a brush after them; none unless there is a next painting. */
export function postiPennello(count, { primo, ogni }) {
  if (count < 2) return [];
  const posti = [];
  for (let i = Math.min(primo, count - 1) - 1; i < count - 1; i += ogni) posti.push(i);
  return posti;
}

/**
 * The brush to draw for a camera at `cameraZ`: the first one still in front of
 * it, as { dopo, x, y, scala, opacita } with x and y in image fractions and
 * `scala` in image heights per cm. Null when none is in view.
 */
export function pennelloInVista({ posti, model, o, cameraZ, pose, dalMuroCm }) {
  for (const dopo of posti) {
    const z = (dopo + 0.5) * o.hang.spacingCm;
    if (z - cameraZ < o.walk.nearClipCm) continue;
    const punto = projectWorld(model, -model.d + dalMuroCm, -model.eye, z, pose);
    const opacita = aheadOpacity({ z }, cameraZ, o);
    if (!punto || punto[2] < o.walk.nearClipCm || opacita <= 0) return null;
    return { dopo, x: punto[0], y: punto[1], scala: model.f / punto[2], opacita };
  }
  return null;
}
