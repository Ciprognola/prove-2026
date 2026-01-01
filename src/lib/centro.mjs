// The centre canvas of the corridor (0.3-T11, D54, D57, D58): the current
// painting shown front-on in the middle of the screen. Pure functions: the
// canvas formats (src/data/formati-tela.json), which format a painting
// matches, how big each painting shows in the centre (its own size, D74), the centre box and the
// fades. Every number comes from the formats file or the `centro` block of
// the scene config (src/data/corridoio-scena.json).

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const FORME = ['rettangolare', 'tondo'];
const CURVES = {
  // Compressed: a canvas twice as long shows about 1.4 times as long.
  sqrt: Math.sqrt,
  linear: (x) => x,
};

/**
 * Within this share of the long side, a painting counts as square
 * (e.g. 50 × 51 cm): it then has no orientation of its own.
 */
export const SQUARE_TOLERANCE = 0.05;

/** Errors in formati-tela.json; [] when valid. */
export function validateFormati(f) {
  if (!f || typeof f !== 'object') return ['formati-tela missing'];
  const errors = [];
  if (typeof f.provvisorio !== 'boolean') errors.push('provvisorio must be true or false');
  if (typeof f.nota !== 'string') errors.push('nota must be a string');
  if (!Array.isArray(f.formati) || f.formati.length === 0) return [...errors, 'formati must list at least one format'];
  const ids = new Set();
  f.formati.forEach((x, i) => {
    const at = `formati[${i}]`;
    if (typeof x?.id !== 'string' || !/^[a-z0-9-]+$/.test(x.id)) errors.push(`${at}.id must be lower-case letters, digits or dashes`);
    else if (ids.has(x.id)) errors.push(`${at}.id "${x.id}" is used twice`);
    else ids.add(x.id);
    if (typeof x?.nome !== 'string' || x.nome.trim() === '') errors.push(`${at}.nome must be a name`);
    if (!isNum(x?.larghezzaCm) || x.larghezzaCm <= 0) errors.push(`${at}.larghezzaCm must be positive`);
    if (!isNum(x?.altezzaCm) || x.altezzaCm <= 0) errors.push(`${at}.altezzaCm must be positive`);
    if (!FORME.includes(x?.forma)) errors.push(`${at}.forma must be rettangolare or tondo`);
    else if (x.forma === 'tondo' && x.larghezzaCm !== x.altezzaCm) errors.push(`${at}: a tondo has larghezzaCm = altezzaCm (the diameter)`);
  });
  if (!ids.has(f.predefinito)) errors.push(`predefinito "${f.predefinito}" is not one of the formats`);
  return errors;
}

/** Errors in the `centro` block of the scene config; [] when valid. */
export function validateCentro(c) {
  if (!c || typeof c !== 'object') return ['centro missing'];
  const errors = [];
  const e = (m) => errors.push(`centro.${m}`);
  for (const name of ['orizzontale', 'verticale']) {
    const a = c.box?.[name];
    if (!Array.isArray(a) || a.length !== 4 || !a.every(isNum) || !(a[0] >= 0 && a[0] < a[2] && a[2] <= 1 && a[1] >= 0 && a[1] < a[3] && a[3] <= 1)) {
      e(`box.${name} must be [x0, y0, x1, y1] of the scene, 0 ≤ x0 < x1 ≤ 1, 0 ≤ y0 < y1 ≤ 1`);
    }
  }
  for (const k of ['clearancePx', 'saltaReservePx']) if (!isNum(c[k]) || c[k] < 0) e(`${k} must be ≥ 0`);
  const s = c.scala ?? {};
  if (!(s.curve in CURVES)) e(`scala.curve must be one of ${Object.keys(CURVES).join(', ')}`);
  if (!isNum(s.minShare) || !isNum(s.maxShare) || !(s.minShare > 0 && s.minShare <= s.maxShare && s.maxShare <= 1)) {
    e('scala needs 0 < minShare ≤ maxShare ≤ 1');
  }
  const sh = c.shadow ?? {};
  for (const k of ['offsetYPx', 'blurPx']) if (!isNum(sh[k]) || sh[k] < 0) e(`shadow.${k} must be ≥ 0`);
  if (!isNum(sh.opacity) || sh.opacity < 0 || sh.opacity > 1) e('shadow.opacity must be in [0, 1]');
  for (const k of ['fadeOutMs', 'fadeInMs', 'reducedMotionFadeMs', 'firstDelayMs']) {
    if (!isNum(c[k]) || c[k] < 0) e(`${k} must be ≥ 0`);
  }
  if (!isNum(c.fadeInAt) || c.fadeInAt < 0 || c.fadeInAt > 1) e('fadeInAt must be in [0, 1] (a share of the walk)');
  return errors;
}

/** 'orizzontale', 'verticale' or 'quadrato' (within SQUARE_TOLERANCE). */
export function orientationOf(width, height) {
  if (Math.abs(width - height) <= SQUARE_TOLERANCE * Math.max(width, height)) return 'quadrato';
  return width > height ? 'orizzontale' : 'verticale';
}

/**
 * The format a painting matches (D58): among the formats of the same
 * `forma` (a tondo only matches a tondo), those of the same orientation if
 * any, then the nearest size (straight-line distance between width × height
 * in cm; on a tie the first in the list). Without `dimensioni_cm`, the
 * default format if it has the painting's shape, else the first format of
 * that shape (a tondo without a size is still a tondo, 0.3-T12c). With no
 * format of its shape, the default format.
 */
export function matchFormato({ dimensioni_cm, forma = 'rettangolare' }, f) {
  const fallback = f.formati.find((x) => x.id === f.predefinito);
  const sameShape = f.formati.filter((x) => x.forma === forma);
  if (sameShape.length === 0) return fallback;
  const w = dimensioni_cm?.larghezza;
  const h = dimensioni_cm?.altezza;
  if (!isNum(w) || !isNum(h) || w <= 0 || h <= 0) return sameShape.includes(fallback) ? fallback : sameShape[0];
  const o = orientationOf(w, h);
  const sameOrientation = sameShape.filter((x) => orientationOf(x.larghezzaCm, x.altezzaCm) === o);
  const pool = sameOrientation.length > 0 ? sameOrientation : sameShape;
  let best = pool[0];
  let bestD = Infinity;
  for (const x of pool) {
    const d = Math.hypot(x.larghezzaCm - w, x.altezzaCm - h);
    if (d < bestD) {
      best = x;
      bestD = d;
    }
  }
  return best;
}

const longSide = (x) => Math.max(x.larghezzaCm, x.altezzaCm);

/**
 * The share of the centre box a format fills (D58): its long side mapped
 * between the shortest and the longest long side in the list, through
 * `scala.curve` (sqrt: compressed), onto minShare → maxShare. Monotonic: a
 * longer format never shows smaller. One format alone gets maxShare.
 */
export function formatShare(format, formati, scala) {
  const sides = formati.map(longSide);
  return shareOf(longSide(format), Math.min(...sides), Math.max(...sides), scala);
}

// The share of a long side (cm) between `lo` and `hi` (cm), through the curve.
function shareOf(side, lo, hi, scala) {
  const curve = CURVES[scala.curve];
  const cLo = curve(lo);
  const cHi = curve(hi);
  if (!(cHi > cLo)) return scala.maxShare;
  const x = Math.min(1, Math.max(0, (curve(side) - cLo) / (cHi - cLo)));
  return scala.minShare + x * (scala.maxShare - scala.minShare);
}

const sizedSide = (p) => {
  const w = p?.dimensioni_cm?.larghezza;
  const h = p?.dimensioni_cm?.altezza;
  return isNum(w) && isNum(h) && w > 0 && h > 0 ? Math.max(w, h) : null;
};

/**
 * The range of long sides (cm) the centre canvas scales over (D74): the
 * smallest and largest long side among the paintings that have a size. With
 * fewer than two distinct sizes, the range of the format list (`formati` is
 * the whole formati-tela object).
 */
export function sizeRange(paintings, formati) {
  const sides = paintings.map(sizedSide).filter((x) => x !== null);
  const lo = Math.min(...sides);
  const hi = Math.max(...sides);
  if (sides.length > 0 && hi > lo) return { lo, hi };
  const own = formati.formati.map(longSide);
  return { lo: Math.min(...own), hi: Math.max(...own) };
}

/**
 * The share of the centre box a painting fills (D74): its own long side
 * mapped over `range` (from `sizeRange`) with the same curve and clamping as
 * `formatShare`. Without a size, the share of the nearest canvas format.
 */
export function paintingShare(painting, range, formati, scala) {
  const side = sizedSide(painting);
  if (side === null) return formatShare(matchFormato(painting, formati), formati.formati, scala);
  return shareOf(side, range.lo, range.hi, scala);
}

/**
 * The centre box in scene px: the configured area of the scene ([x0, y0,
 * x1, y1], 0–1), kept `clearancePx` below `clear.top` ("Indietro"'s bottom)
 * and above `clear.bottom` (the top of the controls, "Salta a…" included).
 */
export function centreBox(scene, area, clear, clearancePx) {
  const left = area[0] * scene.width;
  const right = area[2] * scene.width;
  const top = Math.max(area[1] * scene.height, clear.top + clearancePx);
  const bottom = Math.max(top, Math.min(area[3] * scene.height, clear.bottom - clearancePx));
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Where the painting shows in the centre box: the largest rectangle of the
 * painting's own proportions (`aspect`, width / height of its image; a tondo
 * is a circle) that fits the box, scaled by `share`, centred. Whole px.
 */
export function paintingRect(box, aspect, forma, share) {
  const a = forma === 'tondo' ? 1 : aspect > 0 ? aspect : 1;
  const fitWidth = Math.min(box.width, box.height * a);
  const width = Math.max(0, Math.round(fitWidth * share));
  const height = Math.max(0, Math.round((fitWidth / a) * share));
  return {
    left: Math.round(box.left + (box.width - width) / 2),
    top: Math.round(box.top + (box.height - height) / 2),
    width,
    height,
  };
}

/**
 * The opacity of a fade at time `now` (ms): `{ from, to, t0, ms }`, linear.
 * A zero-length fade is at its end at once.
 */
export function fadeAt(fade, now) {
  if (!fade) return null;
  const t = fade.ms > 0 ? Math.min(1, Math.max(0, (now - fade.t0) / fade.ms)) : 1;
  return fade.from + (fade.to - fade.from) * t;
}
